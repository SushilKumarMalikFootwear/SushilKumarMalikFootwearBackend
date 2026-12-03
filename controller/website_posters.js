const posters = require("../db/services/website_posters");

// Sends the service's own message for expected problems (400, 404); the rest goes to the error handler.
const handle = (fn) => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err.status) return res.status(err.status).json({ message: err.message });
    next(err);
  }
};

module.exports = {
  // GET /public/posters
  publicList: handle(async (req, res) => {
    res.set("Cache-Control", "public, max-age=60");
    res.json({ posters: await posters.listPosters({ activeOnly: true }) });
  }),

  // GET /admin/posters
  adminList: handle(async (req, res) => res.json({ posters: await posters.listPosters() })),

  // POST /admin/posters  { image, width, height, title, link_type, link_value }
  //   and optionally { phone_image, phone_width, phone_height }
  add: handle(async (req, res) => res.status(201).json({ poster: await posters.addPoster(req.body) })),

  // POST /admin/posters/order  { ids }
  reorder: handle(async (req, res) => res.json({ posters: await posters.reorderPosters(req.body.ids) })),

  // POST /admin/posters/:id  { title, link_type, link_value, active, phone_image, phone_width, phone_height }
  //   or { image, width, height }  (any of them; an empty phone_image removes it)
  update: handle(async (req, res) => res.json({ poster: await posters.updatePoster(req.params.id, req.body) })),

  // POST /admin/posters/:id/delete
  remove: handle(async (req, res) => {
    await posters.deletePoster(req.params.id);
    res.json({ deleted: true });
  }),
};
