const { Schema, SchemaTypes } = require("../connect");
const mongoose = require("../connect");

// A podium the website draws behind website photos (cut-outs): an SVG on a
// square canvas, the same shape as the photo, with the podium where it belongs.
const podiumSchema = new Schema(
  {
    name: { type: SchemaTypes.String, required: true },
    url: { type: SchemaTypes.String, required: true }, // the uploaded SVG
    // Where the shoe stands by default: % of the photo's height, + moves it down.
    default_offset: { type: SchemaTypes.Number, default: 0 },
  },
  { _id: true }
);

// A colour the website tints a podium with (white parts become this colour).
const podiumColourSchema = new Schema(
  {
    name: { type: SchemaTypes.String, required: true },
    hex: { type: SchemaTypes.String, required: true }, // "#rrggbb"
  },
  { _id: true }
);

// The product whose photo stands for a category on the home page.
const categoryPhotoSchema = new Schema(
  {
    category: { type: SchemaTypes.String, required: true },
    footwear_id: { type: SchemaTypes.String, required: true },
  },
  { _id: false }
);

// Website settings. There is one document, with key "main".
const settingsSchema = new Schema(
  {
    key: { type: SchemaTypes.String, required: true, unique: true, default: "main" },
    podiums: { type: [podiumSchema], default: [] },
    podium_colors: { type: [podiumColourSchema], default: [] },
    // Used by website photos that don't choose their own.
    default_podium_id: { type: SchemaTypes.String, default: null },
    default_color_id: { type: SchemaTypes.String, default: null },
    // Categories not listed here get a photo automatically.
    category_photos: { type: [categoryPhotoSchema], default: [] },
  },
  { timestamps: true }
);

module.exports = mongoose.model("website_settings", settingsSchema);
