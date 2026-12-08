const PosterModel = require("../models/website_poster");
const FootwearModel = require("../models/footwear");
const OrderModel = require("../models/order");
const { MAX_POSTERS, POSTER_LINK_TYPES } = require("../../utils/website_config");
const { isHttpUrl, badRequest } = require("../../utils/website_fields");
const { cleanText } = require("../../utils/validation");
const { fileKey, deleteFiles } = require("../../utils/uploadthing");

const ORDER = { position: 1, _id: 1 };

const toJson = (p) => ({
  id: String(p._id),
  image: p.image,
  width: p.width,
  height: p.height,
  phone_image: p.phone_image || null,
  phone_width: p.phone_width || null,
  phone_height: p.phone_height || null,
  title: p.title,
  link_type: p.link_type,
  link_value: p.link_value,
  active: p.active,
});

function notFound() {
  const err = new Error("This poster no longer exists. Refresh the list.");
  err.status = 404;
  return err;
}

// Checks the id first: a malformed one would otherwise be a server error.
function checkId(id) {
  if (!/^[a-f0-9]{24}$/i.test(String(id))) throw notFound();
  return String(id);
}

// An uploaded image's address and its size in pixels.
function checkImage(url, w, h) {
  if (!isHttpUrl(url) || !url.startsWith("https://")) throw badRequest("Add the poster image.");
  const width = Math.round(Number(w));
  const height = Math.round(Number(h));
  if (!(width > 0 && height > 0 && width <= 20000 && height <= 20000)) throw badRequest("The poster image could not be read.");
  return { url, width, height };
}

// The parts of a poster that can be set or changed. Only keys present in the body are returned.
function editableFields(body) {
  const out = {};
  if ("title" in body) {
    out.title = cleanText(body.title, 100);
    if (!out.title) throw badRequest("Enter a short name for the poster.");
  }
  if ("link_type" in body) {
    if (!POSTER_LINK_TYPES.includes(body.link_type)) throw badRequest("Choose what the poster opens.");
    const needsValue = ["category", "tag", "search"].includes(body.link_type);
    out.link_type = body.link_type;
    out.link_value = needsValue ? cleanText(body.link_value, 80) : "";
    if (needsValue && !out.link_value) throw badRequest("Choose what the poster opens.");
  }
  if ("active" in body) out.active = body.active === true;
  if ("image" in body) {
    const { url, width, height } = checkImage(body.image, body.width, body.height);
    Object.assign(out, { image: url, width, height });
  }
  if ("phone_image" in body) {
    // Empty removes the phone image.
    const img = body.phone_image ? checkImage(body.phone_image, body.phone_width, body.phone_height) : null;
    out.phone_image = img ? img.url : null;
    out.phone_width = img ? img.width : null;
    out.phone_height = img ? img.height : null;
  }
  return out;
}

// True if another poster, a product or an order still shows this file.
async function isFileUsed(key) {
  const url = new RegExp(key.replace(/\./g, "\\."));
  const used = await Promise.all([
    PosterModel.exists({ $or: [{ image: url }, { phone_image: url }] }),
    FootwearModel.exists({ $or: [{ images: url }, { newImages: url }, { "website_media.url": url }] }),
    OrderModel.exists({ "items.image": url }),
  ]);
  return used.some(Boolean);
}

// Deletes images a poster no longer uses from UploadThing. Call it after the poster
// is saved or deleted. A failure is only logged: the poster change itself is done.
async function deleteUnusedImages(urls) {
  try {
    const keys = [...new Set(urls.map(fileKey).filter(Boolean))];
    const unused = [];
    for (const key of keys) if (!(await isFileUsed(key))) unused.push(key);
    if (unused.length) await deleteFiles(unused);
  } catch (err) {
    console.error("Poster images were not deleted from UploadThing", urls, err);
  }
}

async function listPosters({ activeOnly = false } = {}) {
  const posters = await PosterModel.find(activeOnly ? { active: true } : {}).sort(ORDER).lean();
  return posters.map(toJson);
}

async function addPoster(body = {}) {
  // The image is required here (an edit may leave it out).
  const fields = editableFields({ ...body, image: body.image });
  if ((await PosterModel.countDocuments()) >= MAX_POSTERS) {
    throw badRequest(`Up to ${MAX_POSTERS} posters. Delete an old one first.`);
  }
  // A new poster goes on top of the stack: the latest is shown first.
  const first = await PosterModel.findOne().sort(ORDER).lean();
  const poster = await PosterModel.create({
    title: "N.D. Footwear poster",
    ...fields,
    position: first ? first.position - 1 : 0,
  });
  return toJson(poster);
}

async function updatePoster(id, body = {}) {
  const changes = editableFields(body);
  const before = await PosterModel.findByIdAndUpdate(checkId(id), { $set: changes }, { returnDocument: "before" }).lean();
  if (!before) throw notFound();
  const replaced = ["image", "phone_image"].filter((k) => k in changes && before[k] !== changes[k]).map((k) => before[k]);
  if (replaced.length) await deleteUnusedImages(replaced);
  return toJson({ ...before, ...changes });
}

async function deletePoster(id) {
  const poster = await PosterModel.findByIdAndDelete(checkId(id)).lean();
  if (!poster) throw notFound();
  await deleteUnusedImages([poster.image, poster.phone_image]);
}

// ids: every poster id, in the order they should appear.
async function reorderPosters(ids) {
  if (!Array.isArray(ids) || !ids.length || ids.length > MAX_POSTERS) throw badRequest("The new order could not be read.");
  await PosterModel.bulkWrite(
    ids.map((id, position) => ({ updateOne: { filter: { _id: checkId(id) }, update: { $set: { position } } } }))
  );
  return listPosters();
}

module.exports = { listPosters, addPoster, updatePoster, deletePoster, reorderPosters };
