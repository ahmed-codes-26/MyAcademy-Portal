const router = require('express').Router();
const Attendance = require('../models/Attendance');
const Alert = require('../models/AbsenceAlert');
const alerts = require('../services/absenceAlerts');
const { reportError } = require('../utils/logger');
const { dateOnly, objectId, bodyFields } = require('../middleware/validation');

router.get('/', async (req, res) => {
  if (!dateOnly(req.query.date)) return res.status(400).json({ message: 'Choose an attendance date.' });
  try {
    const teacher = req.userId;
    const date = new Date(req.query.date);
    const rows = await Attendance.find({ teacher, date, $or: [{ status: 'absent' }, { lastAlert: { $ne: null } }] })
      .select('student status').lean();
    const [students, attempts] = await Promise.all([
      alerts.roster(teacher, date, rows.map(row => row.student)),
      Alert.find({ teacher, date }).select('attendance status createdAt reason').sort({ createdAt: -1, _id: -1 }).lean(),
    ]);
    const byStudent = new Map(students.map(student => [String(student._id), student]));
    const history = new Map();
    for (const attempt of attempts) {
      if (alerts.interrupted(attempt)) {
        attempt.status = 'unknown';
        attempt.reason = 'No confirmation. Check WhatsApp before resending.';
      }
      const id = String(attempt.attendance);
      if (!history.has(id)) history.set(id, []);
      history.get(id).push(attempt);
    }
    const recipients = [];
    for (const row of rows) {
      const student = byStudent.get(String(row.student));
      if (!student) continue;
      recipients.push({ attendanceId: row._id, name: student.name, rollNumber: student.rollNumber,
        absent: row.status === 'absent', eligible: row.status === 'absent' && !!alerts.guardianAddress(student),
        attempts: history.get(String(row._id)) || [] });
    }
    res.json(recipients.sort((a, b) => a.name.localeCompare(b.name)));
  } catch (error) {
    reportError(error, 'list_absence_alerts_error', req);
    res.status(500).json({ message: 'Unable to load guardian messages.' });
  }
});

router.post('/', bodyFields({ attendanceId: objectId, resendOf: objectId }), async (req, res) => {
  const { attendanceId, resendOf } = req.body;
  if (!attendanceId) return res.status(400).json({ message: 'Choose a saved absence.' });
  try {
    const attempt = await alerts.reserve(req.userId, attendanceId, resendOf);
    if (attempt.error) return res.status(attempt.error).json({ message: attempt.message });
    await alerts.dispatch(attempt);
    const result = await Alert.findById(attempt.alert._id).select('status reason createdAt');
    if (!result) return res.status(409).json({ message: 'Attendance day was reset.' });
    res.status(201).json(result);
  } catch (error) {
    reportError(error, 'send_absence_alert_error', req);
    res.status(500).json({ message: 'Could not confirm the result. Check message history.' });
  }
});

module.exports = router;
