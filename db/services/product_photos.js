const FootwearModel = require("../models/footwear");
const { clearCatalogCache } = require("./website_catalog");
const { deleteUnusedFiles } = require("./file_cleanup");

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

/**
 * Removes all photos of a product (app photos and website photos), for old stock
 * that will not be sold again, and deletes the files from UploadThing unless
 * another product, poster or order still shows them. Old Firebase photos are only
 * unlinked: the server has no access to delete them there.
 */
async function removeProductPhotos(footwearId) {
  const product = await FootwearModel.findOne(
    { footwear_id: String(footwearId || "") },
    { images: 1, newImages: 1, website_media: 1 }
  ).lean();
  if (!product) throw httpError(404, "Product not found.");
  const urls = [
    ...(product.images || []),
    ...(product.newImages || []),
    ...(product.website_media || []).map((m) => m && m.url),
  ].filter((u) => typeof u === "string" && u.trim());
  await FootwearModel.updateOne(
    { _id: product._id },
    { $set: { images: [], newImages: [], website_media: [] } }
  );
  clearCatalogCache();
  const files = await deleteUnusedFiles(urls, "Product photos");
  return { removed: new Set(urls).size, ...files };
}

module.exports = { removeProductPhotos };
