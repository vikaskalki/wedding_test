// Edit these values, save, and reload the page. No other file needs changing.
window.FACE_FINDER_CONFIG = {
  // ---- What guests read -------------------------------------------------
  names: "Vikas & Sucharitha",                       // EDIT: your names, e.g. "Asha & Rohan"
  kicker: "Thank you for celebrating with us",  // small line above the names
  date: "8th November 2025",                                     // e.g. "31 July 2025". Leave "" to hide
  venue: "Kurnool & Vizag",                                    // e.g. "Bengaluru". Leave "" to hide
  message: "Having you with us made our wedding day. Take a selfie and we'll find every photo you're in, ready to download, share and keep.",
  signoff: "With love",                         // shown above your names at the bottom

  // Optional photo in an arch frame at the top. Paste a Drive file ID
  // (the "id" column in drive_ids.csv). Leave "" for none.
  heroPhotoId: "187h_slPi50cOt8Mk0SqI06MNBTj3hr61",

  // ---- Matching ----------------------------------------------------------
  // Cosine similarity cutoff. 0.35 worked on your 99-photo test.
  // Higher = fewer, safer matches. Lower = more matches, more look-alikes.
  threshold: 0.35,

  // ---- Downloads ---------------------------------------------------------
  zipName: "wedding-photos",   // file name of the ZIP (".zip" is added)
  zipPartMB: 120,              // large sets are split into ZIP parts of about this size
  // Places the page tries, in order, when fetching photos for the ZIP. The first
  // one that works in the guest's browser is used. {id} = the Drive file ID.
  bulkUrls: [
    "https://lh3.googleusercontent.com/d/{id}=d",
    "https://lh3.googleusercontent.com/d/{id}=s0",
    "https://drive.google.com/uc?export=download&id={id}"
  ],

  // ---- Optional passcode screen ------------------------------------------
  // Leave "" to turn it off. This only hides the page: anyone who knows the
  // site's file addresses can still fetch the data files. A doorbell, not a lock.
  // To make the value for passcode "tulip2027", run in PowerShell:
  //   $b=[Text.Encoding]::UTF8.GetBytes("tulip2027"); ([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($b)) -replace '-','').ToLower()
  passcodeSha256: "",

  // ---- Technical ----------------------------------------------------------
  pageSize: 60,          // photos shown per page of results
  ortVersion: "1.31.1"   // face-matching runtime loaded from a CDN
};
