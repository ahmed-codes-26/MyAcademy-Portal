const express = require('express');
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { rateLimit } = require('express-rate-limit');
const { bodyFields, text, password } = require('../middleware/validation');
const mail = require('../services/resetEmail');
const models = {
  admin: require('../models/Admin'),
  teacher: require('../models/Teacher'),
  student: require('../models/Student'),
};
const audit = require('../utils/audit');
const router = express.Router();
const roleRule = value => typeof value === 'string' && Object.hasOwn(models, value);
const digest = token => crypto.createHash('sha256').update(token).digest('hex');
const limit = max => rateLimit({ limit: max, windowMs: 15 * 60 * 1000, standardHeaders: 'draft-7',
  legacyHeaders: false, message: { message: 'Too many attempts. Please try again later.' } });

async function deliver(role, identifier, requestId) {
  const Model = models[role];
  const filter = role === 'student' ? { rollNumber: identifier.toUpperCase() } : { email: identifier.toLowerCase() };
  if (role !== 'admin') filter.active = { $ne: false };
  const matches = await Model.find(filter).select('email rollNumber password').limit(2).lean();
  if (!matches.length) return 'missing';
  if (matches.length > 1 || !matches[0].email) return 'unavailable';
  const user = matches[0];
  const token = crypto.randomBytes(32).toString('hex');
  const resetDigest = digest(token);
  const now = Date.now();
  const result = await Model.updateOne({
    ...filter, _id: user._id, email: user.email, password: user.password,
    $or: [{ resetExpires: null }, { resetExpires: { $lte: new Date(now + 29 * 60000) } }],
  }, { $unset: { resetCompletedAt: 1 }, $set: { resetRequestId: requestId, resetDigest, resetExpires: new Date(now + 30 * 60000) } });
  if (!result.modifiedCount) return 'cooldown';
  try {
    await mail.sendReset({ to: user.email, role, rollNumber: user.rollNumber, token });
    return 'sent';
  } catch (error) {
    await Model.updateOne({ _id: user._id, resetDigest }, { $unset: { resetRequestId: 1, resetDigest: 1, resetExpires: 1 } });
    throw error;
  }
}

router.post('/request-reset', limit(20), bodyFields({ role: roleRule, identifier: text(254) }), async (req, res) => {
  const { role, identifier } = req.body;
  if (!role || !identifier?.trim()) return res.status(400).json({ message: 'Select your role and enter your login ID.' });
  try { mail.settings(); } catch {
    return res.status(503).json({ message: 'Email recovery is unavailable. Try again later.' });
  }
  // Respond before lookup so account existence and mail delivery take the same public path.
  res.status(202).json({ requestId: req.requestId, message: 'If the account has an email address, a reset link will be sent.' });
  deliver(role, identifier.trim(), req.requestId).catch(error => {
    console.error('Recovery delivery failed', /^Resend HTTP \d{3}$/.test(error.message) ? error.message : error.name);
  });
});

// A receipt can report completion only. Unknown and pending requests look identical.
router.get('/reset-status', limit(1200), async (req, res) => {
  const { role, requestId } = req.query;
  if (!roleRule(role) || typeof requestId !== 'string' ||
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(requestId)) {
    return res.status(400).json({ message: 'Invalid recovery request.' });
  }
  try {
    const completed = await models[role].exists({
      resetRequestId: requestId,
      resetCompletedAt: { $gte: new Date(Date.now() - 30 * 60000) },
    });
    res.json({ completed: Boolean(completed) });
  } catch {
    res.status(503).json({ message: 'Unable to check recovery status.' });
  }
});

router.post('/reset-password', limit(30), bodyFields({ role: roleRule, token: text(64), password: text(128) }), async (req, res) => {
  const { role, token, password: nextPassword } = req.body;
  const invalid = () => res.status(400).json({ message: 'This link is invalid or expired. Request a new link.' });
  if (!role || !token || !/^[a-f0-9]{64}$/.test(token)) return invalid();
  if (!password(nextPassword) || nextPassword.trim().length < 8) {
    return res.status(400).json({ message: 'Use at least 8 characters and at most 72 UTF-8 bytes.' });
  }
  try {
    const Model = models[role];
    const filter = () => ({ ...(role !== 'admin' && { active: { $ne: false } }), resetDigest: digest(token), resetExpires: { $gt: new Date() } });
    if (!await Model.exists(filter())) return invalid();
    // findOneAndUpdate skips save hooks. Hash here and consume the link in the same operation.
    const hash = await bcrypt.hash(nextPassword, 12);
    const previous = await audit.tracked(session => Model.findOneAndUpdate(filter(), {
      $set: { password: hash, resetCompletedAt: new Date() }, $unset: { resetDigest: 1, resetExpires: 1, ...(role === 'admin' ? { backupReset: 1 } : { temporaryPasswordExpires: 1 }) },
    }, { returnDocument: 'before', session }).select('resetRequestId name rollNumber').lean(),
    account => account && ({ actor: audit.identity(account, role), category: 'Recovery', action: 'Password reset by email' }));
    if (!previous) return invalid();
    res.json({ requestId: previous.resetRequestId, message: 'Password updated. Sign in with your new password.' });
  } catch {
    res.status(503).json({ message: 'Could not update your password. Please try again.' });
  }
});
module.exports = router;
