const settings = require("../db/services/website_settings");
const catalog = require("../db/services/website_catalog");

// Adds each chosen category photo as the website shows it now ({ name, image, podium }),
// or photo: null when that product is hidden or sold out.
async function withPhotos(saved) {
  if (!saved.category_photos.length) return saved;
  const groups = await catalog.getCatalog();
  return { ...saved, category_photos: saved.category_photos.map((c) => ({ ...c, photo: catalog.photoOfProduct(groups, c.footwear_id) })) };
}

// Sends the service's own message for expected problems (400); the rest goes to the error handler.
const handle = (fn) => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err.status) return res.status(err.status).json({ message: err.message });
    next(err);
  }
};

module.exports = {
  // GET /admin/website-settings
  get: handle(async (req, res) => res.json({ settings: await withPhotos(await settings.getSettings()) })),

  // POST /admin/website-settings  { podiums, podium_colors, default_podium_id, default_color_id, category_photos }
  save: handle(async (req, res) => res.json({ settings: await withPhotos(await settings.saveSettings(req.body)) })),
};
