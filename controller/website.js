const catalog = require("../db/services/website_catalog");
const orders = require("../db/services/website_orders");
const alerts = require("../db/services/order_alerts");
const { removeProductPhotos } = require("../db/services/product_photos");
const { saveThumb } = require("../db/services/photo_thumbs");
const cfg = require("../utils/website_config");

module.exports = {
  // GET /public/products?category=&tag=&age=&size=&q=&min_price=&max_price=&sort=&page=&limit=
  async listProducts(req, res, next) {
    try {
      const cards = await catalog.getCards();
      const result = catalog.queryCatalog(cards, req.query);
      res.set("Cache-Control", "public, max-age=60");
      res.json({ ...result, items: result.items.map(catalog.toCard) });
    } catch (err) {
      next(err);
    }
  },

  // GET /public/products/:id   (id = "<group>--<colour>" from a card, or a group id)
  async getProduct(req, res, next) {
    try {
      const groups = await catalog.getCatalog();
      const found = catalog.findProduct(groups, req.params.id);
      if (!found) return res.status(404).json({ message: "This product is not available." });
      res.set("Cache-Control", "public, max-age=60");
      res.json({ product: { ...catalog.toDetail(found.group), selected_color: found.selected_color } });
    } catch (err) {
      next(err);
    }
  },

  // GET /public/filters
  async filters(req, res, next) {
    try {
      const groups = await catalog.getCatalog();
      res.set("Cache-Control", "public, max-age=300");
      res.json({ ...catalog.filtersFrom(groups), category_photos: await catalog.getCategoryPhotos() });
    } catch (err) {
      next(err);
    }
  },

  // GET /public/store
  storeInfo(req, res) {
    res.set("Cache-Control", "public, max-age=3600");
    res.json({
      name: cfg.SHOP_NAME,
      whatsapp: process.env.WHATSAPP_NUMBER,
      stores: [
        { name: "N.D. Footwear (Home store)", map_url: "https://maps.app.goo.gl/u9RsuT267dCJCDCW6", lat: 28.4516267, lng: 77.0204276, hours: "Open every day, 4:30 pm – 9:30 pm" },
        { name: "N.D. Footwear (Sadar Bazar)", map_url: "https://maps.app.goo.gl/RELcQ5tM9S5GGYYY6", lat: 28.4605432, lng: 77.0284808, hours: "Saturday, Sunday and national holidays, 11:00 am – 9:30 pm" },
      ],
      delivery: "Local delivery first. Parcel or Porter for other areas.",
    });
  },

  // POST /public/orders
  async placeOrder(req, res, next) {
    try {
      const result = await orders.placeOrder(req.body, req.user || null);
      res.status(201).json(result);
    } catch (err) {
      if (err.status) return res.status(err.status).json({ message: err.message, ...(err.details || {}) });
      next(err);
    }
  },

  // GET /admin/orders?status=&page=&limit=&q=
  async adminListOrders(req, res, next) {
    try {
      res.json(await orders.listOrders(req.query));
    } catch (err) {
      next(err);
    }
  },

  // POST /admin/orders/:order_no/status  { status, note }
  async adminUpdateStatus(req, res, next) {
    try {
      const order = await orders.updateStatus(req.params.order_no, req.body.status, req.body.note, req.user && req.user.email);
      res.json({ order });
    } catch (err) {
      if (err.status) return res.status(err.status).json({ message: err.message });
      next(err);
    }
  },

  // POST /admin/orders/:order_no/delivery  { delivery_charge }  (empty clears it)
  async adminSetDelivery(req, res, next) {
    try {
      const order = await orders.setDeliveryCharge(req.params.order_no, req.body.delivery_charge);
      res.json({ order });
    } catch (err) {
      if (err.status) return res.status(err.status).json({ message: err.message });
      next(err);
    }
  },

  // POST /admin/push-devices  { token }  (this phone gets new-order notifications)
  async adminAddPushDevice(req, res, next) {
    try {
      const token = req.body.token;
      if (typeof token !== "string" || !token || token.length > 4096) {
        return res.status(400).json({ message: "The phone's notification token is missing." });
      }
      await alerts.addDevice(token, req.user.email);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  },

  // POST /admin/push-devices/delete  { token }  (on logout)
  async adminRemovePushDevice(req, res, next) {
    try {
      await alerts.removeDevice(String(req.body.token || ""));
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  },

  // POST /admin/products/:footwear_id/remove-photos
  async adminRemoveProductPhotos(req, res, next) {
    try {
      res.json(await removeProductPhotos(req.params.footwear_id));
    } catch (err) {
      if (err.status) return res.status(err.status).json({ message: err.message });
      next(err);
    }
  },

  // POST /admin/photo-thumbs  { url, thumb }
  // The admin app uploads a small copy of each photo for the website's cards.
  async adminSavePhotoThumb(req, res, next) {
    try {
      if (!(await saveThumb(String(req.body.url || ""), String(req.body.thumb || "")))) {
        return res.status(400).json({ message: "The photo and its small copy must both be uploaded files." });
      }
      catalog.clearCatalogCache();
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  },

  // POST /admin/uploads/presign  { name, size, type }
  // Returns a one-time upload URL so the app never holds the UploadThing key.
  async presignUpload(req, res, next) {
    try {
      const key = process.env.UPLOADTHING_SECRET.trim();
      const name = String(req.body.name || "photo.jpg").slice(0, 120);
      const size = Number(req.body.size);
      const type = String(req.body.type || "");
      // SVG: podiums in the website settings (the website only shows them as images).
      const isImage = /^image\/(jpeg|png|webp|gif|heic|heif|svg\+xml)$/.test(type);
      const isVideo = /^video\/(mp4|webm|quicktime)$/.test(type);
      if (!isImage && !isVideo) return res.status(400).json({ message: "Only photos (JPG, PNG, WEBP, SVG) and videos (MP4) can be uploaded." });
      // Website photos are uploaded as picked (PNG cut-outs keep their transparency).
      const maxBytes = isImage ? 32 * 1024 * 1024 : 64 * 1024 * 1024;
      if (!Number.isFinite(size) || size <= 0 || size > maxBytes) {
        return res.status(400).json({ message: `File is too large. Limit is ${maxBytes / 1024 / 1024} MB.` });
      }
      const resp = await fetch("https://api.uploadthing.com/v6/uploadFiles", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Uploadthing-Api-Key": key },
        body: JSON.stringify({
          files: [{ name, size, type }],
          acl: "public-read",
          contentDisposition: "inline",
        }),
      });
      if (!resp.ok) {
        console.error("UploadThing presign failed", resp.status, await resp.text().catch(() => ""));
        return res.status(502).json({ message: "Could not start the upload. Try again." });
      }
      const data = await resp.json();
      const info = data && data.data && data.data[0];
      if (!info) return res.status(502).json({ message: "Could not start the upload. Try again." });
      res.json({ url: info.url, fields: info.fields || {}, file_url: info.fileUrl });
    } catch (err) {
      next(err);
    }
  },
};
