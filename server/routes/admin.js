const { reportError } = require('../utils/logger');
const express = require('express');
const { body, validationResult } = require('express-validator');
const requireRole = require('../middleware/roles');
const { profileUpload } = require('../middleware/uploads');
const { bodyFields, profileFields, validateId, password: validPassword } = require('../middleware/validation');
const { uploadStreamToCloudinary } = require('../config/cloudinary');
const auth = require('../middleware/auth');
const Admin = require('../models/Admin');
const mongoose = require('mongoose');
const mail = require('../services/resetEmail');
const Teacher = require('../models/Teacher');
const Student = require('../models/Student');
const PasswordRequest = require('../models/PasswordRequest');

const audit = require('../utils/audit');
const router = express.Router();

router.param('id', validateId);
router.get('/activity', auth, requireRole('admin'), audit.list);

function requestEvent(req, action, item) {
  return item && audit.event(req, 'Recovery', action, {
    target: { id: item.accountId, name: item.accountName, role: item.role },
  });
}

// GET /api/admin/profile
router.get('/profile', auth, async (req, res) => {
  try {
    const user = req.user;
    if (!user) {
      return res.status(404).json({ message: 'Profile not found.' });
    }
    res.json({ ...user.toJSON(), role: req.userRole });
  } catch (error) {
    reportError(error, 'get_profile_error', req);
    res.status(500).json({ message: 'Server error.' });
  }
});

// PUT /api/admin/profile
router.put(
  '/profile',
  auth,
  requireRole('admin'),
  bodyFields(profileFields),
  [
    body('name').optional().trim().notEmpty().withMessage('Name cannot be empty'),
    body('email').optional().isEmail().withMessage('Invalid email'),
    body('phone').optional().trim(),
    body('password').optional().isLength({ min: 8 }).withMessage('Password must be at least 8 characters'),
  ],
  async (req, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ message: errors.array()[0].msg });
      }

      const admin = await Admin.findById(req.adminId);
      if (!admin) {
        return res.status(404).json({ message: 'Admin not found.' });
      }

      const { name, email, phone, password } = req.body;

      if (name) admin.name = name;
      if (email) admin.email = email;
      if (phone !== undefined) admin.phone = phone;
      if (password) admin.password = password;

      await audit.saveAccount(req, admin);

      if (password) res.startSession(admin, 'admin');
      res.json({ message: 'Profile updated successfully.', admin: { ...admin.toJSON(), role: 'admin' } });
    } catch (error) {
      reportError(error, 'update_profile_error', req);
      if (error.code === 11000) {
        return res.status(400).json({ message: 'Email already in use.' });
      }
      res.status(500).json({ message: 'Server error.' });
    }
  }
);

// POST /api/admin/profile/picture
router.post('/profile/picture', auth, requireRole('admin'), ...profileUpload, bodyFields({}), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ message: 'No image file provided.' });
    }

    // Upload to Cloudinary from memory buffer
    const result = await uploadStreamToCloudinary(req.file.buffer, {
      folder: 'myacademy/profiles',
      transformation: [{ width: 400, height: 400, crop: 'fill', gravity: 'face' }],
    });

    const admin = await Admin.findById(req.adminId);
    admin.profilePicture = result.secure_url;
    await audit.saveAccount(req, admin);

    res.json({
      message: 'Profile picture updated successfully.',
      profilePicture: result.secure_url,
    });
  } catch (error) {
    reportError(error, 'upload_profile_picture_error', req);
    res.status(500).json({ message: 'Failed to upload image.' });
  }
});

// GET /api/admin/password-requests
router.get('/password-requests', auth, requireRole('admin'), async (req, res) => {
  try {
    const requests = await PasswordRequest.find()
      .sort({ createdAt: -1, _id: -1 }).setOptions(req.pageOptions);
    const students = await Student.find({ _id: { $in: requests
      .filter(item => item.status === 'pending' && item.role === 'student' && item.accountId)
      .map(item => item.accountId) } }).select('email').lean();
    const addresses = new Map(students.map(student => [String(student._id), student.email]));
    res.json(requests.map(item => ({ ...item.toObject(),
      studentEmail: item.role === 'student' && item.status === 'pending' ? addresses.get(String(item.accountId)) : undefined,
    })));
  } catch (error) {
    reportError(error, 'get_password_requests_error', req);
    res.status(500).json({ message: 'Server error.' });
  }
});

router.put('/password-requests/:id/resolve', auth, requireRole('admin'),
  bodyFields({ temporaryPassword: validPassword, verified: value => value === true,
    expectedStudentEmail: value => typeof value === 'string' && value.length > 0 && value.length <= 254 }), async (req, res) => {
    const { temporaryPassword, verified, expectedStudentEmail } = req.body;
    if (!verified || !temporaryPassword || temporaryPassword.trim().length < 8) {
      return res.status(400).json({ message: 'Verify the account holder and enter at least 8 characters.' });
    }
    try {
      const outcome = await mongoose.connection.transaction(async session => {
        const record = await PasswordRequest.findOne({ _id: req.params.id, status: 'pending' }).session(session);
        if (!record) return 'This request is no longer pending.';
        if (!record.accountId || !record.role) return 'This older request needs to be submitted again.';
        const student = record.role === 'student';
        const Model = student ? Student : Teacher;
        const account = await Model.findOne({ _id: record.accountId, active: { $ne: false },
          [student ? 'rollNumber' : 'email']: record.identifier }).select('+password').session(session);
        if (!account) return 'The account changed. Ask the user to submit a new request.';
        if (expectedStudentEmail) {
          if (!student || !account.email || account.email !== expectedStudentEmail) {
            return 'Student email is missing or has changed. Refresh the request before proceeding.';
          }
          try { mail.settings(); } catch {
            return 'Email is unavailable. Enable email or choose private handoff.';
          }
          record.emailStatus = 'pending';
        }
        if (await account.comparePassword(temporaryPassword)) return 'Choose a different temporary password.';
        account.password = temporaryPassword;
        account.temporaryPasswordExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);
        await account.save({ session });
        record.status = 'resolved';
        record.handledBy = req.userId;
        record.handledAt = new Date();
        await record.save({ session });
        await audit.record(audit.event(req, 'Recovery', 'Temporary password issued',
          { target: audit.identity(account, record.role) }), session);
        return { recipient: expectedStudentEmail ? account.email : null };
      });
      if (typeof outcome === 'string') return res.status(409).json({ message: outcome });
      // Send only after commit. The transaction may retry, and Resend is external.
      if (outcome.recipient) {
        let emailStatus = 'accepted';
        try {
          await mail.sendTemporaryPassword({ to: outcome.recipient, temporaryPassword });
        } catch (error) {
          reportError(error, 'temporary_password_email_unconfirmed', req);
          emailStatus = 'unconfirmed';
        }
        await PasswordRequest.updateOne({ _id: req.params.id }, { $set: { emailStatus } })
          .catch(error => reportError(error, 'temporary_password_email_status_error', req));
        return res.json({ emailStatus, message: emailStatus === 'accepted'
          ? 'Temporary password set. Resend accepted the student email.'
          : 'Password set, but email delivery is unconfirmed. Share it privately with the verified student.' });
      }
      res.json({ message: 'Temporary password set. It expires in 24 hours.' });
    } catch (error) {
      reportError(error, 'resolve_password_request_error', req);
      res.status(503).json({ message: 'Could not complete the reset. Refresh the requests and try again.' });
    }
  });

router.put('/password-requests/:id/reject', auth, requireRole('admin'), async (req, res) => {
  try {
    const result = await audit.tracked(session => PasswordRequest.findOneAndUpdate({ _id: req.params.id, status: 'pending' },
      { $set: { status: 'rejected', handledAt: new Date(), handledBy: req.userId } }, { session }),
      item => requestEvent(req, 'Request rejected', item));
    if (!result) return res.status(409).json({ message: 'This request is no longer pending.' });
    res.json({ message: 'Request rejected.' });
  } catch (error) {
    reportError(error, 'reject_password_request_error', req);
    res.status(500).json({ message: 'Could not reject the request.' });
  }
});

// DELETE /api/admin/password-requests/:id
router.delete('/password-requests/:id', auth, requireRole('admin'), async (req, res) => {
  try {
    const request = await audit.tracked(session => PasswordRequest.findByIdAndDelete(req.params.id, { session }),
      item => requestEvent(req, 'Request deleted', item));
    if (!request) {
      return res.status(404).json({ message: 'Password request not found.' });
    }
    res.json({ message: 'Password request deleted.' });
  } catch (error) {
    reportError(error, 'delete_password_request_error', req);
    res.status(500).json({ message: 'Server error.' });
  }
});

module.exports = router;
