const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server');
const Admin = require('../models/Admin');
const Teacher = require('../models/Teacher');
const Student = require('../models/Student');
const PasswordRequest = require('../models/PasswordRequest');
const { issueToken } = require('../utils/tokens');
const createApp = require('../app');

let db, server, base, adminToken, teacher, student;
const temporaryPassword = 'temporary-test-only';
const initial = 'initial-test-only';
const requestPath = '/admin/password-requests';
async function call(path, body, token, method = body ? 'POST' : 'GET') {
  const headers = { 'Content-Type': 'application/json' };
  headers['X-Portal-Request'] = '1';
  if (token) headers.Cookie = 'academy=' + token;
  await require('./csrf.cjs')(base, method, headers);
  const response = await fetch(base + path, { method, headers, body: JSON.stringify(body) });
  return { status: response.status, data: await response.json(), sessionToken: response.headers.get('set-cookie')?.match(/^academy=([^;]+)/)?.[1] };
}

before(async () => {
  db = await MongoMemoryReplSet.create({ replSet: { count: 1 }, instanceOpts: [{ launchTimeout: 30000 }] });
  await mongoose.connect(db.getUri('assisted_recovery'));
  await Promise.all([Admin.init(), Student.init(), Teacher.init(), PasswordRequest.init()]);
  const details = { email: 'shared@example.test', password: initial, phone: '00000000000' };
  const admin = await Admin.create({ ...details, name: 'Admin' });
  adminToken = issueToken(admin, 'admin');
  teacher = await Teacher.create({ ...details, name: 'Teacher', batchName: 'Class' });
  student = await Student.create({ ...details, name: 'Student', studentClass: '09',
    assignedTeacher: teacher._id, rollNumber: 'TEST-01', fees: 2000 });
  server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = 'http://127.0.0.1:' + server.address().port + '/api';
}, { timeout: 120000 });

after(async () => {
  if (server) { server.closeAllConnections(); server.close(); }
  await mongoose.disconnect();
  if (db) await db.stop();
});

for (const role of ['teacher', 'student']) {
  test(role + ' recovery binds the correct user, resolves once and forces a new password', async () => {
    const account = role === 'teacher' ? teacher : student;
    const identifier = role === 'teacher' ? teacher.email : student.rollNumber;
    const old = issueToken(account, role);
    const ask = () => call('/auth/forgot-password', { identifier, role, message: 'Help please' });
    assert.equal((await ask()).status, 201);
    assert.equal((await ask()).status, 201);
    const requests = (await call(requestPath, undefined, adminToken)).data.filter(r => r.status === 'pending');
    assert.equal(requests.length, 1);
    const record = requests[0];
    assert.equal(record.accountId, String(account._id));
    assert.equal(record.role, role);
    const resolve = (token, verified) => call(requestPath + '/' + record._id + '/resolve',
      { temporaryPassword, verified }, token, 'PUT');
    assert.equal((await resolve(old, true)).status, 403);
    assert.equal((await resolve(adminToken, false)).status, 400);
    assert.equal((await resolve(adminToken, true)).status, 200);
    assert.equal((await resolve(adminToken, true)).status, 409);
    const saved = await PasswordRequest.findById(record._id);
    assert.equal(saved.status, 'resolved');
    assert.ok(saved.handledBy && saved.handledAt);
    assert.ok(!JSON.stringify(saved).includes(temporaryPassword));
    assert.equal((await call('/auth/refresh', {}, old)).status, 401);
    const login = newPassword => call('/auth/login', { role, identifier, password: temporaryPassword, newPassword });
    assert.deepEqual((await login()).data, { mustChangePassword: true });
    const updated = await account.constructor.findById(account._id).select('+password');
    assert.ok(updated.temporaryPasswordExpires > new Date());
    assert.equal((await call('/admin/profile', undefined, issueToken(updated, role))).status, 401);
    assert.equal((await login(temporaryPassword)).status, 400);
    const changed = await login('personal-test-only');
    assert.equal(changed.status, 200);
    assert.equal(changed.data.admin.role, role);
    assert.equal((await call('/admin/profile', undefined, changed.sessionToken)).status, 200);
    assert.equal((await login()).status, 401);
  });
}

test('a rejected request, a changed identifier and an expired password cannot grant access', async () => {
  const item = await PasswordRequest.create({ accountId: teacher._id, role: 'teacher', identifier: 'former@example.test' });
  const url = requestPath + '/' + item._id;
  assert.equal((await call(url + '/resolve', { verified: true, temporaryPassword }, adminToken, 'PUT')).status, 409);
  assert.equal((await call(url + '/reject', {}, adminToken, 'PUT')).status, 200);
  assert.equal((await PasswordRequest.findById(item._id)).status, 'rejected');
  assert.equal((await call('/teachers/' + teacher._id, { password: temporaryPassword }, adminToken, 'PUT')).status, 200);
  const login = () => call('/auth/login', { role: 'teacher', identifier: teacher.email, password: temporaryPassword });
  assert.deepEqual((await login()).data, { mustChangePassword: true });
  await Teacher.updateOne({ _id: teacher._id }, { temporaryPasswordExpires: new Date(0) });
  assert.equal((await login()).status, 401);
});

test('student delivery checks the saved address, commits once and handles Resend failure', async t => {
  const original = global.fetch;
  const messages = [];
  process.env.RESEND_API_KEY = 'test-only';
  t.after(() => { delete process.env.RESEND_API_KEY; });
  t.mock.method(global, 'fetch', async (url, options) => {
    if (url !== 'https://api.resend.com/emails') return original(url, options);
    messages.push(JSON.parse(options.body));
    return { ok: messages.length === 1, status: 503 };
  });
  const makeRequest = () => PasswordRequest.create({ accountId: student._id, role: 'student', identifier: student.rollNumber });
  const first = await makeRequest();
  const pending = (await call(requestPath, undefined, adminToken)).data.find(item => item._id === String(first._id));
  assert.equal(pending.studentEmail, student.email);
  const temp = 'demo<&>test123';
  const resolve = (record, expectedStudentEmail, value = temp) => call(requestPath + '/' + record._id + '/resolve',
    { verified: true, temporaryPassword: value, expectedStudentEmail }, adminToken, 'PUT');
  assert.equal((await resolve(first, 'different@example.test')).status, 409);
  assert.equal(messages.length, 0);
  assert.equal((await PasswordRequest.findById(first._id)).status, 'pending');
  const accepted = await resolve(first, pending.studentEmail);
  assert.equal(accepted.data.emailStatus, 'accepted');
  assert.ok(!JSON.stringify(accepted.data).includes(temp));
  assert.equal((await resolve(first, student.email)).status, 409);
  assert.equal(messages.length, 1);
  assert.deepEqual(messages[0].to, [student.email]);
  assert.ok(messages[0].text.includes(temp));
  assert.ok(messages[0].html.includes('demo&lt;&amp;&gt;test123'));
  assert.ok(!messages[0].subject.includes(temp));
  assert.ok(!messages[0].text.includes(student.rollNumber));
  const second = await makeRequest();
  const failed = await resolve(second, student.email, 'another-temp-123');
  assert.equal(failed.data.emailStatus, 'unconfirmed');
  const saved = await PasswordRequest.findById(second._id);
  assert.equal(saved.status, 'resolved');
  assert.equal(saved.emailStatus, 'unconfirmed');
  assert.ok(!JSON.stringify(saved).includes('another-temp-123'));
  assert.ok(await (await Student.findById(student._id).select('+password')).comparePassword('another-temp-123'));
});

test('deactivating a teacher transfers the active batch without rewriting past payments', async () => {
  const replacement = await Teacher.create({ name: 'New teacher', canRecordFees: true, email: 'new@example.test',
    batchName: 'Mixed', phone: '00000000000', password: initial });
  const owner = await Teacher.create({ name: 'Old teacher', email: 'old@example.test',
    batchName: 'Mixed', phone: '00000000000', password: initial });
  const pupil = await Student.create({ name: 'Pupil', rollNumber: 'PERMANENT-01', studentClass: '08',
    assignedTeacher: owner._id, enrollmentDate: new Date('2020-01-01'), phone: '00000000000', password: initial, fees: 500 });
  const FeePayment = require('../models/FeePayment');
  await FeePayment.create({ student: pupil._id, teacher: owner._id, month: 5, year: 2026, status: 'submitted' });
  const url = '/teachers/' + owner._id + '/status';
  const change = body => call(url, body, adminToken, 'PATCH');
  assert.equal((await change({ active: false })).status, 409);
  assert.equal((await change({ active: false, replacementTeacher: String(replacement._id) })).data.moved, 1);
  const updated = await Student.findById(pupil._id);
  assert.equal(String(updated.assignedTeacher), String(replacement._id));
  assert.equal(updated.rollNumber, pupil.rollNumber);
  assert.equal(String((await FeePayment.findOne({ student: pupil._id })).teacher), String(owner._id));
  const payments = await call('/teacher/fee?month=5&year=2026', undefined, issueToken(replacement, 'teacher'));
  assert.equal(payments.data[0].status, 'submitted');
  const token = issueToken(owner, 'teacher');
  assert.equal((await call('/teacher/dashboard', undefined, token)).status, 401);
  assert.equal((await change({ active: true })).status, 200);
  assert.equal((await call('/teacher/dashboard', undefined, token)).status, 401);
});
