const mongoose = require('mongoose');
const { ObjectId } = mongoose.Schema.Types;

const schema = new mongoose.Schema({
  attendance: { type: ObjectId, required: true, ref: 'Attendance' },
  teacher: { type: ObjectId, required: true, ref: 'Teacher' },
  date: { type: Date, required: true },
  providerId: { type: String, required: true },
  status: { type: String, default: 'queued', enum: ['queued', 'sent', 'delivered', 'failed', 'unknown'] },
  reason: String,
}, { timestamps: true });

schema.index({ teacher: 1, date: 1 });
schema.index({ providerId: 1 }, { unique: true });
module.exports = mongoose.model('AbsenceAlert', schema);
