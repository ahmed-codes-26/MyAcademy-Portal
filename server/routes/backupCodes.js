const express = require('express');
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { rateLimit } = require('express-rate-limit');
const Admin = require('../models/Admin');
const auth = require('../middleware/auth');
const requireRole = require('../middleware/roles');
const { loginLimiter } = require('../middleware/security');
const { bodyFields, text, password } = require('../middleware/validation');

const audit = require('../utils/audit');
const router = express.Router();
const adminOnly = [auth, requireRole('admin')];
const generationLimit = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 5, skipSuccessfulRequests: true,
  keyGenerator: req => String(req.userId), standardHeaders: 'draft-7', legacyHeaders: false,
  message: { message: 'Too many attempts. Try again in 15 minutes.' },
});
const digest = code => crypto.createHash('sha256').update(code).digest('hex');

router.get('/backup-codes', ...adminOnly, async (req, res) => {
  try {
    const admin = await Admin.findById(req.userId).select('backupCodeHashes').lean();
    res.json({ remaining: admin?.backupCodeHashes?.length || 0 });
  } catch {
    res.status(503).json({ message: 'Could not load your backup code count.' });
  }
});

router.post('/backup-codes', ...adminOnly, generationLimit,
  bodyFields({ currentPassword: text(1024) }), async (req, res) => {
    try {
      const { currentPassword } = req.body;
      if (!currentPassword || !await req.user.comparePassword(currentPassword)) {
        return res.status(400).json({ message: 'Check your current password and try again.' });
      }
      const codes = Array.from({ length: 10 }, () => crypto.randomBytes(16).toString('hex').toUpperCase());
      const result = await audit.tracked(session => Admin.updateOne({ _id: req.userId, password: req.user.password },
        { $set: { backupCodeHashes: codes.map(digest) }, $unset: { backupReset: 1 } }, { session }),
      outcome => outcome.modifiedCount && audit.event(req, 'Recovery', 'Backup codes generated'));
      if (!result.modifiedCount) return res.status(409).json({ message: 'Sign in again before generating codes.' });
      res.json({ codes: codes.map(code => code.match(/.{8}/g).join('-')) });
    } catch {
      res.status(503).json({ message: 'Could not generate backup codes. Please try again.' });
    }
  });

// Without an email there is no account identifier for a failed attempt.
const codeLimit = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 5, skipSuccessfulRequests: true,
  standardHeaders: 'draft-7', legacyHeaders: false,
  message: { message: 'Too many incorrect codes. Try again in 15 minutes.' },
});

router.post('/verify-backup-code', loginLimiter, codeLimit, bodyFields({ code: text(80) }), async (req, res) => {
  const invalid = () => res.status(400).json({ message: 'Enter a valid, unused backup code.' });
  const normalized = (req.body.code || '').replace(/[\s-]/g, '').toUpperCase();
  if (!/^[A-F0-9]{32}$/.test(normalized)) return invalid();
  try {
    const codeHash = digest(normalized);
    const ticket = crypto.randomBytes(32).toString('hex');
    const result = await Admin.updateOne({ backupCodeHashes: codeHash }, {
      $set: { backupReset: { digest: digest(ticket), codeHash, expires: new Date(Date.now() + 10 * 60000) } },
    });
    if (!result.modifiedCount) return invalid();
    res.json({ ticket });
  } catch {
    res.status(503).json({ message: 'Could not verify the code. Please try again.' });
  }
});

// A ticket can only replace a password. Consume it and the code in one write.
router.post('/reset-with-code', loginLimiter, bodyFields({ ticket: text(64), password: text(128) }),
  async (req, res) => {
    const { ticket, password: next } = req.body;
    const invalid = () => res.status(400).json({ verifyAgain: true, message: 'Verify your backup code again to continue.' });
    if (!ticket || !/^[a-f0-9]{64}$/.test(ticket)) return invalid();
    if (!password(next) || next.trim().length < 8) {
      return res.status(400).json({ message: 'Use at least 8 characters and at most 72 UTF-8 bytes.' });
    }
    try {
      const filter = () => ({ 'backupReset.digest': digest(ticket), 'backupReset.expires': { $gt: new Date() } });
      const admin = await Admin.findOne(filter()).select('password backupReset name');
      if (!admin) return invalid();
      const hash = admin.backupReset.codeHash;
      if (await admin.comparePassword(next)) {
        return res.status(400).json({ message: 'Choose a password different from your current password.' });
      }
      // updateOne bypasses the save hook, so hash explicitly and invalidate pending email links.
      const hashedPassword = await bcrypt.hash(next, 12);
      const result = await audit.tracked(session => Admin.updateOne({
        ...filter(), _id: admin._id, password: admin.password, backupCodeHashes: hash,
      }, {
        $set: { password: hashedPassword },
        $pull: { backupCodeHashes: hash },
        $unset: { backupReset: 1, resetDigest: 1, resetRequestId: 1, resetExpires: 1, resetCompletedAt: 1 },
      }, { session }), outcome => outcome.modifiedCount && ({
        actor: audit.identity(admin, 'admin'), category: 'Recovery', action: 'Password reset by backup code',
      }));
      if (!result.modifiedCount) return invalid();
      res.json({ message: 'Password updated. Sign in with your new password.' });
    } catch {
      res.status(503).json({ message: 'Could not update your password. Please try again.' });
    }
  });

module.exports = router;
