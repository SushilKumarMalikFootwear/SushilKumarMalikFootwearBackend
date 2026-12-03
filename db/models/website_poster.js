const { Schema, SchemaTypes } = require("../connect");
const mongoose = require("../connect");
const { POSTER_LINK_TYPES } = require("../../utils/website_config");

// A poster in the carousel at the top of the website's home page.
const posterSchema = new Schema(
  {
    image: { type: SchemaTypes.String, required: true },
    // Size of the image in pixels, so the website can keep its space while it loads.
    width: { type: SchemaTypes.Number, required: true },
    height: { type: SchemaTypes.Number, required: true },
    // Optional second image for phones, usually taller. Without it, phones show `image`.
    phone_image: { type: SchemaTypes.String, default: null },
    phone_width: { type: SchemaTypes.Number, default: null },
    phone_height: { type: SchemaTypes.Number, default: null },
    title: { type: SchemaTypes.String, required: true }, // read out by screen readers
    // What opens when a customer taps the poster, e.g. { type: "category", value: "Child Sandal" }.
    link_type: { type: SchemaTypes.String, enum: POSTER_LINK_TYPES, default: "none" },
    link_value: { type: SchemaTypes.String, default: "" },
    active: { type: SchemaTypes.Boolean, default: true },
    position: { type: SchemaTypes.Number, default: 0 }, // lowest first
  },
  { timestamps: true }
);

module.exports = mongoose.model("website_poster", posterSchema);
