const mongoose = require('mongoose');
const id = mongoose.Schema.Types.ObjectId;
const schema = new mongoose.Schema({
  charge: { type: id, ref: 'FeeCharge', required: true },
  kind: { type: String, enum: ['payment', 'reversal'], required: true },
  amountPaisa: { type: Number, min: 1, required: true, validate: Number.isSafeInteger },
  date: { type: String, required: true },
  method: String,
  actor: { id, role: String, name: String },
  reason: { type: String, maxlength: 500, required() { return this.kind === 'reversal'; } },
  reversesId: { type: id, ref: 'Payment', required() { return this.kind === 'reversal'; } },
  requestId: String,
}, { timestamps: { createdAt: true, updatedAt: false } });
schema.index({ charge: 1, createdAt: -1 });
schema.index({ reversesId: 1 }, { unique: true, partialFilterExpression: { kind: 'reversal' } });
schema.index({ requestId: 1 }, { unique: true, sparse: true });
module.exports = mongoose.model('Payment', schema);
