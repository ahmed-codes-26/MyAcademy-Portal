const Student = require('../models/Student');
const FeeCharge = require('../models/FeeCharge');
const LegacyFee = require('../models/FeePayment');
const AuditLog = require('../models/AuditLog');
const { currentBillingPeriod, automaticallyPaid, privateFeeFields } = require('../utils/feePolicy');
const { reportError } = require('../utils/logger');

const serial = ({ year, month }) => year * 12 + month;
const current = () => serial(currentBillingPeriod());
const enrollment = student => student.enrollmentDate.getUTCFullYear() * 12 + student.enrollmentDate.getUTCMonth();

// The cursor advances in the same transaction as the charges. It also covers
// skipped months so reactivation cannot turn a pause into a new debt.
async function accrue(student, session, through = current()) {
  if (!student || student.active === false || student.billedThrough >= through) return;
  const start = Math.max(enrollment(student), (student.billedThrough ?? -1) + 1);
  if (start > through) return;
  await Student.updateOne({ _id: student._id }, { $set: { billedThrough: through } }, { session, timestamps: false });
  if (!student.fees) return;
  const key = { student: student._id, year: { $gte: Math.floor(start / 12) } };
  const issued = await FeeCharge.find(key).select('year month').session(session).lean();
  const paid = await LegacyFee.find({ ...key, status: 'submitted' }).select('year month').session(session).lean();
  const occupied = new Set([...issued, ...paid].map(serial));
  const rows = [];
  for (let n = start; n <= through; n++) {
    const year = Math.floor(n / 12), month = n % 12;
    if (occupied.has(n) || automaticallyPaid(student, month, year)) continue;
    rows.push({ student: student._id, year, month, amountPaisa: Math.round(student.fees * 100),
      dueDate: new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0, 10),
      createdBy: { role: 'system', name: 'Monthly billing' } });
  }
  if (!rows.length) return;
  const charges = await FeeCharge.insertMany(rows, { session });
  await AuditLog.insertMany(charges.map(charge => ({
    actor: { role: 'system', name: 'Monthly billing' }, category: 'Fees', action: 'Monthly fee issued',
    target: { id: student._id, name: student.name, rollNumber: student.rollNumber, role: 'student' },
    charge: charge._id, day: charge.dueDate.slice(0, 7),
    before: 'Charge PKR ' + (charge.amountPaisa / 100).toFixed(2), after: 'Due ' + charge.dueDate,
  })), { session });
}

// Re-read inside each transaction so a concurrent rate change or another
// server catching up the same student cannot overwrite the original rate.
async function catchUp(students, through = current()) {
  for (const student of students) {
    if (student.billedThrough >= through || student.active === false || enrollment(student) > through) continue;
    await Student.db.transaction(async session => {
      const fresh = await Student.findById(student._id, privateFeeFields).session(session);
      await accrue(fresh, session, through);
    });
  }
}

async function runMonthly() {
  const through = current();
  const students = Student.find({ active: { $ne: false }, $or: [
    { billedThrough: { $lt: through } }, { billedThrough: null },
  ] }).select('enrollmentDate +billedThrough').lean().cursor();
  for await (const student of students) {
    try { await catchUp([student], through); }
    catch (error) { reportError(error, 'monthly_student_billing_error'); }
  }
}

function schedule() {
  let running = false;
  async function tick() {
    if (running) return;
    running = true;
    try { await runMonthly(); }
    catch (error) { reportError(error, 'monthly_billing_error'); }
    finally { running = false; }
  }
  setInterval(tick, 60 * 60 * 1000).unref();
  void tick();
}

module.exports = { accrue, catchUp, current, serial, enrollment, schedule };
