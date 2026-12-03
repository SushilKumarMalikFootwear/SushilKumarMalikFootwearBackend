const PosterModel = require("../models/website_poster");
const { MAX_POSTERS, POSTER_LINK_TYPES } = require("../../utils/website_config");
const { isHttpUrl, badRequest } = require("../../utils/website_fields");
const { cleanText } = require("../../utils/validation");

const ORDER = { position: 1, _id: 1 };

const toJson = (p) => ({
  id: String(p._id),
  image: p.image,
  width: p.width,
  height: p.height,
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

// Title, link and on/off: the parts that can be changed after adding. Only keys present in the body are returned.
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
  return out;
}

async function listPosters({ activeOnly = false } = {}) {
  const posters = await PosterModel.find(activeOnly ? { active: true } : {}).sort(ORDER).lean();
  return posters.map(toJson);
}

async function addPoster(body = {}) {
  if (!isHttpUrl(body.image) || !body.image.startsWith("https://")) throw badRequest("Add the poster image.");
  const width = Math.round(Number(body.width));
  const height = Math.round(Number(body.height));
  if (!(width > 0 && height > 0 && width <= 20000 && height <= 20000)) throw badRequest("The poster image could not be read.");
  if ((await PosterModel.countDocuments()) >= MAX_POSTERS) {
    throw badRequest(`Up to ${MAX_POSTERS} posters. Delete an old one first.`);
  }
  const last = await PosterModel.findOne().sort({ position: -1 }).lean();
  const poster = await PosterModel.create({
    title: "N.D. Footwear poster",
    ...editableFields(body),
    image: body.image,
    width,
    height,
    position: last ? last.position + 1 : 0,
  });
  return toJson(poster);
}

async function updatePoster(id, body = {}) {
  const poster = await PosterModel.findByIdAndUpdate(checkId(id), { $set: editableFields(body) }, { returnDocument: "after" });
  if (!poster) throw notFound();
  return toJson(poster);
}

async function deletePoster(id) {
  if (!(await PosterModel.findByIdAndDelete(checkId(id)))) throw notFound();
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
