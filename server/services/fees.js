const FeeCharge = require('../models/FeeCharge');
const billing = require('./monthlyBilling');
const Payment = require('../models/Payment');
const AuditLog = require('../models/AuditLog');
const LegacyFee = require('../models/FeePayment');
const Student = require('../models/Student');
const { automaticallyPaid, privateFeeFields } = require('../utils/feePolicy');
const audit = require('../utils/audit');
const { dateOnly, integer, objectId } = require('../middleware/validation');

const clock = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Karachi' });
const today = () => clock.format(new Date());
const periodEnd = (year, month) => new Date(Date.UTC(year, month + 1, 1));
const monthKey = (year, month) => year + '-' + String(month + 1).padStart(2, '0');

function fail(status, message) {
  throw Object.assign(new Error(message), { feeStatus: status });
}

function paisa(value) {
  if (!['number', 'string'].includes(typeof value) || !/^\d{1,10}(?:\.\d{1,2})?$/.test(String(value))) {
    fail(400, 'Enter a positive PKR amount with up to two decimal places.');
  }
  const [whole, fraction = ''] = String(value).split('.');
  const amount = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (amount < 1 || amount > 1e11) fail(400, 'Amount must be positive and at most PKR 1 billion.');
  return amount;
}

function period(body) {
  if (!integer(body.month, 0, 11) || !integer(body.year, 1000, 9999)) fail(400, 'Choose a valid billing month.');
  return { year: Number(body.year), month: Number(body.month) };
}

function summary(student, month, year, charge, legacy) {
  const exempt = automaticallyPaid(student, month, year);
  const settled = !charge && legacy?.status === 'submitted';
  const amountPaisa = charge?.amountPaisa ?? Math.round((student.fees || 0) * 100);
  const paidPaisa = exempt || settled ? amountPaisa : charge?.paidPaisa ?? 0;
  const balancePaisa = amountPaisa - paidPaisa;
  const dueDate = charge?.dueDate;
  const state = exempt || settled || (charge && !balancePaisa) ? 'Paid'
    : dueDate && dueDate < today() ? 'Overdue' : paidPaisa ? 'Partly paid' : 'Unpaid';
  return { month, year, chargeId: charge?._id, amountPaisa, paidPaisa, balancePaisa,
    dueDate, state, status: state === 'Paid' ? 'submitted' : 'pending',
    lastPaidDate: settled ? legacy.updatedAt : null };
}

async function monthly(students, month, year) {
  const key = { student: { $in: students.map(s => s._id) }, month, year };
  const [charges, old] = await Promise.all([FeeCharge.find(key).lean(), LegacyFee.find(key).lean()]);
  const index = rows => new Map(rows.map(row => [String(row.student), row]));
  const current = index(charges), previous = index(old);
  return new Map(students.map(s => {
    const id = String(s._id);
    return [id, summary(s, month, year, current.get(id), previous.get(id))];
  }));
}

async function history(rows, personal = false) {
  const byId = new Map();
  for (const row of rows) {
    row.entries = [];
    if (row.chargeId) byId.set(String(row.chargeId), row);
  }
  if (!byId.size) return rows;
  const payments = await Payment.find({ charge: { $in: [...byId.keys()] } })
    .select('charge kind amountPaisa date method createdAt reversesId' + (personal ? '' : ' actor.name actor.role reason'))
    .sort({ createdAt: -1, _id: -1 }).lean();
  for (const payment of payments) byId.get(String(payment.charge)).entries.push(payment);
  return rows;
}

async function personalLedger(student) {
  const [charges, old] = await Promise.all([
    FeeCharge.find({ student: student._id }).lean(),
    LegacyFee.find({ student: student._id, status: 'submitted' }).lean(),
  ]);
  const rows = new Map();
  for (const entry of [...old, ...charges]) {
    const { month, year } = entry;
    rows.set(monthKey(year, month), summary(student, month, year, entry.amountPaisa ? entry : null, entry));
  }
  return history([...rows.values()].sort((a, b) => b.year - a.year || b.month - a.month), true);
}

// Carry older balances forward without changing the selected month's payment status.
function previousDues(bills) {
  let previousPaisa = 0, previousOverduePaisa = 0;
  for (const bill of bills) {
    previousPaisa += bill.balancePaisa;
    if (bill.state === 'Overdue') previousOverduePaisa += bill.balancePaisa;
  }
  return { previousPaisa, previousOverduePaisa };
}

function scope(req) {
  return { active: { $ne: false }, ...(req.userRole === 'teacher' ? { assignedTeacher: req.userId } : {}) };
}

async function roster(req) {
  requirePermission(req);
  const { month, year } = period(req.query);
  const students = await Student.find({ ...scope(req), enrollmentDate: { $lt: periodEnd(year, month) } },
    privateFeeFields).sort({ name: 1, _id: 1 }).setOptions(req.pageOptions).lean();
  const map = await monthly(students, month, year);
  const previous = await FeeCharge.find({ student: { $in: students.map(s => s._id) },
    $or: [{ year: { $lt: year } }, { year, month: { $lt: month } }],
    $expr: { $gt: ['$amountPaisa', '$paidPaisa'] } }).sort({ year: 1, month: 1 }).lean();
  const byStudent = new Map(students.map(s => [String(s._id), s]));
  for (const charge of previous) {
    const id = String(charge.student);
    const student = byStudent.get(id);
    if (automaticallyPaid(student, charge.month, charge.year)) continue;
    const row = map.get(id);
    (row.previous || (row.previous = [])).push(summary(student, charge.month, charge.year, charge));
  }
  const canRecordFees = req.userRole === 'admin' || req.user.canRecordFees === true;
  const rows = students.map(s => {
    const row = map.get(String(s._id));
    row.previous ||= [];
    Object.assign(row, previousDues(row.previous));
    row.totalPaisa = row.previousPaisa + (row.chargeId ? row.balancePaisa : 0);
    if (!row.chargeId && row.state !== 'Paid') {
      row.amountPaisa = row.balancePaisa = 0;
      row.state = billing.serial(row) > billing.current() ? 'Upcoming' : 'No fee';
    }
    return { _id: s._id, name: s.name, rollNumber: s.rollNumber, canRecordFees,
      ...(canRecordFees ? row : { state: row.state, status: row.status }),
      ...(req.userRole === 'admin' && s.feesPaid > 0 ? { unallocatedPaisa: Math.round(s.feesPaid * 100) } : {}) };
  });
  if (canRecordFees) await history(rows);
  return rows;
}

function requirePermission(req) {
  if (req.userRole !== 'admin' && !(req.userRole === 'teacher' && req.user.canRecordFees)) {
    fail(403, 'Fee management permission is required.');
  }
}

// The confirmation contains the exact students and amounts previewed by staff.
// Refuse a stale roster instead of charging a different batch or a changed rate.
async function generate(req) {
  requirePermission(req);
  const { month, year } = period(req.body);
  const { dueDate, items } = req.body;
  if (!dateOnly(dueDate) || !Array.isArray(items) || !items.length || items.length > 500 ||
      items.some(item => Object.keys(item || {}).length !== 2 || !objectId(item?.studentId) || !Number.isSafeInteger(item.amountPaisa) || item.amountPaisa <= 0)) {
    fail(400, 'Choose up to 500 students and a due date.');
  }
  const actor = audit.identity(req.user, req.userRole);
  const rates = new Map(items.map(item => [item.studentId, item.amountPaisa]));
  return FeeCharge.db.transaction(async session => {
    const ids = [...rates.keys()];
    const students = await Student.find({ ...scope(req), _id: { $in: ids }, enrollmentDate: { $lt: periodEnd(year, month) } },
      privateFeeFields).session(session);
    const periodKey = { student: { $in: ids }, month, year };
    if (students.length !== items.length || await LegacyFee.exists({ ...periodKey, status: 'submitted' }).session(session) ||
        await FeeCharge.exists(periodKey).session(session)) fail(409, 'Roster or charges changed. Refresh before generating.');
    const charges = students.map(student => {
      if (student.feesPaid || automaticallyPaid(student, month, year) || rates.get(String(student._id)) !== paisa(student.fees)) {
        fail(409, 'Billing details changed. Review the records individually.');
      }
      return new FeeCharge({ student: student._id, year, month, amountPaisa: rates.get(String(student._id)), dueDate, createdBy: actor });
    });
    await FeeCharge.insertMany(charges, { session });
    await AuditLog.insertMany(charges.map((charge, i) => audit.event(req, 'Fees', 'Charge added', {
      day: monthKey(year, month), charge: charge._id, target: audit.identity(students[i], 'student'),
      before: 'Charge PKR ' + (charge.amountPaisa / 100).toFixed(2), after: 'Due ' + dueDate,
    })), { session });
    return { generated: charges.length };
  });
}

function validateReceipt(body) {
  if (!dateOnly(body.date) || body.date > today()) fail(400, 'Use a valid payment date up to today.');
  if (!['Cash', 'Bank transfer', 'Mobile wallet', 'Other'].includes(body.method)) fail(400, 'Choose a payment method.');
  if (typeof body.requestId !== 'string' || !/^[a-f0-9-]{36}$/i.test(body.requestId)) {
    fail(400, 'Invalid payment reference.');
  }
}

// Apply a single collection to the oldest outstanding months first. Each
// portion has its own receipt and can be corrected independently.
async function collect(req) {
  requirePermission(req);
  const { studentId, amount, date, method, requestId, allocations } = req.body;
  const { year, month } = period(req.body);
  validateReceipt(req.body);
  const total = paisa(amount);
  if (!objectId(studentId) || !requestId || !Array.isArray(allocations) || !allocations.length || allocations.length > 500 || allocations.some(a => Object.keys(a || {}).length !== 3)) {
    fail(400, 'Review the payment breakdown.');
  }
  const actor = audit.identity(req.user, req.userRole);
  return FeeCharge.db.transaction(async session => {
    const student = await Student.findOne({ _id: studentId, ...scope(req) }, privateFeeFields).session(session);
    if (!student) fail(404, 'Student not found.');
    const charges = await FeeCharge.find({ student: studentId,
      $or: [{ year: { $lt: year } }, { year, month: { $lte: month } }],
      $expr: { $gt: ['$amountPaisa', '$paidPaisa'] } }).sort({ year: 1, month: 1 }).session(session);
    let left = total;
    const entries = [];
    for (const charge of charges) {
      if (!left) break;
      if (automaticallyPaid(student, charge.month, charge.year)) continue;
      const before = charge.amountPaisa - charge.paidPaisa;
      const part = Math.min(left, before);
      const expected = allocations[entries.length];
      if (expected?.chargeId !== String(charge._id) || expected.amountPaisa !== part || expected.balancePaisa !== before) {
        fail(409, 'Balances changed. Refresh and review the payment breakdown.');
      }
      const entry = new Payment({ charge: charge._id, actor, kind: 'payment', amountPaisa: part, date, method,
        requestId: entries.length ? requestId + '-' + entries.length : requestId });
      charge.paidPaisa += part;
      await charge.save({ session });
      await entry.save({ session });
      await audit.record(audit.event(req, 'Fees', 'Payment recorded', {
        target: audit.identity(student, 'student'), charge: charge._id, payment: entry._id,
        day: monthKey(charge.year, charge.month), before: 'Balance PKR ' + (before / 100).toFixed(2),
        after: 'Balance PKR ' + ((before - part) / 100).toFixed(2),
      }), session);
      entries.push(entry._id);
      left -= part;
    }
    if (left) fail(400, 'Payment exceeds the outstanding balance.');
    if (entries.length !== allocations.length) fail(409, 'Review the payment breakdown.');
    return { entries, paidPaisa: total };
  });
}

async function write(req, action) {
  requirePermission(req);
  const body = req.body || {};
  const actor = audit.identity(req.user, req.userRole);
  return FeeCharge.db.transaction(async session => {
    const byPeriod = action === 'charge' || action === 'settle';
    let charge;
    if (!byPeriod) {
      if (!objectId(req.params.chargeId)) fail(400, 'Invalid charge.');
      charge = await FeeCharge.findById(req.params.chargeId).session(session);
      if (!charge) fail(404, 'Charge not found.');
    }
    if (byPeriod && !objectId(body.studentId)) fail(400, 'Choose a student.');
    const { month, year } = byPeriod ? period(body) : charge;
    const student = await Student.findOne({ _id: byPeriod ? body.studentId : charge.student, ...scope(req) },
      privateFeeFields).session(session);
    if (!student) fail(404, 'Student not found.');
    if (student.enrollmentDate >= periodEnd(year, month)) fail(400, 'Billing month precedes enrollment.');
    const key = { student: student._id, year, month };
    if (automaticallyPaid(student, month, year) && action !== 'reverse') {
      if (action === 'settle') return;
      fail(409, 'This month is already settled.');
    }
    if (byPeriod) {
      charge = await FeeCharge.findOne(key).session(session);
      const old = await LegacyFee.exists({ ...key, status: 'submitted' }).session(session);
      if (old || charge) {
        if (action === 'settle' && (old || charge.paidPaisa === charge.amountPaisa)) return;
        fail(409, 'This month already has a record. Open the ledger to review it.');
      }
      const quick = action === 'settle';
      const amountPaisa = paisa(quick ? student.fees : body.amount);
      const dueDate = quick ? new Date(periodEnd(year, month) - 1).toISOString().slice(0, 10) : body.dueDate;
      if (!dateOnly(dueDate)) fail(400, 'Choose a valid due date.');
      charge = new FeeCharge({ ...key, amountPaisa, dueDate, createdBy: actor });
    }
    const event = { target: audit.identity(student, 'student'), day: monthKey(year, month) };
    const previousBalance = charge.amountPaisa - charge.paidPaisa;
    let label = 'Charge added';
    if (action !== 'charge') {
      const entry = new Payment({ charge: charge._id, actor, date: today() });
      if (action === 'reverse') {
        if (!objectId(body.paymentId) || typeof body.reason !== 'string' || !body.reason.trim() || body.reason.length > 500) {
          fail(400, 'Select a payment and provide a reversal reason.');
        }
        const original = await Payment.findOne({ _id: body.paymentId, charge: charge._id, kind: 'payment' }).session(session);
        if (!original) fail(404, 'Payment not found.');
        if (await Payment.exists({ reversesId: original._id }).session(session)) fail(409, 'Payment already reversed.');
        entry.kind = 'reversal';
        entry.reversesId = original._id;
        entry.reason = body.reason.trim();
        entry.amountPaisa = original.amountPaisa;
        charge.paidPaisa -= entry.amountPaisa;
        label = 'Payment reversed';
      } else {
        entry.kind = 'payment';
        if (action === 'settle') {
          entry.amountPaisa = charge.amountPaisa;
          entry.method = 'Unspecified';
        } else {
          entry.amountPaisa = paisa(body.amount);
          validateReceipt(body);
          entry.date = body.date;
          entry.method = body.method;
          entry.requestId = body.requestId;
        }
        if (entry.amountPaisa > charge.amountPaisa - charge.paidPaisa) fail(400, 'Payment exceeds the outstanding balance.');
        charge.paidPaisa += entry.amountPaisa;
        label = 'Payment recorded';
      }
      await entry.save({ session });
      event.payment = entry._id;
    }
    await charge.save({ session });
    await audit.record(audit.event(req, 'Fees', label, { ...event, charge: charge._id,
      before: (action === 'charge' ? 'Charge PKR ' : 'Balance PKR ') + (previousBalance / 100).toFixed(2),
      after: 'Balance PKR ' + ((charge.amountPaisa - charge.paidPaisa) / 100).toFixed(2) }), session);
    return summary(student, month, year, charge);
  });
}

module.exports = { monthly, history, personalLedger, previousDues, roster, write, generate, collect };
