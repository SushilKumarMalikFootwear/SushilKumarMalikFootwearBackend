const { Schema, SchemaTypes } = require("../connect");
const mongoose = require("../connect");

// A small copy of an uploaded photo, for the website's product cards and category
// tiles (the admin app uploads it next to the full photo). Keyed by the full
// photo's UploadThing file key, so products that share a photo share its copy.
const photoThumbSchema = new Schema(
  {
    key: { type: SchemaTypes.String, required: true, unique: true }, // the full photo's file key
    thumb: { type: SchemaTypes.String, required: true }, // address of the small copy
  },
  { timestamps: true }
);

module.exports = mongoose.model("photo_thumb", photoThumbSchema);
