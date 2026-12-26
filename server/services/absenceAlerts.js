const crypto = require('node:crypto');
const Attendance = require('../models/Attendance');
const Student = require('../models/Student');
const Alert = require('../models/AbsenceAlert');
const { reportError } = require('../utils/logger');

function guardianAddress(student) {
  if (!student?.guardianConsent || !student.guardianName?.trim()) return null;
  const phone = student.guardianPhone || '';
  if (!/^(?:03\d{9}|\+?[1-9]\d{7,14})$/.test(phone)) return null;
  return phone.replace(/^0/, '92').replace(/^\+/, '') + '@s.whatsapp.net';
}

function roster(teacher, date, ids) {
  return Student.find({ _id: { $in: ids }, assignedTeacher: teacher, active: { $ne: false },
    enrollmentDate: { $lte: date } }).select('name rollNumber guardianConsent guardianName guardianPhone').lean();
}

function createAlert(row) {
  return new Alert({ teacher: row.teacher, attendance: row._id, date: row.date,
    providerId: crypto.randomBytes(16).toString('hex').toUpperCase() });
}

// Reserve new absences in the attendance transaction. A later edit cannot silently
// send a previously skipped alert or turn a failure into an automatic retry.
async function queueNewAbsences(teacher, date, studentIds, session) {
  if (!studentIds.length) return [];
  const students = await roster(teacher, date, studentIds).session(session);
  const eligible = students.filter(guardianAddress).map(student => student._id);
  const rows = await Attendance.find({ teacher, date, status: 'absent', lastAlert: null,
    student: { $in: eligible } }).session(session).lean();
  if (!rows.length) return [];
  const jobs = rows.map(row => ({ alert: createAlert(row), studentId: row.student }));
  await Alert.insertMany(jobs.map(job => job.alert), { session });
  await Attendance.bulkWrite(jobs.map(({ alert }) => ({ updateOne: {
    filter: { _id: alert.attendance }, update: { $set: { lastAlert: alert._id } }, timestamps: false,
  } })), { session });
  return jobs;
}

// Exclude the running batch from crash recovery while waiting for the socket.
const pending = new Set();
async function dispatchBatch(jobs) {
  for (const job of jobs) pending.add(job.alert.id);
  for (const job of jobs) {
    try {
      await dispatch(job);
    } catch (error) {
      reportError(error, 'automatic_alert_error');
    } finally {
      pending.delete(job.alert.id);
    }
  }
}

// A read may display a stale reservation as unknown without changing the database.
function interrupted(attempt) {
  return attempt?.status === 'queued' && !pending.has(String(attempt._id)) &&
    attempt.createdAt.getTime() < Date.now() - 60000;
}

// Reserve the initial send or exactly one successor to the attempt the teacher confirmed.
// No network calls inside the transaction, which MongoDB can retry.
async function reserve(teacher, attendanceId, resendOf) {
  return Attendance.db.transaction(async session => {
    const row = await Attendance.findOne({ _id: attendanceId, teacher, status: 'absent' }).session(session);
    if (!row) return { error: 404, message: 'Saved absence not found.' };
    const [student] = await roster(teacher, row.date, [row.student]).session(session);
    if (!guardianAddress(student)) return { error: 403, message: 'Guardian is not eligible for alerts.' };
    if (String(row.lastAlert || '') !== (resendOf || '')) {
      return { error: 409, message: 'Message history changed. Refresh before resending.' };
    }
    if (resendOf) {
      const previous = await Alert.findOne({ _id: resendOf, teacher, attendance: row._id }).session(session);
      if (interrupted(previous)) {
        previous.status = 'unknown';
        previous.reason = 'No confirmation. Check WhatsApp before resending.';
        await previous.save({ session });
      }
      const retryable = ['failed', 'unknown'].includes(previous?.status);
      const sent = await Alert.exists({ attendance: row._id, status: { $in: ['sent', 'delivered'] } }).session(session);
      if (!retryable || sent) return { error: 409, message: 'Only failed or unconfirmed messages can be resent.' };
    }
    const alert = createAlert(row);
    row.lastAlert = alert._id;
    await row.save({ session, timestamps: false });
    await alert.save({ session });
    return { alert, studentId: row.student };
  });
}

async function dispatch({ alert, studentId }) {
  const { teacher, date, attendance, providerId } = alert;
  const finish = (status, reason) => Alert.updateOne({ _id: alert._id, status: 'queued' },
    { $set: { status, reason } });
  const [student] = await roster(teacher, date, [studentId]);
  const jid = guardianAddress(student);
  if (!jid || !await Attendance.exists({ _id: attendance, teacher, lastAlert: alert._id, status: 'absent' })) {
    return finish('failed', 'Attendance or guardian eligibility changed.');
  }
  if (await Alert.exists({ attendance, status: { $in: ['sent', 'delivered'] } })) {
    return finish('failed', 'An earlier attempt was already sent.');
  }
  const socket = require('../utils/whatsappManager').getWhatsAppSocket(teacher);
  if (!socket) return finish('failed', 'WhatsApp disconnected. Connect and resend.');
  const day = date.toISOString().slice(0, 10);
  const text = 'Notice from MyAcademy: ' + student.name + ' was marked absent on ' + day +
    '. Please contact the administration if you have any questions.';
  let timeout;
  try {
    const sent = await Promise.race([
      socket.sendMessage(jid, { text }, { messageId: providerId }),
      new Promise(resolve => { timeout = setTimeout(resolve, 20000); }),
    ]);
    if (sent?.key?.id !== providerId) return finish('unknown', 'No confirmation from WhatsApp.');
    return finish('sent');
  } catch (error) {
    reportError(error, 'whatsapp_alert_failed');
    return finish('failed', 'WhatsApp could not send this message.');
  } finally {
    clearTimeout(timeout);
  }
}

// Direct-chat receipts may arrive before sendMessage resolves or after a timeout.
// Never let an older acknowledgement downgrade a delivery.
async function applyReceipts(teacher, updates) {
  const { Status } = require('@whiskeysockets/baileys').proto.WebMessageInfo;
  for (const { key, update } of updates) {
    if (!key?.fromMe || typeof key.id !== 'string' || !/^[A-F0-9]{32}$/.test(key.id)) continue;
    const code = update?.status;
    let status;
    if ([Status.DELIVERY_ACK, Status.READ, Status.PLAYED].includes(code)) status = 'delivered';
    else if (code === Status.SERVER_ACK) status = 'sent';
    else if (code === Status.ERROR) status = 'failed';
    else continue;
    const allowed = status === 'sent' ? ['queued', 'unknown'] : ['queued', 'sent', 'unknown', 'failed'];
    await Alert.updateOne({ teacher, providerId: key.id, status: { $in: allowed } },
      status === 'failed' ? { $set: { status, reason: 'WhatsApp reported a sending error.' } }
        : { $set: { status }, $unset: { reason: 1 } });
  }
}

module.exports = { guardianAddress, roster, reserve, dispatch, applyReceipts, queueNewAbsences, dispatchBatch, interrupted };
