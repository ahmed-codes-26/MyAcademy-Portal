const { test, before, beforeEach, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { Writable } = require('node:stream');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const AuditLog = require('../models/AuditLog');
const { MongoMemoryReplSet } = require('mongodb-memory-server');
const security = require('../config/security');
const { issueToken } = require('../utils/tokens');
const { encryptCredential, decryptCredential } = require('../utils/credentialEncryption');
const cloudinary = require('../config/cloudinary');
const Admin = require('../models/Admin');
const Teacher = require('../models/Teacher');
const Student = require('../models/Student');
const Attendance = require('../models/Attendance');
const Alert = require('../models/AbsenceAlert');
const { applyReceipts } = require('../services/absenceAlerts');
const FeePayment = require('../models/FeePayment');
const FeeCharge = require('../models/FeeCharge');
const Payment = require('../models/Payment');
const Note = require('../models/Note');
const TestNote = require('../models/TestNote');
const { currentBillingPeriod } = require('../utils/feePolicy');
const PasswordRequest = require('../models/PasswordRequest');
const WhatsAppSession = require('../models/WhatsAppSession');
const Counter = require('../models/Counter');
require('../utils/logger').logger.level = 'silent';

// Network provider boundaries are stubbed; Express, JWT, Mongoose, bcrypt, file
// parsing and an actual disposable MongoDB process remain real.
const waPath = require.resolve('../utils/whatsappManager');
require.cache[waPath] = { id: waPath, filename: waPath, loaded: true, exports: {
  getSessionStatus: () => ({ status: 'disconnected', qrCode: null, phone: null }),
  disconnectSession: async () => {}, getWhatsAppSocket: () => null,
} };
const createApp = require('../app');
const { useMongoDBAuthState } = require('../utils/whatsappAuthHelper');

let database, server, productionServer, base, productionBase, users, tokens, hash;
let uploads = [], deletions = [];
const ids = Object.fromEntries(['admin', 'teacher', 'otherTeacher', 'student', 'otherStudent', 'futureStudent']
  .map((name, i) => [name, new mongoose.Types.ObjectId((i + 1).toString(16).padStart(24, '0'))]));

before(async () => {
  database = await MongoMemoryReplSet.create({ replSet: { count: 1 }, instanceOpts: [{ launchTimeout: 30000 }] });
  await mongoose.connect(database.getUri());
  await Promise.all([AuditLog.init(), Admin.init(), Student.init(), Teacher.init(), Attendance.init(), Alert.init(), FeeCharge.init(), Payment.init(), FeePayment.init(), Note.init(), TestNote.init()]);
  hash = await bcrypt.hash('test-password-123', 12);
  mock.method(cloudinary.uploader, 'upload_stream', (options, callback) => {
    const chunks = [];
    return new Writable({
      write(chunk, encoding, done) { chunks.push(chunk); done(); },
      final(done) {
        uploads.push({ options, bytes: Buffer.concat(chunks) });
        callback(null, { public_id: options.public_id || 'profiles/test',
          secure_url: 'https://res.cloudinary.com/test-cloud/image/authenticated/test.png' });
        done();
      },
    });
  });
  mock.method(cloudinary.uploader, 'destroy', async (id, options) => {
    deletions.push({ id, options }); return { result: 'ok' };
  });
  server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening'); base = `http://127.0.0.1:${server.address().port}/api`;
  productionServer = createApp({ production: true, trustProxy: 'loopback',
    allowedOrigins: ['https://portal.example.test'] }).listen(0, '127.0.0.1');
  await once(productionServer, 'listening');
  productionBase = `http://127.0.0.1:${productionServer.address().port}/api`;
}, { timeout: 240000 });

beforeEach(async () => {
  await Promise.all([require("../models/LoginAttempt"), AuditLog, Admin, Teacher, Student, Attendance, Alert, FeeCharge, Payment, FeePayment, Note, TestNote, PasswordRequest, WhatsAppSession, Counter]
    .map((model) => model.deleteMany({})));
  const [admin] = await Admin.insertMany([{ _id: ids.admin, name: 'Test Admin', email: 'admin@example.test', password: hash }]);
  const [teacher, otherTeacher] = await Teacher.insertMany([
    { _id: ids.teacher, canRecordFees: true, name: 'Test Teacher', email: 'teacher@example.test', password: hash, phone: '0000000000', batchName: 'A' },
    { _id: ids.otherTeacher, name: 'Other Teacher', email: 'other@example.test', password: hash, phone: '0000000000', batchName: 'B' },
  ]);
  const [student, otherStudent, futureStudent] = await Student.insertMany([
    { _id: ids.student, rollNumber: 'MA260901', name: 'Test Student', studentClass: '09', assignedTeacher: ids.teacher,
      fees: 5000, feesPaid: 0, password: hash, phone: '0000000000', enrollmentDate: new Date('2026-09-01') },
    { _id: ids.otherStudent, rollNumber: 'MA261002', name: 'Other Student', studentClass: '10', assignedTeacher: ids.otherTeacher,
      fees: 6000, password: hash, phone: '0000000000', enrollmentDate: new Date('2026-09-01') },
    { _id: ids.futureStudent, rollNumber: 'MA260903', name: 'Future Student', studentClass: '09', assignedTeacher: ids.teacher,
      fees: 5000, password: hash, phone: '0000000000', enrollmentDate: new Date('2099-01-01') },
  ]);
  users = { admin, teacher, otherTeacher, student, otherStudent, futureStudent };
  tokens = Object.fromEntries(Object.entries(users).map(([name, user]) =>
    [name, issueToken(user, name.includes('Teacher') || name === 'teacher' ? 'teacher' : name === 'admin' ? 'admin' : 'student')]));
  uploads = []; deletions = [];
});

after(async () => {
  await Promise.all([server, productionServer].filter(Boolean).map(async (http) => {
    http.closeAllConnections(); await new Promise((resolve) => http.close(resolve));
  }));
  await mongoose.disconnect(); if (database) await database.stop(); mock.restoreAll();
});

async function request(route, { role, token, method = 'GET', body, headers = {}, root = base } = {}) {
  const session = token ?? tokens[role];
  const init = { method, headers: { 'X-Portal-Request': '1', ...(session ? { Cookie: (root === productionBase ? '__Host-academy=' : 'academy=') + session } : {}), ...headers } };
  await require('./csrf.cjs')(root, method, init.headers);
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) {
    init.headers['Content-Type'] ||= 'application/json';
    init.body = typeof body === 'string' ? body : JSON.stringify(body);
  }
  const response = await fetch(root + route, init);
  const result = response.status === 204 ? null : await response.json();
  const sessionToken = response.headers.get('set-cookie')?.match(/^(?:__Host-)?academy=([^;]+)/)?.[1];
  if (sessionToken) assert.equal(result.token, undefined);
  return { status: response.status, body: result, headers: response.headers, sessionToken };
}
function multipart(name, bytes, fields = {}, field = 'file') {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.append(key, value);
  data.append(field, new Blob([bytes]), name); return data;
}
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEUlEQVQImWP4Oo/7PwgzwBgAXxAKdSOmW7EAAAAASUVORK5CYII=', 'base64');
const pdf = fs.readFileSync(path.join(__dirname, 'fixtures/sample.pdf'));
const noteFields = { displayName: 'Test note', class: '9th', subject: 'Math', description: 'Fixture' };
async function note(grade = '9th', teacher = ids.teacher, extra = {}) {
  return Note.create({ displayName: 'Class note', class: grade, subject: 'Math', uploadedBy: teacher,
    fileUrl: 'https://res.cloudinary.com/test-cloud/raw/upload/old.pdf',
    publicId: 'myacademy_notes_private/test.pdf', fileSize: '1 KB', fileType: 'PDF', ...extra });
}

test('private record option persists through multipart create/edit and rejects forged policy dates', async () => {
  const data = new FormData();
  for (const [key, value] of Object.entries({ name: 'Record Student', studentClass: '09', assignedTeacher: String(ids.teacher),
    fees: '8450', enrollmentDate: '2024-01-01', phone: '0000000000', password: 'record-password', feeExempt: 'true' })) data.append(key, value);
  const created = await request('/students', { role: 'admin', method: 'POST', body: data });
  assert.equal(created.status, 201); assert.equal(created.body.feeExempt, true); assert.equal(created.body.fees, 8450);
  const stored = await Student.findById(created.body._id).select('+feeExempt +feeExemptFrom');
  const { month, year } = currentBillingPeriod();
  assert.equal(await FeeCharge.countDocuments({ student: stored._id }), 0);
  assert.equal(stored.feeExemptFrom.toISOString(), new Date(Date.UTC(year, month, 1)).toISOString());
  const edited = await request(`/students/${stored._id}`, { role: 'admin', method: 'PUT', body: { name: 'Updated Record' } });
  assert.equal(edited.status, 200); assert.equal(edited.body.feeExempt, true);
  assert.equal((await request('/students', { role: 'admin' })).body.find((s) => s._id === String(stored._id)).feeExempt, true);
  for (const body of [{ feeExempt: 'yes' }, { feeExemptFrom: '1900-01-01' }]) {
    assert.equal((await request(`/students/${stored._id}`, { role: 'admin', method: 'PUT', body })).status, 400);
  }
});

test('automatic paid status excludes dummy amounts and existing dummy receipts from dashboard totals', async () => {
  const { month, year } = currentBillingPeriod();
  assert.equal((await request('/teacher/dashboard', { role: 'teacher' })).body.metrics.feeRemaining, 5000);
  await FeePayment.create({ student: ids.student, teacher: ids.teacher, month, year, status: 'submitted' });
  assert.equal((await request('/teacher/dashboard', { role: 'teacher' })).body.metrics.feeReceived, 5000);
  assert.equal((await request(`/students/${ids.student}`, { role: 'admin', method: 'PUT', body: { feeExempt: true } })).status, 200);
  const metrics = (await request('/teacher/dashboard', { role: 'teacher' })).body.metrics;
  assert.deepEqual(metrics, { feeReceived: 0, feeRemaining: 0, totalStudents: 1 });
  // The option changes accounting, never deletes historical records.
  assert.equal(await FeePayment.countDocuments(), 1);
});

test('current and future fees appear paid on every surface without creating payment records or exposing the setting', async () => {
  const { month, year } = currentBillingPeriod();
  await request(`/students/${ids.student}`, { role: 'admin', method: 'PUT', body: { feeExempt: true } });
  for (const offset of [0, 1, 15]) {
    const selected = new Date(Date.UTC(year, month + offset, 1));
    const m = selected.getUTCMonth(), y = selected.getUTCFullYear();
    const roster = await request(`/teacher/fee?month=${m}&year=${y}`, { role: 'teacher' });
    assert.equal(roster.body.find((s) => s._id === String(ids.student)).status, 'submitted');
    const overview = await request(`/teacher/stats/overview?studentId=${ids.student}&month=${m}&year=${y}`, { role: 'teacher' });
    assert.equal(overview.body.feeStatus, 'submitted');
    const classStats = await request(`/teacher/stats/class?month=${m}&year=${y}`, { role: 'teacher' });
    assert.equal(classStats.body.find((s) => s._id === String(ids.student)).feeStatus, 'submitted');
    const dashboard = await request(`/student/dashboard?month=${m + 1}&year=${y}`, { role: 'student' });
    assert.equal(dashboard.body.fee.status, 'PAID'); assert.equal(dashboard.body.fee.paidAmount, 5000);
    assert.equal(dashboard.body.fee.lastPaidDate, null);
    const marked = await request('/teacher/fee/pay', { role: 'teacher', method: 'POST', body: { studentId: String(ids.student), month: m, year: y } });
    assert.equal(marked.status, 200);
    for (const response of [roster, overview, classStats, dashboard, marked]) assert.ok(!JSON.stringify(response.body).includes('feeExempt'));
  }
  for (const [path, role] of [['/admin/profile', 'student'], ['/teacher/stats/students', 'teacher']]) {
    assert.ok(!JSON.stringify((await request(path, { role })).body).includes('feeExempt'));
  }
  assert.equal(await FeePayment.countDocuments(), 0);
});

test('earlier months retain their status and turning the record option off restores normal billing', async () => {
  const { month, year } = currentBillingPeriod();
  await Student.updateOne({ _id: ids.student }, { enrollmentDate: new Date('2020-01-01') });
  await request(`/students/${ids.student}`, { role: 'admin', method: 'PUT', body: { feeExempt: true } });
  const prior = new Date(Date.UTC(year, month - 1, 1));
  const route = `/teacher/fee?month=${prior.getUTCMonth()}&year=${prior.getUTCFullYear()}`;
  assert.equal((await request(route, { role: 'teacher' })).body[0].status, 'pending');
  assert.equal((await request(`/student/dashboard?month=${prior.getUTCMonth() + 1}&year=${prior.getUTCFullYear()}`, { role: 'student' })).body.fee.status, 'PENDING');
  await request(`/students/${ids.student}`, { role: 'admin', method: 'PUT', body: { feeExempt: false } });
  assert.equal((await request(`/teacher/fee?month=${month}&year=${year}`, { role: 'teacher' })).body[0].status, 'pending');
  assert.equal((await request('/teacher/dashboard', { role: 'teacher' })).body.metrics.feeRemaining, 5000);
});

test('test notes preserve multiline text, date order, pinning, search, edits and deletion', async () => {
  const content = 'Shayan:-\nScience --> ch#5\n\nHasnain:-\nMath --> Ex#10.1\n<script>alert(1)</script>';
  const a = await request('/test-notes', { role: 'teacher', method: 'POST', body: { date: '2026-10-21', content } });
  const b = await request('/test-notes', { role: 'teacher', method: 'POST', body: { date: '2026-10-26', content: 'Physics --> Satellites and orbits' } });
  assert.equal(a.status, 201); assert.equal(b.status, 201); assert.equal(a.body.content, content);
  const list = () => request('/test-notes', { role: 'teacher' });
  assert.deepEqual((await list()).body.notes.map((n) => n.date), ['2026-10-26', '2026-10-21']);
  assert.equal((await request('/test-notes?q=21-10-2026', { role: 'teacher' })).body.notes[0]._id, a.body._id);
  assert.equal((await request('/test-notes?date=2026-10-26', { role: 'teacher' })).body.notes.length, 1);
  assert.equal((await request('/test-notes?q=Hasnain', { role: 'teacher' })).body.notes[0].content, content);
  assert.equal((await request('/test-notes?q=%5B', { role: 'teacher' })).status, 200);
  assert.equal((await request(`/test-notes/${a.body._id}`, { role: 'teacher', method: 'PUT', body: { pinned: true, title: 'Test plan' } })).status, 200);
  assert.equal((await list()).body.notes[0]._id, a.body._id);
  await request(`/test-notes/${a.body._id}`, { role: 'teacher', method: 'PUT', body: { pinned: false } });
  assert.equal((await list()).body.notes[0]._id, b.body._id);
  assert.equal((await request(`/test-notes/${a.body._id}`, { role: 'teacher', method: 'DELETE' })).status, 200);
  assert.equal((await list()).body.notes.length, 1);
});

test('test notes require teacher authentication, reject admins/students, isolate each owner and reject unsafe/invalid inputs', async () => {
  const created = await request('/test-notes', { role: 'teacher', method: 'POST', body: { date: '2026-10-24', content: 'Private test assignments' } });
  assert.equal((await request('/test-notes')).status, 401);
  for (const role of ['otherTeacher']) {
    assert.equal((await request('/test-notes', { role })).body.notes.length, 0);
    for (const method of ['PUT', 'DELETE']) assert.equal((await request(`/test-notes/${created.body._id}`, { role, method, body: method === 'PUT' ? { content: 'Hijacked' } : undefined })).status, 404);
  }
  for (const role of ['admin', 'student']) {
    for (const method of ['GET', 'POST', 'PUT', 'DELETE']) assert.equal((await request(method === 'PUT' || method === 'DELETE' ? `/test-notes/${created.body._id}` : '/test-notes', { role, method })).status, 403);
  }
  for (const body of [{ date: '2026-02-30', content: 'Invalid date' }, { date: '2026-10-24', content: '   ' },
    { date: '2026-10-24', content: 'x'.repeat(20001) }, { date: '2026-10-24', content: 'x', owner: String(ids.admin) },
    { date: '2026-10-24', content: 'x', pinned: 'true' }]) assert.equal((await request('/test-notes', { role: 'teacher', method: 'POST', body })).status, 400);
  for (const query of ['?date=bad', '?page=0', '?q[$ne]=x']) assert.equal((await request('/test-notes' + query, { role: 'teacher' })).status, 400);

});

test('test notes pagination exposes every note without duplicates', async () => {
  await TestNote.insertMany(Array.from({ length: 53 }, (_, i) => ({ owner: ids.teacher, ownerRole: 'teacher', date: '2026-10-24', content: `Note ${i}` })));
  const first = (await request('/test-notes', { role: 'teacher' })).body;
  const second = (await request('/test-notes?page=2', { role: 'teacher' })).body;
  assert.equal(first.notes.length, 50); assert.equal(first.hasMore, true);
  assert.equal(second.notes.length, 3); assert.equal(second.hasMore, false);
  assert.equal(new Set([...first.notes, ...second.notes].map((n) => n._id)).size, 53);
});

test('shared profile accepts all three roles and never returns password hashes', async () => {
  for (const role of ['admin', 'teacher', 'student']) {
    const response = await request('/admin/profile', { role });
    assert.equal(response.status, 200); assert.equal(response.body.role, role);
    assert.equal(response.body.password, undefined); assert.ok(!JSON.stringify(response.body).includes(hash));
  }
  assert.equal((await request('/students')).status, 401);
  assert.equal((await request('/students', { token: 'forged' })).status, 401);
});

test('selected login role never falls back to another account type', async () => {
  const identifiers = { admin: 'admin@example.test', teacher: 'teacher@example.test', student: 'MA260901' };
  for (const role of ['admin', 'teacher', 'student']) {
    for (const [accountRole, identifier] of Object.entries(identifiers)) {
      const response = await request('/auth/login', { method: 'POST', body: { role, identifier, password: 'test-password-123' } });
      assert.equal(response.status, role === accountRole ? 200 : 401);
      if (role !== accountRole) assert.equal(response.sessionToken, undefined);
    }
  }
});

test('all roles renew for two hours within the original twelve-hour limit', async () => {
  const now = Math.floor(Date.now() / 1000);
  for (const role of ['admin', 'teacher', 'student']) {
    const issued = jwt.decode(tokens[role]);
    assert.equal(issued.exp - issued.iat, 7200);
    const old = jwt.sign({ ...issued, started: now - 3600, iat: now - 3600, exp: now + 3600 }, security.jwtSecret, { algorithm: 'HS256' });
    const response = await request('/auth/refresh', { token: old, method: 'POST', body: {} });
    assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'no-store');
    const renewed = jwt.verify(response.sessionToken, security.jwtSecret, { algorithms: ['HS256'], issuer: security.jwtIssuer, audience: security.jwtAudience });
    assert.equal(renewed.role, role); assert.equal(renewed.exp - renewed.iat, 7200);
    assert.ok(renewed.exp >= now + 7200); assert.notEqual(renewed.jti, issued.jti);
    assert.equal(renewed.started, now - 3600);
    const late = jwt.sign({ ...issued, started: now - 43100, exp: now + 100 }, security.jwtSecret);
    const last = await request('/auth/refresh', { token: late, method: 'POST' });
    assert.equal(jwt.decode(last.sessionToken).exp, now + 100);
    assert.equal(response.body.admin.role, role); assert.equal(response.body.admin.password, undefined);
    assert.ok(!JSON.stringify(response.body.admin).includes('feeExempt'));
  }
});

test('refresh rejects missing, expired, forged, deleted-account and password-revoked sessions', async () => {
  assert.equal((await request('/auth/refresh', { method: 'POST', body: {} })).status, 401);
  assert.equal((await request('/auth/refresh', { method: 'POST', token: 'forged', body: {} })).status, 401);
  const expired = jwt.sign({ ...jwt.decode(tokens.admin), exp: Math.floor(Date.now() / 1000) - 1 }, security.jwtSecret);
  assert.equal((await request('/auth/refresh', { method: 'POST', token: expired, body: {} })).status, 401);
  await Student.deleteOne({ _id: ids.student });
  assert.equal((await request('/auth/refresh', { method: 'POST', role: 'student', body: {} })).status, 401);
  await Teacher.updateOne({ _id: ids.teacher }, { password: 'different-password-hash' });
  assert.equal((await request('/auth/refresh', { method: 'POST', role: 'teacher', body: {} })).status, 401);
});

test('student chart is limited to 15 calendar days while summary keeps all eligible records', async () => {
  await Student.updateOne({ _id: ids.student }, { enrollmentDate: new Date('2020-01-01') });
  const windowFor = require('../utils/studentChartWindow');
  const range = windowFor('all');
  const end = new Date(`${range.end}T00:00:00Z`);
  await Attendance.insertMany(Array.from({ length: 40 }, (_, i) => ({ student: ids.student, teacher: ids.teacher,
    date: new Date(end.getTime() - i * 86400000), status: i % 2 ? 'absent' : 'present' })));
  await Attendance.create({ student: ids.student, teacher: ids.teacher, date: new Date('2019-01-01'), status: 'absent' });
  const response = await request('/student/dashboard', { role: 'student' });
  assert.equal(response.status, 200); assert.equal(response.body.attendance.totalDays, 40);
  assert.equal(response.body.attendance.percentage, 50);
  assert.equal(response.body.attendanceTrends.length, 15);
  assert.equal(response.body.attendanceTrends[0].date, range.start);
  assert.equal(response.body.attendanceTrends.at(-1).date, range.end);
  assert.equal(response.body.attendanceTrends.at(-1).percentage, 50);
  const future = await request('/student/dashboard?viewMode=monthly&month=1&year=2099', { role: 'student' });
  assert.deepEqual(future.body.attendanceTrends, []); assert.equal(future.body.attendanceTrendWindow, null);
});

test('signed-in teachers and students can replace their password and renew their session', async () => {
  for (const role of ['teacher', 'student']) {
    const change = body => request('/auth/change-password', { role, method: 'PUT', body });
    const currentPassword = 'test-password-123';
    const newPassword = 'updated-password-456';
    assert.equal((await change({ currentPassword: 'wrong', newPassword })).status, 400);
    assert.equal((await change({ currentPassword, newPassword: currentPassword })).status, 400);
    assert.equal((await change({ currentPassword, newPassword: 'short' })).status, 400);
    const result = await change({ currentPassword, newPassword });
    assert.equal(result.status, 200);
    assert.equal((await request('/auth/refresh', { role, method: 'POST' })).status, 401);
    assert.equal((await request('/auth/refresh', { token: result.sessionToken, method: 'POST' })).status, 200);
    assert.ok(await (await users[role].constructor.findById(ids[role]).select('+password')).comparePassword(newPassword));
  }
});

test('study materials follow the assigned active teacher and archive status across all student views', async () => {
  const own = await note();
  const other = await note('9th', ids.otherTeacher);
  const check = async visible => {
    const list = await request('/notes?includeArchived=true', { role: 'student' });
    const dashboard = await request('/student/dashboard', { role: 'student' });
    const expected = visible ? [String(visible._id)] : [];
    assert.deepEqual(list.body.map(n => n._id), expected);
    assert.deepEqual(dashboard.body.recentNotes.map(n => n._id), expected);
    for (const item of [own, other]) {
      assert.equal((await request('/notes/' + item._id + '/download', { role: 'student' })).status,
        item === visible ? 200 : 404);
    }
  };
  const archive = (role, archived) => request('/notes/' + own._id + '/archive',
    { role, method: 'PATCH', body: { archived } });
  await check(own);
  assert.equal((await archive('student', true)).status, 403);
  assert.equal((await archive('otherTeacher', true)).status, 404);
  assert.equal((await archive('teacher', true)).status, 200);
  await check(null);
  assert.equal((await request('/notes?includeArchived=true', { role: 'teacher' })).body.length, 1);
  assert.equal((await request('/notes?includeArchived=true', { role: 'otherTeacher' })).body.length, 1);
  assert.equal((await archive('teacher', false)).status, 200);
  await check(own);
  await Student.updateOne({ _id: ids.student }, { assignedTeacher: ids.otherTeacher });
  await check(other);
  await Teacher.updateOne({ _id: ids.otherTeacher }, { active: false });
  await check(null);
});

test('upload choices and submissions follow active roster classes', async () => {
  const classes = () => request('/notes/classes', { role: 'teacher' });
  const upload = grade => request('/notes', { role: 'teacher', method: 'POST',
    body: multipart('sample.pdf', pdf, { ...noteFields, class: grade }) });
  assert.deepEqual((await classes()).body, [9]);
  assert.equal((await upload('10th')).status, 403);
  await Student.updateMany({ assignedTeacher: ids.teacher }, { active: false });
  assert.deepEqual((await classes()).body, []);
  assert.equal((await upload('9th')).status, 403);
  assert.equal(uploads.length, 0);
});

test('student study materials include all class notes across subjects without provider URLs or foreign classes', async () => {
  for (let i = 0; i < 9; i++) await note(i % 2 ? '09' : '9th', ids.teacher,
    { displayName: `Resource ${i}`, subject: i < 4 ? 'Math' : 'English' });
  await note('10th', ids.otherTeacher, { displayName: 'Foreign class resource', subject: 'Physics' });
  const response = await request('/student/dashboard', { role: 'student' });
  assert.equal(response.status, 200); assert.equal(response.body.recentNotes.length, 9);
  assert.deepEqual([...new Set(response.body.recentNotes.map((n) => n.subject))].sort(), ['English', 'Math']);
  assert.ok(response.body.recentNotes.every((n) => !n.fileUrl && !n.publicId));
  assert.equal(response.body.notices, undefined);
});

for (const [method, route] of [['GET', '/students'], ['POST', '/students'], ['PUT', `/students/${ids.student}`],
  ['DELETE', `/students/${ids.student}`], ['GET', '/teachers'], ['POST', '/teachers'],
  ['PUT', `/teachers/${ids.teacher}`], ['DELETE', `/teachers/${ids.teacher}`], ['PUT', '/admin/profile'],
  ['POST', '/admin/profile/picture'], ['GET', '/admin/password-requests'],
  ['PUT', `/admin/password-requests/${ids.student}/resolve`], ['DELETE', `/admin/password-requests/${ids.student}`]]) {
  test(`${method} ${route} rejects non-admin roles before any mutation`, async () => {
    for (const role of ['teacher', 'student']) assert.equal((await request(route, { role, method, body: method === 'GET' ? undefined : {} })).status, 403);
    assert.equal(await Student.countDocuments(), 3); assert.equal(await Teacher.countDocuments(), 2);
  });
}

test('role-specific dashboards reject other roles and load authorized dashboards', async () => {
  for (const role of ['admin', 'student']) assert.equal((await request('/teacher/dashboard', { role })).status, 403);
  for (const role of ['admin', 'teacher']) assert.equal((await request('/student/dashboard', { role })).status, 403);
  assert.equal((await request('/teacher/dashboard', { role: 'teacher' })).status, 200);
  assert.equal((await request('/student/dashboard', { role: 'student' })).status, 200);
});

test('real bcrypt login and CRUD work; admin password change renews session and revokes older token', async () => {
  for (const [role, identifier] of [['admin', 'admin@example.test'], ['teacher', 'teacher@example.test'], ['student', 'MA260901']]) {
    const response = await request('/auth/login', { method: 'POST', body: { identifier, password: 'test-password-123', role } });
    assert.equal(response.status, 200); assert.equal(response.body.admin.role, role);
    assert.equal((await request('/admin/profile', { token: response.sessionToken })).status, 200);
  }
  const profile = await request('/admin/profile', { role: 'admin', method: 'PUT', body: { name: 'Updated Admin' } });
  assert.equal(profile.status, 200); assert.equal(profile.body.admin.role, 'admin');
  const changed = await request('/admin/profile', { role: 'admin', method: 'PUT', body: { password: 'new-password-456' } });
  assert.equal(changed.status, 200); assert.ok(changed.sessionToken); assert.equal(changed.body.admin.role, 'admin');
  assert.equal((await request('/admin/profile', { token: tokens.admin })).status, 401);
  assert.equal((await request('/admin/profile', { token: changed.sessionToken })).status, 200);
});

test('admin can create/edit/delete accounts and teacher reset revokes its prior session', async () => {
  const created = await request('/teachers', { role: 'admin', method: 'POST', body: {
    name: 'Temporary', email: 'temporary@example.test', phone: '0000000000', batchName: 'C', password: 'test-password-123' } });
  assert.equal(created.status, 201); assert.equal(created.body.password, undefined);
  const newStudent = await request('/students', { role: 'admin', method: 'POST', body: {
    name: 'Temporary Student', studentClass: '09', assignedTeacher: created.body._id, fees: 1000,
    phone: '0000000000', password: 'test-password-123', enrollmentDate: '2026-09-01' } });
  assert.equal(newStudent.status, 201, JSON.stringify(newStudent.body)); assert.equal(newStudent.body.password, undefined);
  assert.match(newStudent.body.rollNumber, /^MA\d{4}B\d+-00$/);
  const batchLogin = await request('/auth/login', { method: 'POST', body: {
    identifier: newStudent.body.rollNumber.toLowerCase(), password: 'test-password-123', role: 'student',
  } });
  assert.equal(batchLogin.status, 200); assert.equal(batchLogin.body.admin._id, newStudent.body._id);
  assert.equal((await request(`/students/${newStudent.body._id}`, { role: 'admin', method: 'PUT', body: { fees: 1200 } })).status, 200);
  assert.equal((await request(`/students/${newStudent.body._id}`, { role: 'admin', method: 'DELETE' })).status, 200);
  assert.equal((await request(`/teachers/${created.body._id}`, { role: 'admin', method: 'DELETE' })).status, 200);
  assert.equal((await request(`/teachers/${ids.teacher}`, { role: 'admin', method: 'PUT', body: { password: 'reset-password-789' } })).status, 200);
  assert.equal((await request('/admin/profile', { token: tokens.teacher })).status, 401);
});

test('attendance rejects mixed/foreign/future roster with no writes', async () => {
  for (const invalidId of [ids.otherStudent, ids.futureStudent, new mongoose.Types.ObjectId()]) {
    const response = await request('/teacher/attendance', { role: 'teacher', method: 'POST', body: { date: '2026-10-01', records: [
      { studentId: ids.student.toString(), status: 'present' }, { studentId: invalidId.toString(), status: 'absent' }] } });
    assert.equal(response.status, 403); assert.equal(await Attendance.countDocuments(), 0);
  }
});

test('partial attendance leaves untouched students unmarked and preserves earlier entries', async () => {
  await Student.updateOne({ _id: ids.otherStudent }, { assignedTeacher: ids.teacher });
  const date = '2026-10-01';
  const read = async () => (await request('/teacher/attendance?date=' + date, { role: 'teacher' })).body;
  const save = (studentId, status) => request('/teacher/attendance', { role: 'teacher', method: 'POST',
    body: { date, records: [{ studentId, status }] } });
  const day = await read();
  assert.equal(day.isSubmitted, false);
  assert.deepEqual(day.students.map(s => s.status), [null, null]);
  assert.equal((await save(ids.student, null)).status, 400);
  assert.equal((await save(ids.student, 'absent')).status, 200);
  const partial = await read();
  assert.equal(partial.isSubmitted, true);
  assert.equal(partial.students.find(s => s._id === String(ids.otherStudent)).status, null);
  assert.equal(await Attendance.countDocuments(), 1);
  assert.equal((await save(ids.otherStudent, 'leave')).status, 200);
  assert.equal((await read()).students.find(s => s._id === String(ids.student)).status, 'absent');
  assert.equal(await AuditLog.countDocuments(), 0);
});

test('monthly overview filters mixed classes, accepts padded grades and excludes other teachers', async () => {
  const overview = (query = '') => request('/teacher/stats/class?month=9&year=2026' + query, { role: 'teacher' });
  assert.deepEqual((await overview('&studentClass=10')).body, []);
  await Student.updateOne({ _id: ids.otherStudent }, { assignedTeacher: ids.teacher });
  assert.equal((await overview()).body.length, 2);
  for (const grade of ['9', '09', '10']) {
    const result = await overview('&studentClass=' + grade);
    assert.equal(result.status, 200);
    assert.deepEqual(result.body.map(s => Number(s.studentClass)), [Number(grade)]);
    assert.equal(result.body[0].countedDays, 0);
  }
  assert.equal((await overview('&studentClass=13')).status, 400);
  assert.equal((await overview('&studentClass=9&studentClass=10')).status, 400);
});

test('attendance handles submit/edit/reset with real MongoDB unique index', async () => {
  const body = { date: '2026-10-01', records: [{ studentId: ids.student.toString(), status: 'present' }] };
  assert.equal((await request('/teacher/attendance', { role: 'teacher', method: 'POST', body })).status, 200);
  assert.equal(await AuditLog.countDocuments(), 0);
  body.records[0].status = 'leave';
  assert.equal((await request('/teacher/attendance', { role: 'teacher', method: 'POST', body })).status, 200);
  assert.equal(await Attendance.countDocuments(), 1);
  assert.equal((await Attendance.findOne()).status, 'leave');
  const correction = await AuditLog.findOne();
  assert.equal(correction.before, 'present');
  assert.equal(correction.after, 'leave');
  assert.equal(String(correction.target.id), String(ids.student));
  const roster = await request('/teacher/attendance?date=2026-10-01', { role: 'teacher' });
  assert.equal(roster.body.students.length, 1); assert.equal(roster.body.students[0].status, 'leave');
  assert.equal((await request('/teacher/attendance?date=2026-10-01', { role: 'teacher', method: 'DELETE' })).status, 200);
  const reset = await request('/teacher/attendance?date=2026-10-01', { role: 'teacher' });
  assert.equal(reset.body.students[0].status, null);
  assert.equal(reset.body.isSubmitted, false);
  const logs = await AuditLog.find().lean();
  assert.equal(logs.length, 1);
  assert.equal(logs[0].count, 1);
  assert.equal(logs[0].day, '2026-10-01');
  assert.equal(logs[0].target, undefined);
  assert.equal(await Attendance.countDocuments(), 0);
});

test('attendance belonging to another teacher is preserved', async () => {
  await Attendance.create({ student: ids.student, teacher: ids.otherTeacher, date: new Date('2026-10-01'), status: 'absent' });
  assert.equal((await request('/teacher/attendance', { role: 'teacher', method: 'POST', body: {
    date: '2026-10-01', records: [{ studentId: ids.student.toString(), status: 'present' }] } })).status, 409);
  assert.equal((await Attendance.findOne()).status, 'absent');
});

test('invalid records, object injection, IDs, dates and periods return 400 without writes', async () => {
  const valid = { studentId: ids.student.toString(), status: 'present' };
  for (const body of [{ date: '2026-02-30', records: [valid] }, { date: '2026-10-01', records: [valid, valid] },
    { date: '2026-10-01', records: [{ ...valid, status: 'unknown' }] },
    { date: '2026-10-01', records: [{ ...valid, studentId: { $ne: null } }] }]) {
    assert.equal((await request('/teacher/attendance', { role: 'teacher', method: 'POST', body })).status, 400);
  }
  assert.equal((await request('/students/not-an-id', { role: 'admin', method: 'DELETE' })).status, 400);
  assert.equal((await request('/auth/login', { method: 'POST', body: { identifier: { $ne: null }, password: 'test' } })).status, 400);
  assert.equal((await request('/teacher/fee?month=12&year=2026', { role: 'teacher' })).status, 400);
  assert.equal((await request('/student/dashboard?month=0', { role: 'student' })).status, 400);
  assert.equal(await Attendance.countDocuments(), 0);
});

test('fees and stats enforce ownership; teacher payment appears correctly on student dashboard', async () => {
  assert.equal((await request('/teacher/fee/pay', { role: 'teacher', method: 'POST', body: { studentId: ids.otherStudent, month: 9, year: 2026 } })).status, 404);
  assert.equal((await request(`/teacher/stats/overview?studentId=${ids.otherStudent}`, { role: 'teacher' })).status, 404);
  assert.equal((await request('/teacher/fee/pay', { role: 'teacher', method: 'POST', body: { studentId: ids.student, month: 9, year: 2026 } })).status, 200);
  const dashboard = await request('/student/dashboard?month=10&year=2026', { role: 'student' });
  assert.equal(dashboard.status, 200); assert.equal(dashboard.body.fee.status, 'PAID');
  assert.equal(dashboard.body.fee.amount, 5000); assert.equal(dashboard.body.fee.paidAmount, 5000);
});

test('student fee months handle January/December and pending records without missing amounts', async () => {
  // Seed all historical flags before the dashboard reads them.
  await FeePayment.insertMany([0, 11].map(month => ({
    student: ids.student, teacher: ids.teacher, month, year: 2026, status: 'submitted',
  })));
  for (const month of [0, 11]) {
    const response = await request(`/student/dashboard?month=${month + 1}&year=2026`, { role: 'student' });
    assert.equal(response.body.fee.status, 'PAID'); assert.equal(response.body.fee.amount, 5000);
    assert.equal(response.body.fee.paidAmount, 5000); assert.ok(response.body.fee.lastPaidDate);
  }
  await FeePayment.updateOne({ month: 11 }, { $set: { status: 'pending' } });
  const pending = await request('/student/dashboard?month=12&year=2026', { role: 'student' });
  assert.equal(pending.body.fee.status, 'PENDING'); assert.equal(pending.body.fee.paidAmount, 0);
});

test('note listing/downloads enforce class scope and hide provider IDs/URLs', async () => {
  const own = await note(); const foreign = await note('10th', ids.otherTeacher, { publicId: 'myacademy_notes_private/foreign.pdf' });
  const listing = await request('/notes', { role: 'student' });
  assert.equal(listing.status, 200); assert.equal(listing.body.length, 1);
  assert.equal(listing.body[0].fileUrl, undefined); assert.equal(listing.body[0].publicId, undefined);
  assert.equal((await request(`/notes/${foreign._id}/download`, { role: 'student' })).status, 404);
  const grant = await request(`/notes/${own._id}/download`, { role: 'student' });
  assert.equal(grant.status, 200);
  const url = new URL(grant.body.downloadUrl);
  assert.equal(url.searchParams.get('type'), 'authenticated'); assert.ok(url.searchParams.get('signature'));
  assert.ok(Number(url.searchParams.get('expires_at')) <= Date.now() / 1000 + 61);
  assert.equal((await request(`/notes/${foreign._id}`, { role: 'teacher', method: 'DELETE' })).status, 404);
  assert.equal(deletions.length, 0);
});

test('new note uploads use private delivery; authorized deletion removes correct delivery type', async () => {
  const uploaded = await request('/notes', { role: 'teacher', method: 'POST', body: multipart('sample.pdf', pdf, noteFields) });
  assert.equal(uploaded.status, 201); assert.equal(uploaded.body.fileUrl, undefined);
  assert.equal(uploads[0].options.type, 'authenticated');
  assert.ok(uploads[0].options.public_id.startsWith('myacademy_notes_private/'));
  assert.ok(uploads[0].options.public_id.includes('/class-09/math/teacher-'));
  assert.equal(uploads[0].options.display_name, noteFields.displayName);
  assert.equal((await request(`/notes/${uploaded.body._id}`, { role: 'teacher', method: 'DELETE' })).status, 200);
  assert.equal(deletions[0].options.type, 'authenticated'); assert.equal(deletions[0].options.invalidate, true);
});

test('profile images and PDF notes have distinct upload policies', async () => {
  assert.equal((await request('/admin/profile/picture', { role: 'admin', method: 'POST', body: multipart('pixel.png', png, {}, 'profilePicture') })).status, 200);
  for (const filename of ['sample.pdf', 'sample.docx', 'sample.xlsx', 'sample.pptx', 'sample.csv']) {
    const response = await request('/notes', { role: 'teacher', method: 'POST',
      body: multipart(filename, fs.readFileSync(path.join(__dirname, 'fixtures', filename)), noteFields) });
    assert.equal(response.status, filename.endsWith('.pdf') ? 201 : 400, `${filename}: ${JSON.stringify(response.body)}`);
  }
});

test('note metadata failures clean up uploads and provider deletion failures retain the note for retry', async (t) => {
  const create = t.mock.method(Note, 'create', async () => { throw new Error('Simulated metadata write failure'); });
  const failed = await request('/notes', { role: 'teacher', method: 'POST', body: multipart('sample.pdf', pdf, noteFields) });
  assert.equal(failed.status, 500); assert.equal(deletions.length, 1);
  assert.equal(deletions[0].options.type, 'authenticated'); create.mock.restore();
  const retained = await note();
  t.mock.method(cloudinary.uploader, 'destroy', async () => { throw new Error('Provider unavailable'); });
  assert.equal((await request(`/notes/${retained._id}`, { role: 'teacher', method: 'DELETE' })).status, 502);
  assert.ok(await Note.exists({ _id: retained._id }));
});

test('note folder organization is previewable, resumable, and never changes delivery URLs', async (t) => {
  const item = await note();
  let folder = '';
  const calls = [];
  t.mock.method(cloudinary.api, 'config', async () => ({ settings: { folder_mode: 'dynamic' } }));
  t.mock.method(cloudinary.api, 'resource', async () => ({ public_id: item.publicId, asset_folder: folder }));
  t.mock.method(cloudinary.api, 'update', async (id, options) => {
    calls.push({ id, options }); folder = options.asset_folder; return { public_id: id, asset_folder: folder };
  });
  const organize = require('../scripts/organize-notes');
  const preview = await organize(); assert.equal(preview.planned, 1); assert.equal(calls.length, 0);
  const applied = await organize({ apply: true, backupDir: path.join(__dirname, '../.cache/folder-test-backups') });
  assert.equal(applied.updated, 1); assert.equal(calls[0].options.type, 'authenticated');
  assert.ok(folder.includes('class-09/math/teacher-'));
  assert.equal((await Note.findById(item._id)).publicId, item.publicId);
  assert.equal((await Note.findById(item._id)).fileUrl, item.fileUrl);
  assert.equal((await organize({ apply: true })).updated, 0);
});

test('static assets compress and use immutable hashed caching while HTML and private APIs revalidate or remain private', async () => {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'myacademy-static-'));
  fs.mkdirSync(path.join(dir, 'assets'));
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><html><body>Portal</body></html>');
  fs.writeFileSync(path.join(dir, 'portal.html'), '<!doctype html><html><body>Portal</body></html>');
  fs.writeFileSync(path.join(dir, '404.html'), '<!doctype html><html><body>Not found</body></html>');
  fs.writeFileSync(path.join(dir, 'assets/app-abc.js'), '/* compressed fixture */\n'.repeat(200));
  const http = createApp({ staticDir: dir }).listen(0, '127.0.0.1'); await once(http, 'listening');
  const origin = `http://127.0.0.1:${http.address().port}`;
  try {
    const asset = await fetch(origin + '/assets/app-abc.js', { headers: { 'Accept-Encoding': 'gzip' } });
    assert.equal(asset.headers.get('content-encoding'), 'gzip');
    assert.equal(asset.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.ok((await asset.text()).includes('compressed fixture'));
    const brotli = await fetch(origin + '/assets/app-abc.js', { headers: { 'Accept-Encoding': 'br' } });
    assert.equal(brotli.headers.get('content-encoding'), 'br'); await brotli.text();
    const html = await fetch(origin + '/teacher/dashboard');
    assert.equal(html.status, 200); assert.equal(html.headers.get('cache-control'), 'no-cache');
    assert.equal((await fetch(origin + '/api/not-a-route')).status, 404);
    const privateResponse = await request('/student/dashboard', { role: 'student' });
    assert.equal(privateResponse.headers.get('cache-control'), 'no-store');
  } finally { http.closeAllConnections(); await new Promise((resolve) => http.close(resolve)); }
});

test('fake images, executable formats and oversize uploads fail before provider calls', async () => {
  for (const filename of ['fake.png', 'malicious.svg', 'malicious.exe']) {
    assert.equal((await request('/notes', { role: 'teacher', method: 'POST', body: multipart(filename, Buffer.from('plain text'), noteFields) })).status, 400);
  }
  assert.equal((await request('/admin/profile/picture', { role: 'admin', method: 'POST',
    body: multipart('huge.png', Buffer.alloc(5 * 1024 * 1024 + 1), {}, 'profilePicture') })).status, 413);
  assert.equal(uploads.length, 0);
});

test('headers, exact CORS, HTTPS/proxy handling and malformed body errors work', async () => {
  const health = await request('/health');
  assert.equal(health.headers.get('x-powered-by'), null);
  assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(health.headers.get('cache-control'), 'no-store'); assert.ok(health.headers.get('x-request-id'));
  assert.equal((await request('/health', { headers: { Origin: 'https://evil.example' } })).status, 403);
  const allowed = await request('/health', { headers: { Origin: 'http://localhost:5173' } });
  assert.equal(allowed.headers.get('access-control-allow-origin'), 'http://localhost:5173');
  assert.equal((await request('/admin/profile', { role: 'admin', root: productionBase })).status, 400);
  const secure = await request('/admin/profile', { role: 'admin', root: productionBase, headers: { 'X-Forwarded-Proto': 'https' } });
  assert.equal(secure.status, 200); assert.ok(secure.headers.get('strict-transport-security'));
  const untrusted = createApp({ production: true, trustProxy: false }).listen(0, '127.0.0.1');
  await once(untrusted, 'listening');
  try {
    assert.equal((await request('/admin/profile', { role: 'admin',
      root: `http://127.0.0.1:${untrusted.address().port}/api`, headers: { 'X-Forwarded-Proto': 'https' } })).status, 400);
  } finally { untrusted.closeAllConnections(); await new Promise((resolve) => untrusted.close(resolve)); }
  assert.equal((await request('/auth/login', { method: 'POST', body: '{' })).status, 400);
  assert.equal((await request('/auth/login', { method: 'POST', body: { identifier: 'x'.repeat(300000) } })).status, 413);
});

test('failed login and recovery rate limits return 429 with retry information', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await request('/auth/login', { method: 'POST', body: {
    identifier: 'rate-limit-fixture@example.test', password: 'wrong', role: 'teacher' } })).status, 401);
  const blocked = await request('/auth/login', { method: 'POST', body: { identifier: 'rate-limit-fixture@example.test', password: 'wrong', role: 'teacher' } });
  assert.equal(blocked.status, 429); assert.ok(blocked.headers.get('retry-after'));
  for (let i = 0; i < 5; i++) assert.equal((await request('/auth/forgot-password', { method: 'POST', body: { identifier: 'test' } })).status, 201);
  assert.equal((await request('/auth/forgot-password', { method: 'POST', body: { identifier: 'test' } })).status, 429);
});

async function waitForRecovery(check) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.fail('Recovery operation timed out');
}

test('local demo uses the same generic recovery response for every role', async t => {
  const app = createApp();
  app.locals.resetDemo = true;
  const demo = app.listen(0, '127.0.0.1');
  await once(demo, 'listening');
  t.after(() => demo.close());
  const root = 'http://127.0.0.1:' + demo.address().port + '/api';
  const mail = require('../services/resetEmail');
  t.mock.method(mail, 'settings', () => ({}));
  const sender = t.mock.method(mail, 'sendReset', async () => {});
  const send = (role, identifier) => request('/auth/request-reset', { root, method: 'POST', body: { role, identifier } });
  for (const [role, identifier] of [['admin', 'teacher@example.test'], ['teacher', 'missing@example.test'],
    ['student', 'UNKNOWN'], ['student', users.student.rollNumber], ['teacher', ' TEACHER@example.test ']]) {
    const response = await send(role, identifier);
    assert.equal(response.status, 202);
    assert.equal(response.body.message, 'If the account has an email address, a reset link will be sent.');
  }
  await waitForRecovery(() => sender.mock.callCount() === 1);
});

test('email recovery isolates roles sharing an inbox and consumes a link once', async t => {
  const mail = require('../services/resetEmail');
  const email = 'shared@example.test';
  t.mock.method(mail, 'settings', () => ({}));
  const outbox = [];
  t.mock.method(mail, 'sendReset', async data => { outbox.push(data); });
  await Admin.updateOne({ _id: ids.admin }, { email });
  await Teacher.updateOne({ _id: ids.teacher }, { email });
  const form = new FormData();
  form.append('email', email);
  assert.equal((await request('/students/' + ids.student, { role: 'admin', method: 'PUT', body: form })).status, 200);
  await Student.updateOne({ _id: ids.otherStudent }, { email });
  const send = (role, identifier) => request('/auth/request-reset', { method: 'POST', body: { role, identifier } });
  const unknown = await send('student', 'missing');
  assert.equal(unknown.status, 202);
  for (const [role, Model] of Object.entries({ admin: Admin, teacher: Teacher, student: Student })) {
    const identifier = role === 'student' ? users.student.rollNumber : email;
    const response = await send(role, identifier);
    assert.equal(response.body.message, unknown.body.message);
    assert.equal(response.body.requestId, response.headers.get('x-request-id'));
    assert.notEqual(response.body.requestId, unknown.body.requestId);
    const status = async (id = response.body.requestId, account = role) => {
      const result = await request('/auth/reset-status?role=' + account + '&requestId=' + id);
      assert.equal(result.status, 200);
      assert.equal(result.headers.get('cache-control'), 'no-store');
      return result.body;
    };
    assert.deepEqual(await status(), { completed: false });
    await waitForRecovery(() => outbox.length === 1);
    const delivery = outbox.shift();
    assert.equal(delivery.role, role);
    assert.equal(delivery.to, email);
    const stored = await Model.findById(ids[role]).select('+resetDigest +resetExpires');
    assert.notEqual(stored.resetDigest, delivery.token);
    assert.ok(stored.resetExpires > new Date(Date.now() + 29 * 60000));
    assert.equal((await Model.findById(ids[role]).lean()).resetDigest, undefined);
    const password = 'new-demo-password-' + role;
    const reset = account => request('/auth/reset-password', { method: 'POST', body: { role: account, token: delivery.token, password } });
    assert.equal((await reset(role === 'admin' ? 'teacher' : 'admin')).status, 400);
    const attempts = await Promise.all([reset(role), reset(role)]);
    assert.deepEqual(attempts.map(result => result.status).sort(), [200, 400]);
    assert.equal(attempts.find(attempt => attempt.status === 200).body.requestId, response.body.requestId);
    assert.equal(attempts.find(attempt => attempt.status === 400).body.requestId, undefined);
    assert.deepEqual(await status(), { completed: true });
    assert.deepEqual(await status(unknown.body.requestId), { completed: false });
    assert.deepEqual(await status(response.body.requestId, role === 'admin' ? 'teacher' : 'admin'), { completed: false });
    assert.equal((await reset(role)).status, 400);
    assert.equal((await request('/auth/refresh', { method: 'POST', role })).status, 401);
    assert.equal((await request('/auth/login', { method: 'POST', body: { role, identifier, password } })).status, 200);
  }
  assert.equal((await Student.findById(ids.otherStudent).select('+password')).password, hash);
});

test('recovery handles expiry, email changes and failed delivery', async t => {
  const mail = require('../services/resetEmail');
  t.mock.method(mail, 'settings', () => ({}));
  let delivery;
  t.mock.method(mail, 'sendReset', async data => { delivery = data; });
  const send = async () => {
    delivery = null;
    await request('/auth/request-reset', { method: 'POST', body: { role: 'teacher', identifier: users.teacher.email } });
    await waitForRecovery(() => !!delivery);
  };
  const reset = () => request('/auth/reset-password', { method: 'POST', body: {
    token: delivery.token, role: 'teacher', password: 'another-password' } });
  await send();
  await Teacher.updateOne({ _id: ids.teacher }, { resetExpires: new Date(0) });
  assert.equal((await reset()).status, 400);
  await send();
  const teacher = await Teacher.findById(ids.teacher);
  teacher.email = 'changed@example.test';
  await teacher.save();
  assert.equal((await reset()).status, 400);
  users.teacher.email = teacher.email;
  mail.sendReset.mock.mockImplementation(async data => { delivery = data; throw new Error('delivery failed'); });
  await send();
  await waitForRecovery(async () => !(await Teacher.exists({ _id: ids.teacher, resetDigest: { $exists: true } })));
  assert.equal((await reset()).status, 400);
});

test('admin backup codes require password confirmation, rotate, and reset once without issuing a session', async () => {
  const path = '/auth/backup-codes';
  const generate = (role, currentPassword = 'test-password-123') =>
    request(path, { role, method: 'POST', body: { currentPassword } });
  const verify = code => request('/auth/verify-backup-code', { method: 'POST', body: { code } });
  const redeem = (ticket, password = 'new-backup-password') => request('/auth/reset-with-code', {
    method: 'POST', body: { ticket, password } });
  for (const role of ['teacher', 'student']) {
    assert.equal((await request(path, { role })).status, 403);
    assert.equal((await generate(role)).status, 403);
  }
  assert.equal((await request(path)).status, 401);
  assert.equal((await generate('admin', 'incorrect')).status, 400);
  assert.deepEqual((await request(path, { role: 'admin' })).body, { remaining: 0 });
  const first = await generate('admin');
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('cache-control'), 'no-store');
  assert.equal(new Set(first.body.codes).size, 10);
  const old = await verify(first.body.codes[0]);
  assert.equal(old.status, 200);
  const { codes } = (await generate('admin')).body;
  assert.equal((await redeem(old.body.ticket)).status, 400);
  assert.equal(codes.length, 10);
  assert.ok(codes.every(code => /^[A-F0-9]{8}(-[A-F0-9]{8}){3}$/.test(code)));
  const stored = await Admin.findById(ids.admin).select('+backupCodeHashes');
  assert.equal(stored.backupCodeHashes.length, 10);
  assert.ok(stored.backupCodeHashes.every(value => /^[0-9a-f]{64}$/.test(value)));
  assert.equal(stored.toJSON().backupCodeHashes, undefined);
  assert.equal((await request('/admin/profile', { role: 'admin' })).body.backupCodeHashes, undefined);
  assert.equal((await verify(first.body.codes[0])).status, 400);
  const expired = await verify(codes[0]);
  await Admin.updateOne({ _id: ids.admin }, { 'backupReset.expires': new Date(0) });
  assert.equal((await redeem(expired.body.ticket)).status, 400);
  const normalized = codes[0].toLowerCase().replaceAll('-', ' ');
  const verified = await verify(normalized);
  assert.equal(verified.status, 200);
  assert.deepEqual(Object.keys(verified.body), ['ticket']);
  const { ticket } = verified.body;
  assert.equal((await request(path, { token: ticket })).status, 401);
  assert.equal((await request('/admin/profile', { role: 'admin' })).body.backupReset, undefined);
  assert.equal((await redeem(ticket, 'tiny')).status, 400);
  assert.equal((await redeem(ticket, 'test-password-123')).status, 400);
  assert.deepEqual((await request(path, { role: 'admin' })).body, { remaining: 10 });
  await Admin.updateOne({ _id: ids.admin }, { resetDigest: 'pending', resetExpires: new Date(Date.now() + 60000) });
  const results = await Promise.all([redeem(ticket), redeem(ticket)]);
  assert.deepEqual(results.map(result => result.status).sort(), [200, 400]);
  assert.equal(results.find(result => result.status === 200).body.token, undefined);
  assert.equal((await redeem(ticket)).status, 400);
  assert.equal((await verify(codes[0])).status, 400);
  assert.equal(await Admin.exists({ resetDigest: 'pending' }), null);
  assert.equal((await request(path, { role: 'admin' })).status, 401);
  const login = await request('/auth/login', { method: 'POST', body: {
    identifier: users.admin.email, role: 'admin', password: 'new-backup-password' } });
  assert.equal(login.status, 200);
  assert.equal(login.body.admin.backupCodeHashes, undefined);
  assert.deepEqual((await request(path, { token: login.sessionToken })).body, { remaining: 9 });
});

test('admin recovery limits incorrect codes without requiring an email', async () => {
  const attempt = () => request('/auth/verify-backup-code', { method: 'POST', body: { code: 'invalid' } });
  const first = await attempt();
  assert.equal(first.status, 400);
  assert.equal(first.headers.get('ratelimit').includes('limit=5'), true);
  for (let i = 0; i < 4; i++) await attempt();
  assert.equal((await attempt()).status, 429);
});

test('JWT rejects expired tokens, missing role, wrong issuer and wrong algorithm', async () => {
  const payload = jwt.decode(tokens.admin);
  for (const [claims, options] of [[{ ...payload, exp: 1 }, { algorithm: 'HS256' }],
    [{ ...payload, role: undefined }, { algorithm: 'HS256' }],
    [{ ...payload, iss: 'wrong' }, { algorithm: 'HS256' }], [payload, { algorithm: 'HS384' }]]) {
    assert.equal((await request('/admin/profile', { token: jwt.sign(claims, security.jwtSecret, options) })).status, 401);
  }
});

test('WhatsApp credentials encrypt, survive reload, and reject tampered ciphertext', async () => {
  const state = await useMongoDBAuthState(ids.teacher);
  await state.saveCreds(); await state.state.keys.set({ 'app-state-sync-key': { 'test.key': { data: 'test-value' } } });
  const stored = await WhatsAppSession.findOne({ teacherId: ids.teacher });
  assert.ok(stored.creds.startsWith('enc:v1:'));
  assert.ok(stored.keys.get('app-state-sync-key-test__dot__key').startsWith('enc:v1:'));
  const restored = await useMongoDBAuthState(ids.teacher);
  assert.equal(restored.state.creds.registrationId, state.state.creds.registrationId);
  assert.deepEqual(await restored.state.keys.get('app-state-sync-key', ['test.key']), { 'test.key': { data: 'test-value' } });
  const ciphertext = encryptCredential('{"secret":"fixture"}');
  const bytes = Buffer.from(ciphertext.slice(7), 'base64'); bytes[bytes.length - 1] ^= 1;
  assert.throws(() => decryptCredential('enc:v1:' + bytes.toString('base64')));
  assert.equal(decryptCredential('{"legacy":true}'), '{"legacy":true}');
});

test('startup refuses absent/weak JWT secrets and missing production encryption key', () => {
  for (const env of [{ JWT_SECRET: '', SESSION_SECRET: '' }, { JWT_SECRET: 'weak' },
    { NODE_ENV: 'production', WHATSAPP_AUTH_KEY: '', CORS_ORIGINS: 'https://portal.example.test' }]) {
    const result = spawnSync(process.execPath, ['-e', "require('./config/security')"], {
      cwd: path.join(__dirname, '..'), env: { ...process.env, ...env }, encoding: 'utf8' });
    assert.notEqual(result.status, 0);
  }
});

test('unmocked application/provider modules import without opening database or WhatsApp connections', () => {
  const result = spawnSync(process.execPath, ['--require', './tests/setup.cjs', '-e',
    "const app = require('./app')(); if (typeof app.listen !== 'function') process.exit(1);"], {
    cwd: path.join(__dirname, '..'), encoding: 'utf8', timeout: 15000 });
  assert.equal(result.status, 0, result.stderr);
});

test('WhatsApp migration supports dry-run, encryption, and safe repeat runs on the test DB', async () => {
  const migrate = require('../scripts/encrypt-whatsapp');
  await WhatsAppSession.create({ teacherId: ids.teacher, creds: '{"fixture":true}', keys: { fixture: '{"value":1}' } });
  assert.equal((await migrate({ connect: false, apply: false })).legacyFieldsFound, 2);
  assert.equal((await WhatsAppSession.findOne()).creds, '{"fixture":true}');
  assert.equal((await migrate({ connect: false, apply: true })).legacyFieldsFound, 2);
  const encrypted = await WhatsAppSession.findOne();
  assert.equal(decryptCredential(encrypted.creds), '{"fixture":true}');
  assert.equal(decryptCredential(encrypted.keys.get('fixture')), '{"value":1}');
  assert.equal((await migrate({ connect: false, apply: true })).legacyFieldsFound, 0);
});

test('private-note migration dry-run and recovery after interrupted DB save preserve delivery state', async () => {
  const migrate = require('../scripts/secure-notes');
  const legacy = await note('9th', ids.teacher, { publicId: 'legacy/fixture.pdf' });
  const assets = new Map(); let renames = 0; let failSave = true;
  const resource = mock.method(cloudinary.api, 'resource', async (id) => {
    if (assets.has(id)) return assets.get(id);
    throw Object.assign(new Error('not found'), { http_code: 404 });
  });
  const rename = mock.method(cloudinary.uploader, 'rename', async (oldId, newId, options) => {
    renames++; assert.equal(options.to_type, 'authenticated'); assert.equal(options.invalidate, true);
    const asset = { public_id: newId, secure_url: 'https://res.cloudinary.com/test-cloud/raw/authenticated/fixture.pdf' };
    assets.set(newId, asset); return asset;
  });
  const originalSave = Note.prototype.save;
  const save = mock.method(Note.prototype, 'save', function (...args) {
    if (this._id.equals(legacy._id) && failSave) { failSave = false; throw new Error('Simulated save failure'); }
    return originalSave.apply(this, args);
  });
  try {
    assert.equal((await migrate({ connect: false, apply: false })).pending, 1); assert.equal(renames, 0);
    assert.equal((await migrate({ connect: false, apply: true })).failed, 1);
    assert.equal((await Note.findById(legacy._id)).publicId, 'legacy/fixture.pdf');
    assert.equal((await migrate({ connect: false, apply: true })).failed, 0);
    assert.equal((await Note.findById(legacy._id)).publicId, `myacademy_notes_private/${legacy._id}.pdf`);
    assert.equal(renames, 1);
    assert.equal((await migrate({ connect: false, apply: true })).pending, 0);
  } finally { resource.mock.restore(); rename.mock.restore(); save.mock.restore(); }
});

test('student status keeps records and revokes sessions even after reactivation', async () => {
  const path = '/students/' + ids.student + '/status';
  const set = (active, role = 'admin') => request(path, { method: 'PATCH', role, body: { active } });
  await Attendance.create({ student: ids.student, teacher: ids.teacher, date: new Date('2026-10-01'), status: 'present' });
  await FeePayment.create({ student: ids.student, teacher: ids.teacher, year: 2026, month: 9, status: 'submitted' });
  await Student.updateOne({ _id: ids.student }, { resetDigest: 'pending', resetExpires: new Date(Date.now() + 60000) });
  assert.equal((await set(false, 'teacher')).status, 403);
  assert.equal((await set(false)).status, 200);
  const signIn = () => request('/auth/login', { method: 'POST', body: {
    identifier: users.student.rollNumber, role: 'student', password: 'test-password-123' } });
  assert.equal((await signIn()).status, 401);
  assert.equal((await request('/student/dashboard', { role: 'student' })).status, 401);
  assert.equal((await request('/teacher/attendance?date=2026-10-01', { role: 'teacher' })).body.students.length, 0);
  assert.equal((await request('/teacher/fee/pay', { role: 'teacher', method: 'POST', body: {
    studentId: ids.student, month: 10, year: 2026 } })).status, 404);
  assert.equal(await Student.exists({ resetDigest: 'pending' }), null);
  assert.equal((await set(true)).status, 200);
  assert.equal((await request('/auth/refresh', { method: 'POST', role: 'student' })).status, 401);
  assert.equal((await signIn()).status, 200);
  assert.equal(await Attendance.countDocuments(), 1);
  assert.equal(await FeePayment.countDocuments(), 1);
});

test('teacher subjects limit uploads and fee entry requires independent permission', async () => {
  const edit = body => request('/teachers/' + ids.teacher, { method: 'PUT', role: 'admin', body });
  assert.equal((await edit({ email: users.otherTeacher.email.toUpperCase() })).status, 409);
  assert.equal((await edit({ subjects: ['Invalid'] })).status, 400);
  assert.equal((await edit({ subjects: ['Physics'], canRecordFees: false })).status, 200);
  const upload = subject => request('/notes', { role: 'teacher', method: 'POST',
    body: multipart('sample.pdf', pdf, { ...noteFields, subject }) });
  assert.equal((await upload('Math')).status, 403);
  assert.equal((await upload('Physics')).status, 201);
  assert.equal((await request('/teacher/fee/pay', { method: 'POST', role: 'teacher',
    body: { studentId: ids.student, month: 10, year: 2026 } })).status, 403);
  assert.equal((await edit({ subjects: [], canRecordFees: true })).status, 200);
  assert.equal((await upload('Math')).status, 201);
});

test('guardian consent gates absence notifications and never falls back to the student phone', async t => {
  const recipients = [];
  t.mock.method(require(waPath), 'getWhatsAppSocket', () => ({ sendMessage: async (jid, content, options) => {
    recipients.push(jid);
    return { key: { id: options.messageId } };
  } }));
  const edit = body => request('/students/' + ids.student, { role: 'admin', method: 'PUT', body });
  for (const studentClass of ['05', '13']) assert.equal((await edit({ studentClass })).status, 400);
  assert.equal((await edit({ guardianConsent: true })).status, 400);
  const form = new FormData();
  form.append('guardianName', 'Test Guardian');
  form.append('guardianPhone', '0300 1234567');
  form.append('guardianConsent', 'true');
  form.append('studentClass', '06');
  assert.equal((await edit(form)).body.guardianConsent, true);
  assert.equal((await request('/admin/profile', { role: 'student' })).body.guardianPhone, undefined);
  const date = new Date().toISOString().slice(0, 10);
  await Student.updateOne({ _id: ids.student }, { enrollmentDate: new Date('2020-01-01') });
  const submit = () => request('/teacher/attendance', { role: 'teacher', method: 'POST', body: {
    date, records: [{ studentId: String(ids.student), status: 'absent' }] } });
  assert.equal((await submit()).status, 200);
  assert.deepEqual(recipients, []);
  const list = () => request('/teacher/attendance/alerts?date=' + date, { role: 'teacher' });
  const [row] = (await list()).body;
  assert.equal(row.eligible, true);
  assert.doesNotMatch(JSON.stringify(row), /0300|guardianPhone/);
  const send = resendOf => request('/teacher/attendance/alerts', { role: 'teacher', method: 'POST',
    body: { attendanceId: row.attendanceId, resendOf } });
  const result = await send();
  assert.equal(result.body.status, 'sent');
  assert.equal((await send()).status, 409);
  assert.deepEqual(recipients, ['923001234567@s.whatsapp.net']);
  assert.equal((await edit({ guardianConsent: false })).body.guardianConsent, false);
  assert.equal((await list()).body[0].eligible, false);
  assert.equal((await send(result.body._id)).status, 403);
  assert.equal((await submit()).status, 200);
  assert.equal(recipients.length, 1);
  await edit({ guardianConsent: true });
  assert.equal((await edit({ guardianPhone: '03001234568' })).body.guardianConsent, false);
});

const alertPath = '/teacher/attendance/alerts';
const alertDay = '2026-10-01';
async function savedAbsence() {
  await Student.updateOne({ _id: ids.student }, { guardianName: 'Guardian', guardianConsent: true, guardianPhone: '03001234567' });
  return Attendance.create({ student: ids.student, teacher: ids.teacher, date: new Date(alertDay), status: 'absent' });
}
const sendAlert = (row, resendOf, role = 'teacher') => request(alertPath, { role, method: 'POST',
  body: { attendanceId: row._id, resendOf } });
const listAlerts = async () => (await request(alertPath + '?date=' + alertDay, { role: 'teacher' })).body;

test('automatic alerts follow the save choice and send only new eligible absences once', async t => {
  const contacts = { guardianName: 'Guardian', guardianPhone: '03001234567', guardianConsent: true };
  await Student.updateOne({ _id: ids.student }, contacts);
  await Student.updateOne({ _id: ids.otherStudent }, { assignedTeacher: ids.teacher, ...contacts });
  await Student.updateOne({ _id: ids.futureStudent }, { enrollmentDate: new Date('2020-01-01') });
  const sent = [];
  t.mock.method(require(waPath), 'getWhatsAppSocket', () => ({ sendMessage: async (jid, content, options) => {
    sent.push(content.text);
    return { key: { id: options.messageId } };
  } }));
  const save = (sendAlerts, records) => request('/teacher/attendance', { role: 'teacher', method: 'POST',
    body: { date: alertDay, sendAlerts, records } });
  const absent = studentId => ({ studentId, status: 'absent' });
  assert.equal((await save(false, [absent(ids.otherStudent)])).body.queued, 0);
  assert.equal(await Alert.countDocuments(), 0);
  const records = [absent(ids.student), absent(ids.otherStudent), absent(ids.futureStudent)];
  assert.equal((await save(true, records)).body.queued, 1);
  assert.equal((await save(true, records)).body.queued, 0);
  for (let i = 0; i < 100 && !await Alert.exists({ status: 'sent' }); i++) {
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  const message = await Alert.findOne({ status: 'sent' });
  assert.ok(message);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /Test Student/);
  const row = await Attendance.findById(message.attendance);
  assert.equal((await sendAlert(row, message._id)).status, 409);
  await applyReceipts(ids.teacher, [{ key: { id: message.providerId, fromMe: true }, update: { status: 3 } }]);
  assert.equal((await sendAlert(row, message._id)).status, 409);
  assert.equal(sent.length, 1);
});

test('a failed automatic alert shows a reason and can be explicitly retried', async t => {
  await Student.updateOne({ _id: ids.student }, { guardianName: 'Guardian', guardianPhone: '03001234567', guardianConsent: true });
  const save = () => request('/teacher/attendance', { role: 'teacher', method: 'POST',
    body: { date: alertDay, sendAlerts: true, records: [{ studentId: ids.student, status: 'absent' }] } });
  assert.equal((await save()).body.queued, 1);
  for (let i = 0; i < 100 && !await Alert.exists({ status: 'failed' }); i++) {
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  const [row] = await listAlerts();
  assert.match(row.attempts[0].reason, /disconnected/);
  assert.equal((await save()).body.queued, 0);
  t.mock.method(require(waPath), 'getWhatsAppSocket', () => ({ sendMessage: async (jid, content, options) =>
    ({ key: { id: options.messageId } }) }));
  assert.equal((await sendAlert({ _id: row.attendanceId }, row.attempts[0]._id)).body.status, 'sent');
  assert.deepEqual((await listAlerts())[0].attempts.map(item => item.status), ['sent', 'failed']);
});

test('disconnected alerts fail independently, block concurrent duplicates and preserve resend history', async t => {
  const row = await savedAbsence();
  assert.equal((await sendAlert(row, undefined, 'student')).status, 403);
  assert.equal((await sendAlert(row, undefined, 'otherTeacher')).status, 404);
  const first = await Promise.all([sendAlert(row), sendAlert(row)]);
  assert.deepEqual(first.map(r => r.status).sort(), [201, 409]);
  const failed = first.find(r => r.status === 201).body;
  assert.equal(failed.status, 'failed');
  assert.equal((await Attendance.findById(row._id)).status, 'absent');
  let calls = 0;
  t.mock.method(require(waPath), 'getWhatsAppSocket', () => ({ sendMessage: async (jid, content, options) => {
    calls++;
    return { key: { id: options.messageId } };
  } }));
  const retry = await Promise.all([sendAlert(row, failed._id), sendAlert(row, failed._id)]);
  assert.deepEqual(retry.map(r => r.status).sort(), [201, 409]);
  assert.equal(calls, 1);
  const sent = await Alert.findOne({ status: 'sent' });
  const receipt = status => [{ key: { id: sent.providerId, fromMe: true }, update: { status } }];
  await applyReceipts(ids.otherTeacher, receipt(3));
  assert.equal((await Alert.findById(sent._id)).status, 'sent');
  await applyReceipts(ids.teacher, receipt(3));
  await applyReceipts(ids.teacher, receipt(2));
  assert.deepEqual((await listAlerts())[0].attempts.map(a => a.status), ['delivered', 'failed']);
  const update = status => request('/teacher/attendance', { role: 'teacher', method: 'POST', body: {
    date: alertDay, records: [{ studentId: ids.student, status }] } });
  assert.equal((await update('present')).status, 200);
  assert.equal((await listAlerts())[0].eligible, false);
  assert.equal((await sendAlert(row, sent._id)).status, 404);
  assert.equal((await update('absent')).status, 200);
  assert.equal((await sendAlert(row)).status, 409);
  assert.equal(calls, 1);
  assert.equal((await request('/teacher/attendance?date=' + alertDay, { role: 'teacher', method: 'DELETE' })).status, 200);
  assert.equal(await Alert.countDocuments(), 0);
  assert.equal(await AuditLog.countDocuments({ action: 'Day deleted' }), 1);
});

test('queued messages cannot be resent, stale attempts become unknown and late receipts are applied', async () => {
  const row = await savedAbsence();
  const { alert } = await require('../services/absenceAlerts').reserve(ids.teacher, row._id);
  assert.equal((await listAlerts())[0].attempts[0].status, 'queued');
  assert.equal((await sendAlert(row, alert._id)).status, 409);
  await Alert.collection.updateOne({ _id: alert._id }, { $set: { createdAt: new Date(0) } });
  assert.equal((await listAlerts())[0].attempts[0].status, 'unknown');
  assert.equal((await Alert.findById(alert._id)).status, 'queued');
  await applyReceipts(ids.teacher, [{ key: { id: alert.providerId, fromMe: true }, update: { status: 4 } }]);
  assert.equal((await listAlerts())[0].attempts[0].status, 'delivered');
});

test('no consent, missing guardian contact and changed rosters prevent dispatch', async t => {
  const row = await savedAbsence();
  let calls = 0;
  t.mock.method(require(waPath), 'getWhatsAppSocket', () => ({ sendMessage: async () => { calls++; } }));
  await Student.updateOne({ _id: ids.student }, { guardianConsent: false });
  assert.equal((await listAlerts())[0].eligible, false);
  assert.equal((await sendAlert(row)).status, 403);
  await Student.updateOne({ _id: ids.student }, { guardianConsent: true, guardianPhone: '' });
  assert.equal((await sendAlert(row)).status, 403);
  await Student.updateOne({ _id: ids.student }, { guardianPhone: '03001234567' });
  const alerts = require('../services/absenceAlerts');
  const attempt = await alerts.reserve(ids.teacher, row._id);
  await Student.updateOne({ _id: ids.student }, { assignedTeacher: ids.otherTeacher });
  await alerts.dispatch(attempt);
  assert.equal(calls, 0);
  assert.deepEqual(await listAlerts(), []);
  assert.equal((await Alert.findOne()).status, 'failed');
});

test('activity is admin-only, searchable and limited to changed fields and account identities', async () => {
  for (const role of ['teacher', 'student']) assert.equal((await request('/admin/activity', { role })).status, 403);
  const url = '/students/' + ids.student + '/status';
  for (const active of [false, false, true]) {
    assert.equal((await request(url, { role: 'admin', method: 'PATCH', body: { active } })).status, 200);
  }
  const query = path => request('/admin/activity' + path, { role: 'admin' });
  const { body } = await query('?category=Accounts&q=ma260901');
  assert.deepEqual(body.items.map(row => row.action), ['Account reactivated', 'Account deactivated']);
  assert.equal(body.items[0].actor.name, 'Test Admin');
  assert.doesNotMatch(JSON.stringify(body), /@|"0000000000"|phone|password|guardian/i);
  assert.equal((await query('?q=.*')).body.items.length, 0);
  assert.equal((await query('?category=Recovery')).body.items.length, 0);
  assert.equal((await query('?page=0')).status, 400);
  assert.equal((await query('?day=2026-02-30')).status, 400);
  await AuditLog.insertMany(Array.from({ length: 10 }, () => ({
    category: 'Accounts', action: 'Account updated', actor: { role: 'admin', id: ids.admin },
  })));
  assert.equal((await query('')).body.hasMore, true);
  assert.equal((await query('?category=Accounts&page=2')).body.items.length, 2);
  assert.equal((await query('?page=2')).body.items.length, Math.min(10, await AuditLog.countDocuments() - 10));
});

test('logout ends a session including refreshes while preserving independent logins', async () => {
  for (const role of ['admin', 'teacher', 'student']) {
    const refresh = token => request('/auth/refresh', { method: 'POST', token, body: {} });
    const renewed = await refresh(tokens[role]);
    assert.equal(renewed.status, 200);
    assert.equal((await request('/auth/logout', { method: 'POST', token: renewed.sessionToken, body: {} })).status, 204);
    assert.equal((await refresh(tokens[role])).status, 401);
    assert.equal((await refresh(renewed.sessionToken)).status, 401);
    assert.equal((await refresh(issueToken(users[role], role))).status, 200);
  }
});

test('an activity write failure rolls back the associated account change', async () => {
  const stub = mock.method(AuditLog.prototype, 'save', async () => { throw new Error('Test write failure'); });
  try {
    const response = await request('/teachers/' + ids.teacher, {
      role: 'admin', method: 'PUT', body: { batchName: 'New batch' },
    });
    assert.equal(response.status, 500);
    assert.equal((await Teacher.findById(ids.teacher)).batchName, 'A');
  } finally {
    stub.mock.restore();
  }
});

const postFee = (path, body, role = 'admin') => request('/fees/' + path, { role, method: 'POST', body });
const chargeBody = { year: 2026, month: 9, amount: '5000', dueDate: '2099-10-31' };
const installment = { amount: '3000', method: 'Cash', date: '2026-10-02' };

test('ledger partial payment, settlement, reversal and private student history stay consistent', async () => {
  const create = () => postFee('charges', { ...chargeBody, studentId: ids.student });
  const charge = await create();
  assert.equal(charge.status, 201);
  assert.equal(charge.body.state, 'Unpaid');
  assert.equal((await create()).status, 409);
  const path = charge.body.chargeId;
  const pay = (amount, role = 'teacher') => postFee(path + '/payments', { ...installment, requestId: crypto.randomUUID(), amount }, role);
  for (const amount of [0, -1, '1.001', '1e2', '5000.01', null]) assert.equal((await pay(amount)).status, 400);
  assert.equal((await pay(3000, 'student')).status, 403);
  assert.equal((await pay(3000, 'otherTeacher')).status, 403);
  const partial = await pay(3000);
  assert.equal(partial.status, 201);
  assert.equal(partial.body.state, 'Partly paid');
  assert.equal(partial.body.balancePaisa, 200000);
  assert.equal((await pay('2500')).status, 400);
  const dashboard = await request('/student/dashboard?month=10&year=2026', { role: 'student' });
  assert.equal(dashboard.body.fee.balance, 2000);
  const list = () => request('/fees?year=2026&month=9', { role: 'teacher' });
  const [row] = (await list()).body;
  assert.equal(row.entries[0].actor.name, 'Test Teacher');
  const reverse = reason => postFee(path + '/reversals', { paymentId: row.entries[0]._id, reason });
  assert.equal((await reverse('   ')).status, 400);
  const reversed = await reverse('Entered twice');
  assert.equal(reversed.body.balancePaisa, 500000);
  assert.equal((await reverse('Again')).status, 409);
  assert.equal((await pay('4999.99')).body.balancePaisa, 1);
  assert.equal((await pay('0.01', 'admin')).body.state, 'Paid');
  assert.equal((await pay('1')).status, 400);
  const mine = (await request('/me/fees', { role: 'student' })).body;
  const october = mine.find(row => row.year === 2026 && row.month === 9);
  assert.equal(october.entries.length, 4);
  assert.equal(october.entries[2].reversesId, october.entries[3]._id);
  assert.doesNotMatch(JSON.stringify(mine), /Entered twice|actor|feeExempt/);
  const otherLedger = (await request('/me/fees', { role: 'otherStudent' })).body;
  assert.ok(otherLedger.every(row => row.chargeId !== path && row.entries.length === 0));
  assert.equal((await request('/me/fees?studentId=' + ids.student, { role: 'otherStudent' })).status, 403);
  assert.equal((await request('/fees?month=9&year=2026', { role: 'student' })).status, 403);
  assert.equal(await AuditLog.countDocuments({ category: 'Fees', action: { $ne: 'Monthly fee issued' } }), 5);
});

test('ledger enforces scope, old paid months, exemptions, enrollment, overdue status and concurrent limits', async () => {
  const create = (studentId, role = 'teacher') => postFee('charges', { ...chargeBody, studentId, dueDate: '2026-10-01' }, role);
  assert.equal((await create(ids.otherStudent)).status, 404);
  assert.equal((await create(ids.futureStudent)).status, 400);
  assert.equal((await create(ids.otherStudent, 'otherTeacher')).status, 403);
  await FeePayment.create({ student: ids.otherStudent, teacher: ids.otherTeacher, month: 9, year: 2026, status: 'submitted' });
  assert.equal((await create(ids.otherStudent, 'admin')).status, 409);
  await Student.updateOne({ _id: ids.student }, { feeExempt: true, feeExemptFrom: new Date('2026-10-01') });
  assert.equal((await create(ids.student)).status, 409);
  await Student.updateOne({ _id: ids.student }, { feeExempt: false });
  const { body } = await create(ids.student);
  assert.equal(body.state, 'Overdue');
  const pay = () => postFee(body.chargeId + '/payments', { ...installment, requestId: crypto.randomUUID() });
  assert.deepEqual((await Promise.all([pay(), pay()])).map(r => r.status).sort(), [201, 400]);
  const payment = await Payment.findOne();
  const reverse = () => postFee(body.chargeId + '/reversals', { paymentId: payment._id, reason: 'Correction' });
  assert.deepEqual((await Promise.all([reverse(), reverse()])).map(r => r.status).sort(), [201, 409]);
  assert.equal((await FeeCharge.findById(body.chargeId)).paidPaisa, 0);
  assert.equal(await Payment.countDocuments(), 2);
});

test('batch generation verifies rates and ownership, freezes monthly charges and audits each student', async () => {
  const { month, year } = currentBillingPeriod();
  const student = { studentId: ids.student, amountPaisa: 500000 };
  const other = { studentId: ids.otherStudent, amountPaisa: 600000 };
  const generate = (items, role = 'admin') => postFee('generate', { items, month, year, dueDate: '2099-12-31' }, role);
  assert.equal((await generate([student, other], 'teacher')).status, 409);
  assert.equal((await generate([student, { ...other, amountPaisa: 1 }])).status, 409);
  assert.equal(await FeeCharge.countDocuments(), 0);
  assert.equal((await generate([student, other])).body.generated, 2);
  assert.equal((await generate([student])).status, 409);
  assert.equal(await AuditLog.countDocuments({ action: 'Charge added' }), 2);
  await Student.updateOne({ _id: ids.student }, { fees: 7200 });
  const list = (await request('/fees?year=' + year + '&month=' + month, { role: 'teacher' })).body;
  assert.equal(list.length, 1);
  assert.equal(list[0].amountPaisa, 500000);
  const pay = () => postFee(list[0].chargeId + '/payments',
    { ...installment, amount: '1000.25', requestId: '9f52227b-50fa-4fcb-808c-726ec23b7239' });
  assert.equal((await pay()).status, 201);
  assert.equal((await pay()).status, 409);
  const { metrics } = (await request('/teacher/dashboard', { role: 'teacher' })).body;
  assert.equal(metrics.feeReceived, 1000.25);
  assert.equal(metrics.feeRemaining, 3999.75);
  const stats = await request('/teacher/stats/class?year=' + year + '&month=' + month, { role: 'teacher' });
  assert.equal(stats.body[0].feeState, 'Partly paid');
});

test('a paid month stays paid across views when an earlier charge is overdue', async () => {
  const { month, year } = currentBillingPeriod();
  const prior = new Date(Date.UTC(year, month - 1, 1));
  const earlier = { month: prior.getUTCMonth(), year: prior.getUTCFullYear() };
  await Student.updateOne({ _id: ids.student }, { enrollmentDate: prior });
  await FeeCharge.create({ student: ids.student, ...earlier, amountPaisa: 500000,
    paidPaisa: 100000, dueDate: prior.toISOString().slice(0, 10) });
  await FeePayment.create({ student: ids.student, teacher: ids.teacher, month, year, status: 'submitted' });
  const query = '?month=' + month + '&year=' + year;
  const row = (await request('/fees' + query, { role: 'teacher' })).body[0];
  const { fee } = (await request('/student/dashboard', { role: 'student' })).body;
  const stats = (await request('/teacher/stats/class' + query, { role: 'teacher' })).body[0];
  assert.equal(stats.feeState, 'Paid');
  assert.equal(row.status, 'submitted');
  assert.equal(fee.status, 'PAID');
  for (const view of [row, fee]) {
    assert.equal(view.state, 'Paid');
    assert.equal(view.previousOverduePaisa, 400000);
    assert.equal(view.previousPaisa, 400000);
    assert.equal(view.totalPaisa, 400000);
  }
  const before = await request('/fees?month=' + earlier.month + '&year=' + earlier.year, { role: 'teacher' });
  assert.equal(before.body[0].state, 'Overdue');
});

test('recurring tuition starts at enrollment, skips paid periods and applies a collection oldest first', async () => {
  const { month, year } = currentBillingPeriod();
  const start = new Date(Date.UTC(year, month - 2, 1));
  const prior = new Date(Date.UTC(year, month - 1, 1));
  await Student.updateOne({ _id: ids.student }, { enrollmentDate: start });
  await FeePayment.create({ student: ids.student, teacher: ids.teacher,
    month: start.getUTCMonth(), year: start.getUTCFullYear(), status: 'submitted' });
  // The scheduler, never the GET handler, catches up old periods.
  const billing = require('../services/monthlyBilling');
  await Promise.all([billing.catchUp([users.student]), billing.catchUp([users.student])]);
  const roster = async () => (await request('/fees?month=' + month + '&year=' + year, { role: 'teacher' })).body[0];
  const [first, again] = await Promise.all([roster(), roster()]);
  assert.equal(first.totalPaisa, 1000000);
  assert.equal(again.previousPaisa, 500000);
  assert.equal(await FeeCharge.countDocuments({ student: ids.student }), 2);
  assert.equal(first.previous[0].month, prior.getUTCMonth());
  const body = { studentId: ids.student, year, month, ...installment, amount: '7000',
    requestId: 'a293c691-bf95-47a7-a035-68e8692a8903', allocations: [
      { chargeId: first.previous[0].chargeId, amountPaisa: 500000, balancePaisa: 500000 },
      { chargeId: first.chargeId, amountPaisa: 200000, balancePaisa: 500000 }] };
  assert.equal((await postFee('payments', body, 'otherTeacher')).status, 403);
  assert.equal((await postFee('payments', { ...body, amount: 7001 })).status, 409);
  assert.equal(await Payment.countDocuments(), 0);
  assert.equal((await postFee('payments', body, 'teacher')).status, 201);
  assert.equal((await postFee('payments', body)).status, 409);
  const updated = await roster();
  assert.equal(updated.previousPaisa, 0);
  assert.equal(updated.totalPaisa, 300000);
  assert.equal(updated.paidPaisa, 200000);
  const oldPayment = await Payment.findOne({ charge: first.previous[0].chargeId });
  assert.equal((await postFee(first.previous[0].chargeId + '/reversals',
    { paymentId: oldPayment._id, reason: 'Incorrect entry' })).status, 201);
  const dashboard = (await request('/student/dashboard', { role: 'student' })).body;
  assert.equal(dashboard.fee.previousPaisa, 500000);
  assert.equal(dashboard.fee.totalPaisa, 800000);
  assert.equal(dashboard.fee.state, 'Partly paid');
  assert.equal(dashboard.fee.previousOverduePaisa, 500000);
  assert.equal((await roster()).totalPaisa, 800000);
});

test('automatic billing preserves earlier rates, skips inactive or exempt months and stops at the current period', async () => {
  const billing = require('../services/monthlyBilling');
  const { month, year } = currentBillingPeriod();
  const start = new Date(Date.UTC(year, month - 2, 1));
  await Student.updateOne({ _id: ids.student }, { enrollmentDate: start });
  const [billingAdmin] = await Admin.insertMany([{ name: 'Billing Admin', email: 'billing@example.test', password: hash }]);
  const update = await request('/students/' + ids.student, { token: issueToken(billingAdmin, 'admin'), method: 'PUT', body: { fees: 7200 } });
  assert.equal(update.status, 200);
  const list = () => FeeCharge.find({ student: ids.student }).sort({ year: 1, month: 1 });
  assert.deepEqual((await list()).map(row => row.amountPaisa), [500000, 500000, 720000]);
  await Student.updateOne({ _id: ids.student }, { active: false });
  await billing.catchUp([users.student], billing.current() + 1);
  assert.equal((await list()).length, 3);
  await Student.updateOne({ _id: ids.student }, { active: true, feeExempt: true, feeExemptFrom: new Date(Date.UTC(year, month + 1, 1)) });
  await billing.catchUp([users.student], billing.current() + 2);
  assert.equal((await list()).length, 3);
  await billing.catchUp([users.futureStudent]);
  assert.equal(await FeeCharge.countDocuments({ student: ids.futureStudent }), 0);
});

test('payment history records one event per paid period', async () => {
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await request('/teacher/fee/pay', { role: 'teacher', method: 'POST',
      body: { studentId: String(ids.student), month: 9, year: 2026 } });
    assert.equal(response.status, 200);
  }
  const rows = await AuditLog.find({ category: 'Fees' });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].day, '2026-10');
  assert.equal(rows[0].actor.name, 'Test Teacher');
});

test('production sessions stay in secure cookies and writes require the portal header', async () => {
  const headers = { 'X-Forwarded-Proto': 'https', Origin: 'https://portal.example.test' };
  const body = { identifier: 'admin@example.test', role: 'admin', password: 'test-password-123' };
  const login = await request('/auth/login', { root: productionBase, method: 'POST', headers, body });
  assert.equal(login.status, 200);
  assert.equal(login.body.token, undefined);
  const raw = login.headers.get('set-cookie');
  assert.match(raw, /^__Host-academy=/);
  for (const attr of ['Path=/', 'HttpOnly', 'Secure', 'SameSite=Lax', 'Max-Age=7200']) {
    assert.ok(raw.split('; ').includes(attr));
  }
  const Cookie = raw.split(';')[0];
  for (const path of ['/auth/login', '/auth/logout', '/auth/refresh']) {
    const response = await fetch(productionBase + path, { method: 'POST', headers: { ...headers, Cookie } });
    assert.equal(response.status, 403);
  }
  const post = extra => request('/auth/logout', { method: 'POST', root: productionBase, headers: { ...headers, Cookie, ...extra } });
  assert.equal((await post({ Origin: 'https://untrusted.example.test' })).status, 403);
  const logout = await post({});
  assert.equal(logout.status, 204);
  assert.match(logout.headers.get('set-cookie'), /^__Host-academy=;.*Expires=Thu, 01 Jan 1970/);
  assert.equal((await post({})).status, 401);
});

test('fifth failure starts a full persistent lock even with automatic role lookup', async () => {
  const Attempt = require('../models/LoginAttempt');
  const key = Attempt.key('admin', 'admin@example.test');
  const now = Date.now();
  for (let i = 0; i < 4; i++) await Attempt.fail(key, now - 840000 + i);
  const body = { identifier: 'ADMIN@example.test', password: 'wrong' };
  assert.equal((await request('/auth/login', { method: 'POST', body })).status, 401);
  const retry = await request('/auth/login', { method: 'POST', root: productionBase,
    headers: { 'X-Forwarded-Proto': 'https', Origin: 'https://portal.example.test' }, body: { ...body, role: 'admin', password: 'test-password-123' } });
  assert.equal(retry.status, 429);
  assert.ok(Number(retry.headers.get('retry-after')) >= 895);
  // A fresh process has no access to the first API worker's in-memory counters.
  const worker = spawnSync(process.execPath, ['-e', `
    const db = require('mongoose');
    const Attempt = require('./models/LoginAttempt');
    db.connect(process.env.TEST_URI).then(async () => {
      const remaining = await Attempt.retryAfter(Attempt.key('admin', 'admin@example.test'));
      if (remaining <= 0) process.exitCode = 1;
    }).finally(() => db.disconnect());
  `], { cwd: path.resolve(__dirname, '..'), timeout: 15000,
    env: { ...process.env, TEST_URI: database.getUri(mongoose.connection.name) } });
  assert.equal(worker.status, 0, worker.stderr?.toString());
  const expiry = (await Attempt.findById(key)).expiresAt.getTime();
  await Attempt.fail(key, expiry - 5000);
  assert.equal(await Attempt.retryAfter(key, expiry - 1), 1);
  assert.equal(await Attempt.retryAfter(key, expiry), 0);
  await Attempt.fail(key, expiry);
  assert.equal((await Attempt.findById(key)).failures.length, 1);
});

test('every protected route enforces sign-in and the declared role matrix', async () => {
  const { routes } = require('../middleware/access');
  const protectedRoutes = routes.filter(r => r.roles);
  assert.equal(protectedRoutes.length, 56);
  for (const { method, path, roles } of protectedRoutes) {
    const route = path.replace(/:\w+/, String(ids.student));
    assert.equal((await request(route, { method })).status, 401, method + ' ' + path);
    for (const role of ['admin', 'teacher', 'student']) {
      if (!roles.includes(role)) {
        assert.equal((await request(route, { method, role })).status, 403, role + ' ' + method + ' ' + path);
      }
    }
  }
  assert.equal((await request('/unregistered', { role: 'admin' })).status, 404);
});

test('CSRF token needs its matching browser cookie and current session', async () => {
  const headers = { Cookie: 'academy=' + tokens.teacher, 'X-Portal-Request': '1' };
  await require('./csrf.cjs')(base, 'POST', headers);
  const send = values => fetch(base + '/auth/refresh', { method: 'POST', headers: values });
  const { ['X-CSRF-Token']: token, ...without } = headers;
  assert.ok(token);
  assert.equal((await send(without)).status, 403);
  assert.equal((await send({ ...headers, 'X-CSRF-Token': 'invalid' })).status, 403);
  assert.equal((await send({ ...headers, Cookie: 'academy=' + tokens.teacher })).status, 403);
  assert.equal((await send({ ...headers, Cookie: headers.Cookie.replace(tokens.teacher, tokens.admin) })).status, 403);
  assert.equal((await send(headers)).status, 200);
});

test('teacher materials and fee reads enforce current account scope on every screen', async () => {
  const own = await note();
  const other = await note('9th', ids.otherTeacher);
  assert.deepEqual((await request('/notes', { role: 'teacher' })).body.map(n => n._id), [String(own._id)]);
  assert.equal((await request('/notes/' + other._id + '/download', { role: 'teacher' })).status, 404);
  await Teacher.updateOne({ _id: ids.teacher }, { canRecordFees: false });
  const get = path => request(path, { role: 'teacher' });
  for (const path of ['/teacher/fee', '/fees']) assert.equal((await get(path + '?month=9&year=2026')).status, 403);
  const dashboard = await get('/teacher/dashboard');
  assert.deepEqual(Object.keys(dashboard.body.metrics), ['totalStudents']);
  const roster = await get('/teacher/stats/students');
  assert.deepEqual(Object.keys(roster.body[0]).sort(), ['_id', 'name', 'rollNumber', 'studentClass']);
  const overview = await get('/teacher/stats/overview?studentId=' + ids.student);
  const batch = await get('/teacher/stats/class?year=2026&month=9');
  for (const response of [overview, batch]) {
    assert.equal(response.status, 200);
    assert.doesNotMatch(JSON.stringify(response.body), /feeStatus|feeState/);
  }
});

test('new passwords enforce character and byte limits and hashes require explicit selection', async () => {
  for (const Model of [Admin, Student, Teacher]) assert.equal((await Model.findOne().lean()).password, undefined);
  for (const password of ['short77', 'a'.repeat(73), '界'.repeat(25)]) {
    assert.equal((await request('/admin/profile', { method: 'PUT', role: 'admin', body: { password } })).status, 400);
  }
});

test('reject extra fields before attendance writes, and fee reads leave billing unchanged', async () => {
  const record = { studentId: String(ids.student), status: 'present' };
  const body = { date: '2026-10-01', records: [record] };
  for (const input of [{ ...body, role: 'admin' }, { ...body, records: [{ ...record, ownerId: ids.teacher }] }]) {
    assert.equal((await request('/teacher/attendance', { method: 'POST', role: 'teacher', body: input })).status, 400);
  }
  assert.equal(await Attendance.countDocuments(), 0);
  assert.equal((await request('/students?surplus=1', { role: 'admin' })).status, 400);
  assert.equal((await request('/me/fees', { role: 'student' })).status, 200);
  assert.equal((await request('/fees?year=2026&month=10', { role: 'admin' })).status, 200);
  assert.equal(await FeeCharge.countDocuments(), 0);
  assert.equal(await AuditLog.countDocuments(), 0);
});

test('note uploads require a real PDF within 20 MiB and no provider call on rejection', async () => {
  const upload = bytes => request('/notes', { role: 'teacher', method: 'POST', body: multipart('note.pdf', bytes, noteFields) });
  assert.equal((await upload(Buffer.from('%PDF-1.7\ninvalid\n%%EOF'))).status, 400);
  assert.equal((await upload(Buffer.alloc(20 * 1024 * 1024 + 1))).status, 413);
  assert.equal(uploads.length, 0);
});

test('production forbids embedding and requires a trusted origin on writes', async () => {
  const headers = { 'X-Forwarded-Proto': 'https' };
  const health = await request('/health', { root: productionBase, headers });
  assert.match(health.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(health.headers.get('x-frame-options'), 'DENY');
  assert.equal(health.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.equal((await request('/auth/logout', { method: 'POST', root: productionBase, role: 'admin', headers })).status, 403);
});

test('student pages have a stable cap and account edits cannot record payments', async () => {
  await Student.insertMany(Array.from({ length: 99 }, (_, i) => ({
    name: 'Fixture ' + i, rollNumber: 'FIX-' + i, studentClass: '09', password: hash,
    assignedTeacher: ids.teacher, phone: '0000000000', fees: 500,
  })));
  const page = n => request('/students?page=' + n, { role: 'admin' });
  const first = await page(1), second = await page(2);
  assert.equal(first.body.length, 100);
  assert.equal(second.body.length, 2);
  assert.equal(new Set([...first.body, ...second.body].map(row => row._id)).size, 102);
  assert.equal((await page(0)).status, 400);
  for (const body of [{ feesPaid: 10 }, { phone: 'invalid' }, { role: 'admin' }, { enrollmentDate: '2026-01-01extra' }]) {
    assert.equal((await request('/students/' + ids.student, { method: 'PUT', role: 'admin', body })).status, 400);
  }
});

test('deployment validation refuses missing settings, demo credentials and insecure MongoDB options', () => {
  const check = require('../config/deployment');
  const origin = 'https://portal.example.test';
  const env = { ...process.env, CLIENT_URL: origin, CORS_ORIGINS: origin, EMAIL_FROM: 'portal@example.test',
    RESEND_API_KEY: 'fixture', SERVE_CLIENT: 'false', MONGODB_URI: 'mongodb+srv://db.example.test/school' };
  assert.deepEqual(check(env, [origin]), []);
  for (const change of [{ RESEND_API_KEY: '' }, { CLIENT_URL: 'http://portal.example.test' },
    { EMAIL_FROM: 'onboarding@resend.dev' }, { MONGODB_URI: env.MONGODB_URI + '?tls=false' },
    { TRUST_PROXY: 'true' }, { ALLOW_DEMO_SEED: 'true' }]) {
    assert.ok(check({ ...env, ...change }, [origin]).length);
  }
});

test('trusted proxy resolves the nearest untrusted client and ignores earlier forwarded addresses', () => {
  const app = createApp({ trustProxy: 'loopback' });
  const request = Object.create(app.request);
  request.connection = { remoteAddress: '127.0.0.1' };
  request.headers = { 'x-forwarded-for': '192.0.2.1, 198.51.100.4' };
  assert.equal(request.ip, '198.51.100.4');
  request.connection = { remoteAddress: '203.0.113.2' };
  assert.equal(request.ip, '203.0.113.2');
});

test('legacy public storage identifiers cannot be used for a new download grant', async () => {
  const legacy = await note('9th', ids.teacher, { publicId: 'legacy/sample.pdf' });
  assert.equal((await request('/notes/' + legacy._id + '/download', { role: 'student' })).status, 409);
});

test('an installment without a payment reference is rejected without changing the charge', async () => {
  const charge = await postFee('charges', { ...chargeBody, studentId: ids.student });
  const result = await postFee(charge.body.chargeId + '/payments', installment);
  assert.equal(result.status, 400);
  assert.equal(await Payment.countDocuments(), 0);
  assert.equal((await FeeCharge.findById(charge.body.chargeId)).paidPaisa, 0);
});

test('disposable restore rehearsal preserves attendance, billing and a private PDF reference', async () => {
  // Only synthetic records from this suite. No production URI, cloud credentials or provider access.
  const { BSON } = mongoose.mongo;
  const charge = await postFee('charges', { ...chargeBody, studentId: ids.student });
  const receipt = await postFee(charge.body.chargeId + '/payments', { ...installment, requestId: crypto.randomUUID() });
  assert.equal(receipt.status, 201);
  await Attendance.create({ student: ids.student, teacher: ids.teacher, date: new Date('2026-10-01'), status: 'present' });
  const material = await note();
  const models = [Student, Teacher, Attendance, Note, FeeCharge, Payment, AuditLog];
  const collections = {};
  for (const model of models) {
    collections[model.collection.name] = await model.collection.find({}).toArray();
  }
  const archive = BSON.serialize({ collections, files: [{ key: material.publicId, bytes: pdf }] });
  const restored = mongoose.connection.useDb('fixture_restore');
  const data = BSON.deserialize(archive, { promoteBuffers: true });
  for (const [collection, rows] of Object.entries(data.collections)) {
    assert.equal(await restored.collection(collection).countDocuments(), 0);
    await restored.collection(collection).insertMany(rows);
  }
  const get = (model, filter) => restored.collection(model.collection.name).findOne(filter);
  const entry = await get(Attendance, { student: ids.student });
  assert.equal(entry.status, 'present');
  assert.equal(String(entry.teacher), String(ids.teacher));
  const bill = await get(FeeCharge, { student: ids.student });
  assert.equal(bill.amountPaisa - bill.paidPaisa, 200000);
  assert.equal((await get(Payment, { charge: bill._id })).amountPaisa, 300000);
  const archivedNote = await get(Note, { _id: material._id });
  const bytes = data.files.find(file => file.key === archivedNote.publicId).bytes;
  assert.deepEqual(bytes, pdf);
  assert.equal((await require('pdf-lib').PDFDocument.load(bytes)).getPageCount(), 1);
});

test('local first-admin initialization is one-time, audited and never changes existing credentials', async () => {
  const firstAdmin = require('../scripts/first-admin');
  const settings = { name: 'First admin', email: 'first@example.test', password: 'fixture-password-123' };
  await assert.rejects(firstAdmin(settings), /already exists/);
  assert.equal(await Admin.countDocuments(), 1);
  // All accounts here are disposable fixtures in the isolated test replica set.
  await Admin.deleteOne({ _id: ids.admin });
  await assert.rejects(firstAdmin({ ...settings, password: 'short' }), /Invalid/);
  await firstAdmin(settings);
  await assert.rejects(firstAdmin({ ...settings, email: 'other@example.test' }), /already exists/);
  const admin = await Admin.findOne().select('+password');
  assert.ok(await admin.comparePassword(settings.password));
  assert.equal(await Admin.countDocuments(), 1);
  assert.equal(await AuditLog.countDocuments({ category: 'Accounts', 'target.id': admin._id }), 1);
});
