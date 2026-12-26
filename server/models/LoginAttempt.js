const mongoose = require('mongoose');
const { createHash } = require('node:crypto');
const windowMs = 15 * 60 * 1000;
const schema = new mongoose.Schema({
  _id: String,
  failures: [Date],
  expiresAt: { type: Date, expires: 0 },
}, { versionKey: false });

schema.statics.key = (role, login) => createHash('sha256')
  .update((role || 'auto') + ':' + login.trim().toLowerCase()).digest('hex');

schema.statics.retryAfter = async function (key, now = Date.now()) {
  const lock = await this.findOne({ _id: key, 'failures.4': { $exists: true } }).lean();
  return lock ? Math.max(0, Math.ceil((lock.expiresAt - now) / 1000)) : 0;
};

// Update atomically across workers. TTL cleanup can lag, so check dates on every attempt.
schema.statics.fail = function (key, now = Date.now()) {
  const locked = { $and: [{ $gte: [{ $size: { $ifNull: ['$failures', []] } }, 5] },
    { $gt: ['$expiresAt', new Date(now)] }] };
  const recent = { $filter: { input: { $ifNull: ['$failures', []] }, as: 'at',
    cond: { $gt: ['$$at', new Date(now - windowMs)] } } };
  return this.updateOne({ _id: key }, [{ $set: {
    failures: { $cond: [locked, '$failures', { $concatArrays: [recent, [new Date(now)]] }] },
    expiresAt: { $cond: [locked, '$expiresAt', new Date(now + windowMs)] },
  } }], { upsert: true, updatePipeline: true });
};

module.exports = mongoose.model('LoginAttempt', schema);
