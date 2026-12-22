// Deletes uploaded files from UploadThing once nothing shows them any more.
const PosterModel = require("../models/website_poster");
const FootwearModel = require("../models/footwear");
const OrderModel = require("../models/order");
const SettingsModel = require("../models/website_settings");
const { fileKey, deleteFiles } = require("../../utils/uploadthing");
const { thumbKeysOf, forgetThumbsOf } = require("./photo_thumbs");

// True if a poster, a product, an order or a podium still uses this file.
async function isFileUsed(key) {
  const url = new RegExp(key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const used = await Promise.all([
    PosterModel.exists({ $or: [{ image: url }, { phone_image: url }] }),
    FootwearModel.exists({ $or: [{ images: url }, { newImages: url }, { "website_media.url": url }] }),
    OrderModel.exists({ "items.image": url }),
    SettingsModel.exists({ "podiums.url": url }),
  ]);
  return used.some(Boolean);
}

/**
 * Deletes the UploadThing files among `urls` that nothing uses any more. Call it
 * after the change that stopped using them is saved. Files on other sites (e.g.
 * old Firebase photos) are skipped. A deleted photo's small copy (for website
 * cards) is deleted with it. A failure is only logged: the change is done.
 * Returns { deleted, in_use, other_site, failed }.
 */
async function deleteUnusedFiles(urls, what = "Files") {
  const list = [...new Set(urls.filter(Boolean))];
  const keys = [...new Set(list.map(fileKey).filter(Boolean))];
  const result = { deleted: 0, in_use: 0, other_site: list.filter((u) => !fileKey(u)).length, failed: 0 };
  try {
    const unused = [];
    for (const key of keys) {
      if (await isFileUsed(key)) result.in_use++;
      else unused.push(key);
    }
    if (unused.length) {
      await deleteFiles([...unused, ...(await thumbKeysOf(unused))]);
      await forgetThumbsOf(unused);
    }
    result.deleted = unused.length;
  } catch (err) {
    result.failed = keys.length - result.in_use;
    console.error(`${what} were not deleted from UploadThing`, urls, err);
  }
  return result;
}

module.exports = { isFileUsed, deleteUnusedFiles };
