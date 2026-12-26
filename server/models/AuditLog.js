const mongoose = require('mongoose');

const id = mongoose.Schema.Types.ObjectId;
const account = new mongoose.Schema({
  id, role: String, name: String, rollNumber: String,
}, { _id: false });

const schema = new mongoose.Schema({
  category: { type: String, required: true, enum: ['Accounts', 'Recovery', 'Attendance', 'Fees'] },
  action: { type: String, required: true },
  actor: { type: account, required: true },
  target: account,
  fields: { type: [String], default: undefined },
  day: String,
  count: Number,
  replacement: id,
  charge: id,
  payment: id,
  before: String,
  after: String,
  createdAt: { type: Date, default: Date.now },
}, { versionKey: false });
schema.index({ createdAt: -1, _id: -1 });
schema.index({ category: 1, createdAt: -1, _id: -1 });
schema.index({ 'actor.id': 1, day: 1, category: 1 });

module.exports = mongoose.model('AuditLog', schema);
