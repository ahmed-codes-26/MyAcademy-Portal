const AuditLog = require('../models/AuditLog');
const { dateOnly } = require('../middleware/validation');
const { reportError } = require('./logger');

// Never serialize a request, model or recovery payload into the activity history.
function identity(user, role) {
  return { id: user._id, name: user.name, role, rollNumber: user.rollNumber };
}
function event(req, category, action, details = {}) {
  return { category, action, actor: identity(req.user, req.userRole), ...details };
}
function record(entry, session) {
  return new AuditLog(entry).save({ session });
}
const visibleFields = new Set(['name', 'phone', 'email', 'studentClass', 'assignedTeacher', 'fees',
  'feeExempt', 'feesPaid', 'enrollmentDate', 'batchName', 'profilePicture', 'canRecordFees', 'subjects',
  'guardianName', 'guardianPhone', 'guardianConsent', 'password']);

async function saveAccount(req, user) {
  const creating = user.isNew;
  const fields = user.modifiedPaths().filter(key => visibleFields.has(key));
  const target = identity(user, user.constructor.modelName.toLowerCase());
  // Do not replay a document's password-hashing save hook on a transaction retry.
  const session = await AuditLog.startSession();
  try {
    session.startTransaction();
    const billing = target.role === 'student' && (creating || fields.some(field =>
      ['fees', 'feeExempt', 'enrollmentDate'].includes(field))) ? require('../services/monthlyBilling') : null;
    if (billing && creating && user.feeExempt) user.billedThrough = billing.current();
    if (billing && !creating) {
      const previous = await user.constructor.findById(user._id, require('./feePolicy').privateFeeFields).session(session);
      await billing.accrue(previous, session, billing.current() - 1);
      // Resume at the current month after a waiver or a zero rate ends.
      if ((previous.feeExempt && !user.feeExempt) || (!previous.fees && user.fees)) {
        user.billedThrough = billing.current() - 1;
      }
    }
    await user.save({ session });
    if (billing) {
      const updated = await user.constructor.findById(user._id, require('./feePolicy').privateFeeFields).session(session);
      await billing.accrue(updated, session);
    }
    if (creating || fields.length) {
      await record(event(req, 'Accounts', creating ? 'Account created' : 'Account updated',
        { target, fields: creating ? undefined : fields }), session);
    }
    await session.commitTransaction();
  } finally {
    user.$session(null);
    await session.endSession();
  }
}

// Run conditional changes and their history entry in the same transaction.
function tracked(change, describe) {
  return AuditLog.db.transaction(async session => {
    const result = await change(session);
    const entry = describe(result);
    if (entry) await record(entry, session);
    return result;
  });
}

async function list(req, res) {
  const { category, q = '', day, page = '1' } = req.query;
  if (typeof q !== 'string' || q.length > 80 || typeof page !== 'string' || !/^[1-9]\d{0,5}$/.test(page) ||
      (day !== undefined && !dateOnly(day)) ||
      (category !== undefined && !AuditLog.schema.path('category').enumValues.includes(category))) {
    return res.status(400).json({ message: 'Invalid activity filters.' });
  }
  const filter = {};
  if (category) filter.category = category;
  if (day) filter.createdAt = { $gte: new Date(day), $lt: new Date(Date.parse(day) + 86400000) };
  if (q.trim()) {
    const pattern = new RegExp(q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = ['actor.name', 'actor.role', 'target.name', 'target.role', 'target.rollNumber',
      'action', 'fields', 'day'].map(key => ({ [key]: pattern }));
  }
  try {
    const size = 10;
    const items = await AuditLog.find(filter).sort({ createdAt: -1, _id: -1 })
      .skip((Number(page) - 1) * size).limit(size + 1).lean();
    res.set('Cache-Control', 'no-store').json({ items: items.slice(0, size), hasMore: items.length > size });
  } catch (err) {
    reportError(err, 'activity_read_error', req);
    res.status(500).json({ message: 'Unable to load activity.' });
  }
}
module.exports = { identity, event, record, saveAccount, tracked, list };
