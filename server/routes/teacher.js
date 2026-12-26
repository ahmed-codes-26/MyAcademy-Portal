const { reportError } = require('../utils/logger');
const express = require('express');
const auth = require('../middleware/auth');
const Student = require('../models/Student');
const Attendance = require('../models/Attendance');
const alerts = require('../services/absenceAlerts');
const AbsenceAlert = require('../models/AbsenceAlert');
const fees = require('../services/fees');
const feeRoutes = require('./fees');
const { privateFeeFields, automaticallyPaid, currentBillingPeriod } = require('../utils/feePolicy');
const { attendancePercentage, attendancePeriod, summarizeAttendance, studentAttendanceSummaries } = require('../utils/attendanceStats');
const { objectId, dateOnly, teacherQuery } = require('../middleware/validation');

const AuditLog = require('../models/AuditLog');
const audit = require('../utils/audit');
const router = express.Router();

// Require auth and verify user role is 'teacher'
router.use(auth);
router.use((req, res, next) => {
  if (req.userRole !== 'teacher') {
    return res.status(403).json({ message: 'Forbidden. Teacher access required.' });
  }
  next();
});
router.use(teacherQuery);
router.use('/attendance/alerts', require('./absenceAlerts'));

/**
 * GET /api/teacher/dashboard
 * Return summary metrics, Recharts trends, and assigned student overview.
 * Respects Enrollment Date Filtering (current month end-date limit).
 */
router.get('/dashboard', async (req, res) => {
  try {
    const teacherId = req.userId;

    const { month: currentMonth, year: currentYear } = currentBillingPeriod();
    const startOfMonth = new Date(Date.UTC(currentYear, currentMonth, 1));
    const endOfMonth = new Date(Date.UTC(currentYear, currentMonth + 1, 1) - 1);
    const students = await Student.find({ assignedTeacher: teacherId, active: { $ne: false }, enrollmentDate: { $lte: endOfMonth } })
      .select('name rollNumber fees +feeExempt +feeExemptFrom').sort({ name: 1 }).lean();
    const totalStudents = students.length;
    const counts = {
      absent: { $sum: { $cond: [{ $eq: ['$status', 'absent'] }, 1, 0] } },
      present: { $sum: { $cond: [{ $eq: ['$status', 'present'] }, 1, 0] } },
    };
    const monthFilter = { teacher: teacherId, date: { $gte: startOfMonth, $lte: endOfMonth } };
    const [monthlyFeePayments, overallStats, monthlyStats, dailyTrends] = await Promise.all([
      req.user.canRecordFees ? fees.monthly(students, currentMonth, currentYear) : null,
      Attendance.aggregate([{ $match: { teacher: teacherId } }, { $group: { _id: '$student', ...counts } }]),
      Attendance.aggregate([{ $match: monthFilter }, { $group: { _id: null, ...counts } }]),
      Attendance.aggregate([{ $match: monthFilter },
        { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$date' } }, ...counts } }, { $sort: { _id: 1 } }]),
    ]);
    let received = 0, remaining = 0;
    for (const student of monthlyFeePayments ? students : []) {
      const row = monthlyFeePayments.get(String(student._id));
      if (automaticallyPaid(student, currentMonth, currentYear)) continue;
      received += row.paidPaisa;
      remaining += row.balancePaisa;
    }
    const statsMap = new Map(overallStats.map((stat) => [String(stat._id), attendancePercentage(stat.present, stat.absent)]));
    const studentOverview = students.map((student) => ({ _id: student._id, name: student.name,
      rollNumber: student.rollNumber, attendancePercentage: statsMap.get(String(student._id)) ?? 0 }));
    const monthlyPresentPct = attendancePercentage(monthlyStats[0]?.present || 0, monthlyStats[0]?.absent || 0);
    const attendanceTrends = dailyTrends.map((trend) => ({ date: trend._id,
      percentage: attendancePercentage(trend.present, trend.absent) }));

    res.json({
      metrics: {
        ...(monthlyFeePayments && { feeReceived: received / 100, feeRemaining: remaining / 100 }),
        totalStudents,
      },
      monthlyPresentPct,
      attendanceTrends,
      students: studentOverview,
    });
  } catch (error) {
    reportError(error, 'teacher_dashboard_error', req);
    res.status(500).json({ message: 'Server error loading dashboard metrics.' });
  }
});

/**
 * GET /api/teacher/attendance
 * Return students with their attendance status for a selected date.
 * Respects Enrollment Date Filtering (roster limited to student's enrollmentDate).
 */
router.get('/attendance', async (req, res) => {
  try {
    const { date } = req.query;
    if (!date) {
      return res.status(400).json({ message: 'Date parameter is required (YYYY-MM-DD).' });
    }

    const teacherId = req.userId;
    const targetDate = new Date(date + 'T00:00:00.000Z');

    // Get all eligible assigned students (respect enrollment date)
    const students = await Student.find({
      assignedTeacher: teacherId, active: { $ne: false },
      enrollmentDate: { $lte: targetDate }
    }).sort({ name: 1 });

    // Get attendance records for this date
    const attendanceRecords = await Attendance.find({
      teacher: teacherId,
      date: targetDate,
    });

    const isSubmitted = attendanceRecords.length > 0;

    // Create lookup map
    const statusMap = {};
    attendanceRecords.forEach((rec) => {
      statusMap[rec.student.toString()] = rec.status;
    });

    // Format list
    const studentList = students.map((s) => ({
      _id: s._id,
      name: s.name,
      rollNumber: s.rollNumber,
      studentClass: s.studentClass,
      status: statusMap[s._id.toString()] ?? null,
    }));

    res.json({
      date,
      isSubmitted,
      students: studentList,
    });
  } catch (error) {
    reportError(error, 'fetch_attendance_error', req);
    res.status(500).json({ message: 'Server error fetching attendance.' });
  }
});

/**
 * DELETE /api/teacher/attendance
 * Delete/reset all attendance records for a specific date
 */
router.delete('/attendance', async (req, res) => {
  try {
    const { date } = req.query;
    if (!date) {
      return res.status(400).json({ message: 'Date parameter is required (YYYY-MM-DD).' });
    }

    const teacherId = req.userId;
    const targetDate = new Date(date + 'T00:00:00.000Z');

    const result = await Attendance.db.transaction(async session => {
      const removed = await Attendance.deleteMany({ teacher: teacherId, date: targetDate }, { session });
      if (removed.deletedCount) {
        await AbsenceAlert.deleteMany({ teacher: teacherId, date: targetDate }, { session });
        await AuditLog.deleteMany({ category: 'Attendance', 'actor.id': teacherId, day: date,
          action: 'Attendance corrected' }, { session });
        await audit.record(audit.event(req, 'Attendance', 'Day deleted',
          { day: date, count: removed.deletedCount }), session);
      }
      return removed;
    });

    console.log(`Deleted ${result.deletedCount} attendance records for teacher ${teacherId} on ${date}`);

    res.json({
      message: `Attendance records for ${date} reset successfully.`,
      deletedCount: result.deletedCount,
    });
  } catch (error) {
    reportError(error, 'delete_attendance_error', req);
    res.status(500).json({ message: 'Server error resetting attendance.' });
  }
});

/**
 * POST /api/teacher/attendance
 * Submit/update attendance records for a specific date
 */
router.post('/attendance', async (req, res) => {
  try {
    const { date, records, sendAlerts = false } = req.body;
    if (Object.keys(req.body).some(key => !['date', 'records', 'sendAlerts'].includes(key)) || typeof sendAlerts !== 'boolean') return res.status(400).json({ message: 'Invalid message setting.' });
    if (!dateOnly(date) || !Array.isArray(records) || records.length < 1 || records.length > 2000 ||
        records.some((record) => !record || typeof record !== 'object' || Object.keys(record).length !== 2 || !objectId(record.studentId) ||
          !['present', 'absent', 'leave'].includes(record.status)) ||
        new Set(records.map((record) => record.studentId.toLowerCase())).size !== records.length) {
      return res.status(400).json({ message: 'Date and records array are required.' });
    }

    const teacherId = req.userId;
    const targetDate = new Date(date + 'T00:00:00.000Z');

    // Reject the entire submission before any write or notification if any ID is out of scope.
    const roster = await Student.find({ _id: { $in: records.map((record) => record.studentId) },
      assignedTeacher: teacherId, active: { $ne: false }, enrollmentDate: { $lte: targetDate } }).select('_id name rollNumber').lean();
    if (roster.length !== records.length) {
      return res.status(403).json({ message: 'Attendance contains students outside your eligible roster.' });
    }
    const foreignRecord = await Attendance.exists({ student: { $in: roster.map((student) => student._id) },
      date: targetDate, teacher: { $ne: teacherId } });
    if (foreignRecord) {
      return res.status(409).json({ message: 'Attendance for this date belongs to another teacher.' });
    }

    // Create bulk operations to upsert daily records
    const bulkOps = records.map((rec) => ({
      updateOne: {
        filter: { student: rec.studentId, date: targetDate, teacher: teacherId },
        update: {
          status: rec.status,
          teacher: teacherId,
        },
        upsert: true,
      },
    }));

    const jobs = await Attendance.db.transaction(async session => {
      const previous = await Attendance.find({ teacher: teacherId, date: targetDate })
        .select('student status').session(session).lean();
      const statuses = new Map(previous.map(row => [String(row.student), row.status]));
      const students = new Map(roster.map(row => [String(row._id), row]));
      const corrections = [];
      for (const { studentId, status } of records) {
        const key = studentId.toLowerCase();
        const before = statuses.get(key);
        if (before && before !== status) {
          corrections.push(audit.event(req, 'Attendance', 'Attendance corrected', {
            day: date, target: audit.identity(students.get(key), 'student'), before, after: status,
          }));
        }
      }
      await Attendance.bulkWrite(bulkOps, { session });
      if (corrections.length) await AuditLog.insertMany(corrections, { session });
      if (!sendAlerts) return [];
      const newlyAbsent = records.filter(rec => rec.status === 'absent' &&
        statuses.get(rec.studentId.toLowerCase()) !== 'absent').map(rec => rec.studentId);
      return alerts.queueNewAbsences(teacherId, targetDate, newlyAbsent, session);
    });

    // Only contact WhatsApp after attendance and attempts have committed.
    void alerts.dispatchBatch(jobs);
    res.status(200).json({ message: 'Attendance saved successfully.', queued: jobs.length });
  } catch (error) {
    reportError(error, 'save_attendance_error', req);
    res.status(500).json({ message: 'Server error saving attendance.' });
  }
});

/**
 * GET /api/teacher/attendance-dates
 * Return array of distinct dates (YYYY-MM-DD) with submitted attendance
 */
router.get('/attendance-dates', async (req, res) => {
  try {
    const teacherId = req.userId;

    const dates = await Attendance.distinct('date', { teacher: teacherId });

    // Format as YYYY-MM-DD
    const formattedDates = dates.map((d) => {
      return d.toISOString().split('T')[0];
    });

    res.json(formattedDates);
  } catch (error) {
    reportError(error, 'fetch_attendance_dates_error', req);
    res.status(500).json({ message: 'Server error loading calendar indicator dots.' });
  }
});

// Older clients use the same ledger, including permission and balance checks.
router.get('/fee', feeRoutes.list);
router.post('/fee/pay', ...feeRoutes.settle);

/**
 * GET /api/teacher/stats/students
 * Return list of all assigned students for selection dropdown
 */
router.get('/stats/students', async (req, res) => {
  try {
    const teacherId = req.userId;
    const students = await Student.find({ assignedTeacher: teacherId, active: { $ne: false } })
      .select('name rollNumber studentClass').sort({ name: 1, _id: 1 }).setOptions(req.pageOptions).lean();
    res.json(students);
  } catch (error) {
    reportError(error, 'fetch_stats_students_error', req);
    res.status(500).json({ message: 'Server error loading student list.' });
  }
});

/**
 * GET /api/teacher/stats/overview
 * Calculate presents, absents, percentage, and fee status for a specific student.
 * Respects Enrollment Date Filtering.
 */
router.get('/stats/overview', async (req, res) => {
  try {
    const { studentId, month, year } = req.query;
    if (!studentId) {
      return res.status(400).json({ message: 'Student ID is required.' });
    }

    const teacherId = req.userId;

    // Verify student is assigned to this teacher
    const student = await Student.findOne({ _id: studentId, assignedTeacher: teacherId, active: { $ne: false } }, privateFeeFields);
    if (!student) {
      return res.status(404).json({ message: 'Student not found or not assigned to you.' });
    }

    let period;
    try {
      period = attendancePeriod(month, year);
    } catch (error) {
      return res.status(400).json({ message: error.message });
    }

    if (period && student.enrollmentDate >= period.end) {
      return res.json({
        studentName: student.name,
        rollNumber: student.rollNumber,
        notEnrolledYet: true,
        ...summarizeAttendance([], student.enrollmentDate),
        ...(req.user.canRecordFees && { feeStatus: 'pending' })
      });
    }

    const summaries = await studentAttendanceSummaries([student], period);

    // Fetch Fee Status for the specified month/year or the current month as default
    let { month: feeMonth, year: feeYear } = currentBillingPeriod();
    if (month !== undefined && year !== undefined) {
      feeMonth = parseInt(month);
      feeYear = parseInt(year);
    }

    const fee = req.user.canRecordFees && (await fees.monthly([student], feeMonth, feeYear)).get(String(student._id));

    res.json({
      studentName: student.name,
      rollNumber: student.rollNumber,
      notEnrolledYet: false,
      ...summaries.get(student._id.toString()),
      ...(fee && { feeStatus: fee.status, feeState: fee.state })
    });
  } catch (error) {
    reportError(error, 'fetch_stats_overview_error', req);
    res.status(500).json({ message: 'Server error calculating student stats.' });
  }
});

/**
 * GET /api/teacher/stats/class
 * Fetch attendance stats and fee status for all eligible students of this class.
 * Respects Enrollment Date Filtering.
 */
router.get('/stats/class', async (req, res) => {
  try {
    const { month, year } = req.query;
    if (month === undefined || !year) {
      return res.status(400).json({ message: 'Month and year are required.' });
    }

    const teacherId = req.userId;
    const targetMonth = parseInt(month);
    const targetYear = parseInt(year);

    let period;
    try {
      period = attendancePeriod(month, year);
    } catch (error) {
      return res.status(400).json({ message: error.message });
    }

    const { studentClass } = req.query;
    if (studentClass !== undefined && (typeof studentClass !== 'string' || !/^(?:0?[6-9]|1[0-2])$/.test(studentClass))) {
      return res.status(400).json({ message: 'Choose a class from 6 to 12.' });
    }
    // Both padded and unpadded class numbers exist in student records.
    const students = await Student.find({
      assignedTeacher: teacherId, active: { $ne: false },
      ...(studentClass ? { studentClass: { $in: [String(Number(studentClass)), studentClass.padStart(2, '0')] } } : {}),
      enrollmentDate: { $lt: period.end }
    }, privateFeeFields).sort({ name: 1 });

    // Use the same student history and enrollment rules as the individual profile.
    const summaries = await studentAttendanceSummaries(students, period);

    const feeMap = req.user.canRecordFees && await fees.monthly(students, targetMonth, targetYear);

    // Merge student info
    const classOverview = students.map((s) => ({
      _id: s._id,
      name: s.name,
      rollNumber: s.rollNumber,
      studentClass: s.studentClass,
      ...summaries.get(s._id.toString()),
      ...(feeMap && { feeStatus: feeMap.get(String(s._id)).status, feeState: feeMap.get(String(s._id)).state })
    }));

    res.json(classOverview);
  } catch (error) {
    reportError(error, 'fetch_class_stats_error', req);
    res.status(500).json({ message: 'Server error generating class stats overview.' });
  }
});

module.exports = router;
