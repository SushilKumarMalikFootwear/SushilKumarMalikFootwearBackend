// Website settings: podiums (SVGs) and podium colours for website photos.
const mongoose = require("../connect");
const SettingsModel = require("../models/website_settings");
const { isHttpUrl, badRequest } = require("../../utils/website_fields");
const { cleanText } = require("../../utils/validation");
const { deleteUnusedFiles } = require("./file_cleanup");

const MAX_PODIUMS = 30;
const MAX_COLOURS = 50;
const MAX_CATEGORY_PHOTOS = 100;
const MAX_OFFSET = 40; // % of the photo's height, either way

const EMPTY = { podiums: [], podium_colors: [], default_podium_id: null, default_color_id: null, category_photos: [] };

function toJson(doc) {
  if (!doc) return { ...EMPTY };
  return {
    podiums: (doc.podiums || []).map((p) => ({ id: String(p._id), name: p.name, url: p.url, default_offset: p.default_offset || 0 })),
    podium_colors: (doc.podium_colors || []).map((c) => ({ id: String(c._id), name: c.name, hex: c.hex })),
    default_podium_id: doc.default_podium_id || null,
    default_color_id: doc.default_color_id || null,
    category_photos: (doc.category_photos || []).map((c) => ({ category: c.category, footwear_id: c.footwear_id })),
  };
}

/** Shoe height on the podium: a number of % (+ is lower), rounded to half a percent. */
function cleanOffset(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(Math.max(-MAX_OFFSET, Math.min(MAX_OFFSET, n)) * 2) / 2;
}

// Keeps an existing id, or makes a new one for an item added in the app.
function idFor(raw, existingIds) {
  const id = raw && String(raw);
  return id && existingIds.has(id) ? new mongoose.Types.ObjectId(id) : new mongoose.Types.ObjectId();
}

/** One product per category; incomplete rows are dropped. */
function cleanCategoryPhotos(list) {
  if (list.length > MAX_CATEGORY_PHOTOS) throw badRequest(`Up to ${MAX_CATEGORY_PHOTOS} category photos.`);
  const byCategory = new Map();
  for (const row of list) {
    const category = cleanText(row?.category, 60);
    const footwear_id = cleanText(row?.footwear_id, 100);
    if (category && footwear_id) byCategory.set(category.toLowerCase(), { category, footwear_id });
  }
  return [...byCategory.values()];
}

async function getSettings() {
  return toJson(await SettingsModel.findOne({ key: "main" }).lean());
}

/**
 * Replaces the settings with `body` ({ podiums, podium_colors, default_podium_id,
 * default_color_id, category_photos }). Podium SVGs that are no longer used are deleted from UploadThing.
 */
async function saveSettings(body) {
  const current = await SettingsModel.findOne({ key: "main" }).lean();
  const oldPodiumIds = new Set((current?.podiums || []).map((p) => String(p._id)));
  const oldColourIds = new Set((current?.podium_colors || []).map((c) => String(c._id)));

  const podiumsIn = Array.isArray(body?.podiums) ? body.podiums : [];
  const coloursIn = Array.isArray(body?.podium_colors) ? body.podium_colors : [];
  if (podiumsIn.length > MAX_PODIUMS) throw badRequest(`Up to ${MAX_PODIUMS} podiums.`);
  if (coloursIn.length > MAX_COLOURS) throw badRequest(`Up to ${MAX_COLOURS} colours.`);

  // Ids sent by the app for new items are only temporary, so map them to the saved ones.
  const podiumIdMap = new Map();
  const podiums = podiumsIn.map((p) => {
    const name = cleanText(p?.name, 40);
    if (!name) throw badRequest("Give every podium a name.");
    if (!isHttpUrl(p?.url) || !String(p.url).startsWith("https://")) throw badRequest(`Upload the SVG for podium "${name}".`);
    const _id = idFor(p.id, oldPodiumIds);
    podiumIdMap.set(String(p.id), String(_id));
    return { _id, name, url: p.url, default_offset: cleanOffset(p.default_offset) };
  });
  const colourIdMap = new Map();
  const podium_colors = coloursIn.map((c) => {
    const name = cleanText(c?.name, 40);
    if (!name) throw badRequest("Give every colour a name.");
    const hex = String(c?.hex || "").trim().toLowerCase();
    if (!/^#[0-9a-f]{6}$/.test(hex)) throw badRequest(`Colour "${name}" needs a code like #f5efe6.`);
    const _id = idFor(c.id, oldColourIds);
    colourIdMap.set(String(c.id), String(_id));
    return { _id, name, hex };
  });

  const pick = (raw, map) => (raw && map.has(String(raw)) ? map.get(String(raw)) : null);
  const doc = {
    podiums,
    podium_colors,
    // A removed default falls back to the first one in the list.
    default_podium_id: pick(body?.default_podium_id, podiumIdMap) || (podiums[0] ? String(podiums[0]._id) : null),
    default_color_id: pick(body?.default_color_id, colourIdMap),
  };
  // Older admin apps don't send this: keep what is saved.
  if (Array.isArray(body?.category_photos)) doc.category_photos = cleanCategoryPhotos(body.category_photos);
  const saved = await SettingsModel.findOneAndUpdate({ key: "main" }, { $set: doc }, { upsert: true, returnDocument: "after", lean: true });

  const kept = new Set(podiums.map((p) => p.url));
  const removed = (current?.podiums || []).map((p) => p.url).filter((u) => !kept.has(u));
  if (removed.length) await deleteUnusedFiles(removed, "Podium SVGs");

  require("./website_catalog").clearCatalogCache();
  return toJson(saved);
}

module.exports = { getSettings, saveSettings, cleanOffset, MAX_OFFSET };
