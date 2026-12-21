const { Schema, SchemaTypes } = require("../connect");
const mongoose = require("../connect");

// A phone with the admin app that gets a notification for new website orders.
const pushDeviceSchema = new Schema(
  {
    token: { type: SchemaTypes.String, required: true, unique: true }, // Firebase's address for this app install
    email: { type: SchemaTypes.String, required: true, lowercase: true, trim: true }, // admin logged in on the phone
  },
  { timestamps: true }
);

module.exports = mongoose.model("push_device", pushDeviceSchema);
