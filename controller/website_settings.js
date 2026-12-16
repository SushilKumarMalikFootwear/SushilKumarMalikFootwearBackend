const settings = require("../db/services/website_settings");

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
  get: handle(async (req, res) => res.json({ settings: await settings.getSettings() })),

  // POST /admin/website-settings  { podiums, podium_colors, default_podium_id, default_color_id }
  save: handle(async (req, res) => res.json({ settings: await settings.saveSettings(req.body) })),
};
