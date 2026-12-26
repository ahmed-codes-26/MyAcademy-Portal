const mongoose = require('mongoose');

// A signed session ID spans token refreshes. No raw token is stored here.
const schema = new mongoose.Schema({
  _id: String,
  expiresAt: { type: Date, required: true, expires: 0 },
}, { versionKey: false });
module.exports = mongoose.model('RevokedSession', schema);
