const { reportError } = require('../utils/logger');
const express = require('express');
const LoginAttempt = require('../models/LoginAttempt');
const { loginLimiter, recoveryLimiter, passwordChangeLimiter } = require('../middleware/security');
const bcrypt = require('bcryptjs');
const { bodyFields, text, password: validPassword } = require('../middleware/validation');
const Admin = require('../models/Admin');
const Teacher = require('../models/Teacher');
const Student = require('../models/Student');
const PasswordRequest = require('../models/PasswordRequest');

const RevokedSession = require('../models/RevokedSession');
const audit = require('../utils/audit');
const router = express.Router();
const dummyHash = bcrypt.hashSync(require('node:crypto').randomBytes(32).toString('hex'), 12);
const invalidLogin = { message: 'Invalid registration number / email or password.' };
router.use(require('./recovery'));
router.use(require('./backupCodes'));

// POST /api/auth/login
router.post('/login', loginLimiter,
  bodyFields({ identifier: text(254), email: text(254), password: text(1024), newPassword: text(128),
    role: (value) => ['admin', 'teacher', 'student'].includes(value) }), async (req, res) => {
  try {
    const { email, password, identifier, role: requestedRole } = req.body;
    const loginId = (identifier || email || '').trim();

    if (!loginId || !password) {
      return res.status(400).json({ message: 'Please provide identifier/email and password.' });
    }

    let user = null;
    let role;
    // A selected panel only authenticates its own account type.
    // Clients without a role retain the legacy automatic lookup.
    for (const candidate of requestedRole ? [requestedRole] : ['admin', 'teacher', 'student']) {
      if (candidate === 'student') {
        user = await Student.findOne({ rollNumber: loginId.toUpperCase() }).select('+password').populate('assignedTeacher', 'name email');
      } else {
        const Model = candidate === 'admin' ? Admin : Teacher;
        user = await Model.findOne({ email: loginId.toLowerCase() }).select('+password');
      }
      if (user) { role = candidate; break; }
    }

    const key = LoginAttempt.key(role || requestedRole, loginId);
    const retry = await LoginAttempt.retryAfter(key);
    const matches = !retry && user && user.active !== false && Buffer.byteLength(password) <= 72
      ? await user.comparePassword(password)
      : await bcrypt.compare(password, dummyHash);
    if (retry) return res.set('Retry-After', String(retry)).status(429).json(invalidLogin);
    if (!user || user.active === false || Buffer.byteLength(password) > 72 || !matches) {
      await LoginAttempt.fail(key);
      return res.status(401).json(invalidLogin);
    }
    // Recheck after bcrypt in case another worker recorded the fifth failure.
    await LoginAttempt.deleteOne({ _id: key, $or: [{ 'failures.4': { $exists: false } }, { expiresAt: { $lte: new Date() } }] });
    const concurrentLock = await LoginAttempt.retryAfter(key);
    if (concurrentLock) return res.set('Retry-After', String(concurrentLock)).status(429).json(invalidLogin);

    // A temporary password alone never grants a session or returns profile data.
    if (user.temporaryPasswordExpires) {
      if (user.temporaryPasswordExpires <= new Date()) {
        return res.status(401).json({ message: 'Temporary password expired. Request another reset.' });
      }
      const next = req.body.newPassword;
      if (next === undefined) return res.json({ mustChangePassword: true });
      if (!validPassword(next) || next.trim().length < 8 || await user.comparePassword(next)) {
        return res.status(400).json({ message: 'Choose a different password with at least 8 characters and at most 72 UTF-8 bytes.' });
      }
      const Model = role === 'teacher' ? Teacher : Student;
      const hash = await bcrypt.hash(next, 12);
      user = await audit.tracked(session => Model.findOneAndUpdate({
        _id: user._id, active: { $ne: false }, password: user.password, temporaryPasswordExpires: { $gt: new Date() },
      }, {
        $set: { password: hash },
        $unset: { temporaryPasswordExpires: 1, resetRequestId: 1, resetDigest: 1, resetExpires: 1 },
      }, { returnDocument: 'after', session }).select('+password'), account => account && ({
        actor: audit.identity(account, role), category: 'Recovery', action: 'Temporary password replaced',
      }));
      if (!user) return res.status(401).json({ message: 'Temporary password no longer valid. Sign in again.' });
      if (role === 'student') await user.populate('assignedTeacher', 'name email');
    } else if (req.body.newPassword !== undefined) {
      return res.status(400).json({ message: 'Sign in again with your current password.' });
    }

    res.startSession(user, role);
    res.json({ admin: { ...user.toJSON(), role } });
  } catch (error) {
    reportError(error, 'login_error', req);
    res.status(500).json({ message: 'Server error during authentication.' });
  }
});

router.put('/change-password', require('../middleware/auth'), passwordChangeLimiter,
  bodyFields({ currentPassword: text(1024), newPassword: text(128) }), async (req, res) => {
    try {
      const { currentPassword, newPassword } = req.body;
      const { user, userRole } = req;
      if (userRole === 'admin') return res.status(403).json({ message: 'Use admin account settings.' });
      if (!validPassword(newPassword) || newPassword.trim().length < 8) {
        return res.status(400).json({ message: 'Use at least 8 characters and at most 72 UTF-8 bytes.' });
      }
      if (!currentPassword || !await user.comparePassword(currentPassword)) {
        return res.status(400).json({ message: 'Current password is incorrect.' });
      }
      if (await user.comparePassword(newPassword)) {
        return res.status(400).json({ message: 'Choose a different password.' });
      }

      const hash = await bcrypt.hash(newPassword, 12);
      const Model = userRole === 'teacher' ? Teacher : Student;
      const updated = await audit.tracked(session => Model.findOneAndUpdate({
        _id: user._id, active: { $ne: false }, password: user.password,
      }, {
        $set: { password: hash },
        $unset: { resetRequestId: 1, resetDigest: 1, resetExpires: 1 },
      }, { returnDocument: 'after', session }).select('+password'), account => account && audit.event(req, 'Accounts', 'Password changed'));
      if (!updated) return res.status(401).json({ message: 'Account changed. Sign in again.' });
      res.startSession(updated, userRole);
      res.json({ success: true });
    } catch (error) {
      reportError(error, 'change_password_error', req);
      res.status(500).json({ message: 'Unable to change password.' });
    }
  });

// Renew only an unexpired session whose account and password are still valid.
router.post('/refresh', require('../middleware/auth'), (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.startSession(req.user, req.userRole);
  res.json({ admin: { ...req.user.toJSON(), role: req.userRole } });
});

router.post('/logout', require('../middleware/auth'), async (req, res) => {
  try {
    await RevokedSession.updateOne({ _id: req.sessionId },
      { $set: { expiresAt: new Date(Date.now() + 7 * 86400000) } }, { upsert: true });
    res.endSession();
    res.status(204).end();
  } catch (err) {
    reportError(err, 'logout_error', req);
    res.status(503).json({ message: 'Could not end this session.' });
  }
});

// POST /api/auth/forgot-password
router.post('/forgot-password', recoveryLimiter,
  bodyFields({ role: value => ['teacher', 'student'].includes(value), identifier: text(254), message: text(2000) }), async (req, res) => {
  try {
    const { identifier, message } = req.body;
    if (!identifier || !identifier.trim()) {
      return res.status(400).json({ message: 'Please provide your roll number or email.' });
    }

    // Older clients sent only the login ID. Bind new requests to a stable account ID.
    const role = req.body.role || (identifier.includes('@') ? 'teacher' : 'student');
    const login = role === 'student' ? identifier.trim().toUpperCase() : identifier.trim().toLowerCase();
    const Model = role === 'student' ? Student : Teacher;
    const matches = await Model.find({ active: { $ne: false }, [role === 'student' ? 'rollNumber' : 'email']: login })
      .select('name').limit(2).lean();
    if (matches.length === 1) {
      const account = matches[0];
      try {
        await PasswordRequest.updateOne({ role, accountId: account._id, status: 'pending' }, {
          $set: { accountName: account.name, identifier: login, message: message?.trim() || '' },
        }, { upsert: true });
      } catch (err) {
        if (err.code !== 11000) throw err;
      }
    }
    res.status(201).json({ message: 'If the account matches, the admin can review your request.' });
  } catch (error) {
    reportError(error, 'forgot_password_error', req);
    res.status(500).json({ message: 'Server error.' });
  }
});

module.exports = router;
