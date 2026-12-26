const { reportError } = require('../utils/logger');
const express = require('express');
const auth = require('../middleware/auth');
const { getSessionStatus, connectSession, disconnectSession } = require('../utils/whatsappManager');

const router = express.Router();

// Apply auth middleware to protect all WhatsApp connectivity routes (only accessible by teachers)
router.use(auth);
router.use((req, res, next) => {
  if (req.userRole !== 'teacher') {
    return res.status(403).json({ message: 'Forbidden. Teacher access required.' });
  }
  next();
});

/**
 * POST /api/teacher/whatsapp/status
 * Retrieves current WhatsApp linkage status, phone, and base64 QR code image.
 * Triggers lazy initialization if the session isn't active in memory.
 */
router.post('/status', (req, res) => {
  try {
    const statusInfo = getSessionStatus(req.userId);
    res.json(statusInfo);
  } catch (error) {
    reportError(error, 'fetch_whatsapp_status_error', req);
    res.status(500).json({ message: 'Server error retrieving WhatsApp status.' });
  }
});

/**
 * POST /api/teacher/whatsapp/connect
 * Starts a new connection after the saved one expired or could not be loaded in time.
 */
router.post('/connect', (req, res) => {
  try {
    res.json(connectSession(req.userId));
  } catch (error) {
    reportError(error, 'connect_whatsapp_error', req);
    res.status(500).json({ message: 'Server error starting WhatsApp.' });
  }
});

/**
 * POST /api/teacher/whatsapp/disconnect
 * Logs out and ends the teacher's active socket, and wipes credentials from MongoDB.
 */
router.post('/disconnect', async (req, res) => {
  try {
    await disconnectSession(req.userId);
    res.json({ message: 'WhatsApp session disconnected and logged out successfully.' });
  } catch (error) {
    reportError(error, 'disconnect_whatsapp_error', req);
    res.status(500).json({ message: 'Server error during WhatsApp disconnection.' });
  }
});

module.exports = router;

// Reload trigger nodemon
