// Small copies of photos for the website's cards (see models/photo_thumb.js).
const PhotoThumbModel = require("../models/photo_thumb");
const { fileKey } = require("../../utils/uploadthing");

/** Saves `thumb` as the small copy of the photo at `url`. Both must be UploadThing files. */
async function saveThumb(url, thumb) {
  const key = fileKey(url);
  if (!key || !fileKey(thumb) || key === fileKey(thumb)) return false;
  await PhotoThumbModel.updateOne({ key }, { $set: { thumb } }, { upsert: true });
  return true;
}

/** Map of photo address -> small copy's address, for the photos that have one. */
async function thumbsFor(urls) {
  const keyOf = new Map();
  for (const url of new Set(urls)) {
    const key = fileKey(url);
    if (key) keyOf.set(url, key);
  }
  if (!keyOf.size) return new Map();
  const rows = await PhotoThumbModel.find({ key: { $in: [...new Set(keyOf.values())] } }, { key: 1, thumb: 1 }).lean();
  const thumbOfKey = new Map(rows.map((r) => [r.key, r.thumb]));
  const result = new Map();
  for (const [url, key] of keyOf) if (thumbOfKey.has(key)) result.set(url, thumbOfKey.get(key));
  return result;
}

/** File keys of the small copies of these photos (by file key). */
async function thumbKeysOf(photoKeys) {
  if (!photoKeys.length) return [];
  const rows = await PhotoThumbModel.find({ key: { $in: photoKeys } }, { thumb: 1 }).lean();
  return rows.map((r) => fileKey(r.thumb)).filter(Boolean);
}

/** Forgets the small copies of these photos (after their files are deleted). */
async function forgetThumbsOf(photoKeys) {
  if (photoKeys.length) await PhotoThumbModel.deleteMany({ key: { $in: photoKeys } });
}

module.exports = { saveThumb, thumbsFor, thumbKeysOf, forgetThumbsOf };
