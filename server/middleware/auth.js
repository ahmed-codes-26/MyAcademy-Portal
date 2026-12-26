const RevokedSession = require('../models/RevokedSession');
const jwt = require('jsonwebtoken');
const Admin = require('../models/Admin');
const Teacher = require('../models/Teacher');
const Student = require('../models/Student');
const { jwtSecret, jwtIssuer, jwtAudience } = require('../config/security');
const { matchesCredentials, absoluteSeconds, idleSeconds } = require('../utils/tokens');
const { objectId } = require('./validation');
const { userLimiter } = require('./security');

const auth = async (req, res, next) => {
  if (req.securityRateLimited) return next();
  try {
    const token = req.sessionToken;
    if (!token) return res.status(401).json({ message: 'Please sign in.' });
    const decoded = jwt.verify(token, jwtSecret, {
      algorithms: ['HS256'], issuer: jwtIssuer, audience: jwtAudience,
    });
    if (!decoded || !objectId(decoded.id) || !['admin', 'teacher', 'student'].includes(decoded.role)) {
      return res.status(401).json({ message: 'Invalid token.' });
    }

    const now = Math.floor(Date.now() / 1000);
    if (!Number.isSafeInteger(decoded.started) || !Number.isSafeInteger(decoded.iat) ||
        !Number.isSafeInteger(decoded.exp) || decoded.started > decoded.iat || decoded.iat > now ||
        decoded.exp > decoded.started + absoluteSeconds || decoded.exp > decoded.iat + idleSeconds) {
      return res.status(401).json({ message: 'Please sign in again.' });
    }
    req.sessionStarted = decoded.started;
    req.sessionId = decoded.sid;
    if (typeof req.sessionId !== 'string' || await RevokedSession.exists({ _id: req.sessionId })) {
      return res.status(401).json({ message: 'Session expired. Please sign in again.' });
    }

    let user;
    const role = decoded.role;

    if (role === 'admin') {
      user = await Admin.findById(decoded.id).select('+password');
    } else if (role === 'teacher') {
      user = await Teacher.findById(decoded.id).select('+password');
    } else if (role === 'student') {
      user = await Student.findById(decoded.id).select('+password').populate('assignedTeacher', 'name email active');
    }

    if (!user) {
      return res.status(401).json({ message: `Access denied. ${role} not found.` });
    }

    if (user.active === false || user.temporaryPasswordExpires || !matchesCredentials(user, decoded.credentialVersion)) {
      return res.status(401).json({ message: 'Session expired. Please sign in again.' });
    }

    req.user = user;
    req.userId = user._id;
    req.userRole = role;

    // Backward compatibility for existing admin routes
    if (role === 'admin') {
      req.admin = user;
      req.adminId = user._id;
    }

    req.securityRateLimited = true;
    return userLimiter(req, res, next);
  } catch (error) {
    if (['JsonWebTokenError', 'NotBeforeError'].includes(error.name)) {
      return res.status(401).json({ message: 'Invalid token.' });
    }
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({ message: 'Token expired.' });
    }
    return res.status(500).json({ message: 'Server error.' });
  }
};

module.exports = auth;
