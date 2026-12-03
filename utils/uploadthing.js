// Deleting files from UploadThing storage. Uploads are in controller/website.js (presignUpload).

// The file's key from its address, e.g. https://utfs.io/f/<key>; null for any other site.
function fileKey(url) {
  try {
    const { hostname, pathname } = new URL(url);
    if (hostname !== "utfs.io" && !hostname.endsWith(".ufs.sh")) return null;
    const match = pathname.match(/^\/f\/([\w.-]+)$/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

async function deleteFiles(fileKeys) {
  const resp = await fetch("https://api.uploadthing.com/v6/deleteFiles", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Uploadthing-Api-Key": process.env.UPLOADTHING_SECRET.trim() },
    body: JSON.stringify({ fileKeys }),
    signal: AbortSignal.timeout(8000),
  });
  if (!resp.ok) throw new Error(`UploadThing delete failed: HTTP ${resp.status}`);
}

module.exports = { fileKey, deleteFiles };
