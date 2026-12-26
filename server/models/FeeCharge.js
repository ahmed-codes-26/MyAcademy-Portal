const mongoose = require('mongoose');
const id = mongoose.Schema.Types.ObjectId;
const schema = new mongoose.Schema({
  student: { type: id, ref: 'Student', required: true },
  year: { type: Number, required: true },
  month: { type: Number, required: true, min: 0, max: 11 },
  amountPaisa: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  paidPaisa: { type: Number, default: 0, min: 0, validate: Number.isSafeInteger },
  dueDate: { type: String, required: true },
  createdBy: { id, role: String, name: String },
}, { timestamps: true });
schema.index({ student: 1, year: 1, month: 1 }, { unique: true });
module.exports = mongoose.model('FeeCharge', schema);
