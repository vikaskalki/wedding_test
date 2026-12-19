/*
 * facecore.js - browser (and Node) port of the insightface "buffalo_s" pipeline:
 *   SCRFD det_500m detector  ->  5-point alignment  ->  ArcFace w600k_mbf embedding.
 * It mirrors what index_photos.py does in Python so selfie embeddings are
 * comparable with the indexed embeddings.
 *
 * Images are {data: Uint8ClampedArray (RGBA), width, height} (e.g. canvas ImageData).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FaceCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DET_SIZE = 640;
  const STRIDES = [8, 16, 32];
  const NUM_ANCHORS = 2;
  const DET_MEAN = 127.5, DET_STD = 128.0;
  const DET_THRESH = 0.5, NMS_THRESH = 0.4;
  const ARC_DST = [
    [38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366],
    [41.5493, 92.3655], [70.7299, 92.2041],
  ];

  // ---- detection preprocessing: resize like cv2.resize (bilinear, no antialias),
  //      pad with zeros to 640x640, RGB, (v-127.5)/128, CHW float32.
  function axisTable(srcLen, dstLen) {
    const scale = srcLen / dstLen;
    const i0 = new Int32Array(dstLen), i1 = new Int32Array(dstLen), w = new Float32Array(dstLen);
    for (let d = 0; d < dstLen; d++) {
      const f = (d + 0.5) * scale - 0.5;
      let s = Math.floor(f), frac = f - s;
      if (s < 0) { s = 0; frac = 0; }
      if (s >= srcLen - 1) { s = srcLen - 1; frac = 0; }
      i0[d] = s; i1[d] = Math.min(s + 1, srcLen - 1); w[d] = frac;
    }
    return { i0, i1, w };
  }

  function detectionBlob(img, newW, newH) {
    const { data, width: W, height: H } = img;
    const size = DET_SIZE, plane = size * size;
    const blob = new Float32Array(3 * plane);
    blob.fill((0 - DET_MEAN) / DET_STD);
    const tx = axisTable(W, newW), ty = axisTable(H, newH);
    for (let y = 0; y < newH; y++) {
      const y0 = ty.i0[y], y1 = ty.i1[y], wy = ty.w[y];
      for (let x = 0; x < newW; x++) {
        const x0 = tx.i0[x], x1 = tx.i1[x], wx = tx.w[x];
        const a = (y0 * W + x0) * 4, b = (y0 * W + x1) * 4;
        const c = (y1 * W + x0) * 4, d = (y1 * W + x1) * 4;
        const w00 = (1 - wx) * (1 - wy), w01 = wx * (1 - wy), w10 = (1 - wx) * wy, w11 = wx * wy;
        const o = y * size + x;
        for (let ch = 0; ch < 3; ch++) {
          const v = Math.round(data[a + ch] * w00 + data[b + ch] * w01 + data[c + ch] * w10 + data[d + ch] * w11);
          blob[ch * plane + o] = (v - DET_MEAN) / DET_STD;
        }
      }
    }
    return blob;
  }

  function nms(dets, thresh) {
    // dets: array of {bbox:[x1,y1,x2,y2], score}, already sorted by score desc
    const n = dets.length;
    const areas = dets.map(d => (d.bbox[2] - d.bbox[0] + 1) * (d.bbox[3] - d.bbox[1] + 1));
    const suppressed = new Uint8Array(n);
    const keep = [];
    for (let i = 0; i < n; i++) {
      if (suppressed[i]) continue;
      keep.push(dets[i]);
      for (let j = i + 1; j < n; j++) {
        if (suppressed[j]) continue;
        const xx1 = Math.max(dets[i].bbox[0], dets[j].bbox[0]);
        const yy1 = Math.max(dets[i].bbox[1], dets[j].bbox[1]);
        const xx2 = Math.min(dets[i].bbox[2], dets[j].bbox[2]);
        const yy2 = Math.min(dets[i].bbox[3], dets[j].bbox[3]);
        const w = Math.max(0, xx2 - xx1 + 1), h = Math.max(0, yy2 - yy1 + 1);
        const inter = w * h;
        const ovr = inter / (areas[i] + areas[j] - inter);
        if (ovr > thresh) suppressed[j] = 1;
      }
    }
    return keep;
  }

  // ---- 5-point similarity transform (least squares), src landmarks -> ARC_DST
  function estimateNorm(kps) {
    let mxs = 0, mys = 0, mxd = 0, myd = 0;
    for (let i = 0; i < 5; i++) {
      mxs += kps[i][0]; mys += kps[i][1]; mxd += ARC_DST[i][0]; myd += ARC_DST[i][1];
    }
    mxs /= 5; mys /= 5; mxd /= 5; myd /= 5;
    let num1 = 0, num2 = 0, den = 0;
    for (let i = 0; i < 5; i++) {
      const u = kps[i][0] - mxs, v = kps[i][1] - mys;
      const p = ARC_DST[i][0] - mxd, q = ARC_DST[i][1] - myd;
      num1 += u * p + v * q;
      num2 += u * q - v * p;
      den += u * u + v * v;
    }
    const a = num1 / den, b = num2 / den;
    const tx = mxd - (a * mxs - b * mys);
    const ty = myd - (b * mxs + a * mys);
    return { a, b, tx, ty };   // dst = [[a,-b],[b,a]] * src + [tx,ty]
  }

  // ---- warpAffine to 112x112 (bilinear, zero border), then (v-mean)/std, RGB, CHW
  function alignedBlob(img, kps, mean, std) {
    const { a, b, tx, ty } = estimateNorm(kps);
    const d = a * a + b * b;
    const { data, width: W, height: H } = img;
    const S = 112, plane = S * S;
    const blob = new Float32Array(3 * plane);
    const px = (x, y, ch) => (x < 0 || y < 0 || x >= W || y >= H) ? 0 : data[(y * W + x) * 4 + ch];
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const dx = x - tx, dy = y - ty;
        const sx = (a * dx + b * dy) / d;
        const sy = (-b * dx + a * dy) / d;
        const x0 = Math.floor(sx), y0 = Math.floor(sy);
        const fx = sx - x0, fy = sy - y0;
        for (let ch = 0; ch < 3; ch++) {
          const v = px(x0, y0, ch) * (1 - fx) * (1 - fy) + px(x0 + 1, y0, ch) * fx * (1 - fy) +
                    px(x0, y0 + 1, ch) * (1 - fx) * fy + px(x0 + 1, y0 + 1, ch) * fx * fy;
          blob[ch * plane + y * S + x] = (Math.round(v) - mean) / std;
        }
      }
    }
    return blob;
  }

  async function create(ort, detModel, recModel, opts) {
    opts = opts || {};
    const recMean = opts.recMean !== undefined ? opts.recMean : 127.5;
    const recStd = opts.recStd !== undefined ? opts.recStd : 127.5;
    const sessOpts = opts.sessionOptions || {};
    const detSession = await ort.InferenceSession.create(detModel, sessOpts);
    const recSession = await ort.InferenceSession.create(recModel, sessOpts);
    const detIn = detSession.inputNames[0], detOut = detSession.outputNames;
    const recIn = recSession.inputNames[0], recOut = recSession.outputNames[0];

    async function detect(img) {
      const H = img.height, W = img.width;
      const imRatio = H / W;
      let newH, newW;
      if (imRatio > 1) { newH = DET_SIZE; newW = Math.trunc(newH / imRatio); }
      else { newW = DET_SIZE; newH = Math.trunc(newW * imRatio); }
      const detScale = newH / H;
      const blob = detectionBlob(img, Math.max(1, newW), Math.max(1, newH));
      const outs = await detSession.run({ [detIn]: new ort.Tensor('float32', blob, [1, 3, DET_SIZE, DET_SIZE]) });

      const cand = [];
      for (let idx = 0; idx < STRIDES.length; idx++) {
        const stride = STRIDES[idx];
        const scores = outs[detOut[idx]].data;
        const bbox = outs[detOut[idx + 3]].data;
        const kps = outs[detOut[idx + 6]].data;
        const gw = DET_SIZE / stride, gh = DET_SIZE / stride;
        for (let gy = 0; gy < gh; gy++) {
          for (let gx = 0; gx < gw; gx++) {
            for (let an = 0; an < NUM_ANCHORS; an++) {
              const i = (gy * gw + gx) * NUM_ANCHORS + an;
              const s = scores[i];
              if (s < DET_THRESH) continue;
              const cx = gx * stride, cy = gy * stride;
              const box = [
                (cx - bbox[i * 4] * stride) / detScale, (cy - bbox[i * 4 + 1] * stride) / detScale,
                (cx + bbox[i * 4 + 2] * stride) / detScale, (cy + bbox[i * 4 + 3] * stride) / detScale,
              ];
              const pts = [];
              for (let k = 0; k < 5; k++) {
                pts.push([(cx + kps[i * 10 + k * 2] * stride) / detScale,
                          (cy + kps[i * 10 + k * 2 + 1] * stride) / detScale]);
              }
              cand.push({ bbox: box, kps: pts, score: s });
            }
          }
        }
      }
      cand.sort((p, q) => q.score - p.score);
      return nms(cand, NMS_THRESH);
    }

    async function embed(img, face) {
      const blob = alignedBlob(img, face.kps, recMean, recStd);
      const out = await recSession.run({ [recIn]: new ort.Tensor('float32', blob, [1, 3, 112, 112]) });
      const v = Float32Array.from(out[recOut].data);
      let n = 0; for (let i = 0; i < v.length; i++) n += v[i] * v[i];
      n = Math.sqrt(n) || 1;
      for (let i = 0; i < v.length; i++) v[i] /= n;
      return v;
    }

    async function findFaces(img) {
      const faces = await detect(img);
      for (const f of faces) f.embedding = await embed(img, f);
      return faces;
    }

    return { detect, embed, findFaces };
  }

  function largestFace(faces) {
    let best = null, bestArea = -1;
    for (const f of faces) {
      const a = (f.bbox[2] - f.bbox[0]) * (f.bbox[3] - f.bbox[1]);
      if (a > bestArea) { bestArea = a; best = f; }
    }
    return best;
  }

  // Best cosine similarity per photo. emb8 = Int8Array (nFaces*dim, values = round(127*v)).
  function scorePhotos(q, emb8, faceToPhoto, nPhotos, dim) {
    const best = new Float32Array(nPhotos).fill(-1);
    const nFaces = faceToPhoto.length;
    for (let f = 0, o = 0; f < nFaces; f++, o += dim) {
      let dot = 0;
      for (let d = 0; d < dim; d++) dot += q[d] * emb8[o + d];
      const s = dot / 127;
      const p = faceToPhoto[f];
      if (s > best[p]) best[p] = s;
    }
    return best;
  }

  return { create, largestFace, scorePhotos, estimateNorm };
});
