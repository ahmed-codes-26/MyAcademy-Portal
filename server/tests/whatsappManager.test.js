const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { setTimeout: sleep } = require('node:timers/promises');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
require('../utils/logger').logger.level = 'silent';

// Only the WhatsApp network boundary is faked; credential storage uses a disposable MongoDB.
const baileysPath = require.resolve('@whiskeysockets/baileys');
const baileys = require('@whiskeysockets/baileys');
const sockets = []; // { teacher, version, auth, sock }
const behaviours = new Map(); // registrationId is unknown up front, so behaviour is keyed by linked phone
let onNewLink = () => {};
require.cache[baileysPath] = { id: baileysPath, filename: baileysPath, loaded: true, exports: {
  ...baileys,
  fetchLatestWaWebVersion: async () => ({ version: [2, 3000, 42], isLatest: true }),
  default: ({ auth, version }) => {
    const sock = { ev: new EventEmitter(), user: auth.creds.me, ended: false,
      end() { this.ended = true; }, logout: async () => {} };
    const entry = { auth, version, sock };
    sockets.push(entry);
    setImmediate(() => (behaviours.get(auth.creds.me?.id) || onNewLink)(entry));
    return sock;
  },
} };
const manager = require('../utils/whatsappManager');
const WhatsAppSession = require('../models/WhatsAppSession');
const { encryptCredential } = require('../utils/credentialEncryption');

const emit = ({ sock }, update) => sock.ev.emit('connection.update', update);
const close = (entry, statusCode) => emit(entry, { connection: 'close', lastDisconnect: { error: { output: { statusCode } } } });
const saved = (teacher) => WhatsAppSession.countDocuments({ teacherId: teacher });
const attempts = (me) => sockets.filter(({ auth }) => auth.creds.me?.id === me).length;

async function linkedTeacher(phone, behaviour) {
  const teacher = new mongoose.Types.ObjectId();
  const me = `${phone}:1@s.whatsapp.net`;
  behaviours.set(me, behaviour);
  const creds = { ...baileys.initAuthCreds(), me: { id: me } };
  await WhatsAppSession.create({ teacherId: teacher,
    creds: encryptCredential(JSON.stringify(creds, baileys.BufferJSON.replacer)) });
  return { teacher, me };
}

async function until(check, limit = 10000) {
  const started = Date.now();
  while (!(await check())) {
    if (Date.now() - started > limit) assert.fail('Timed out waiting for the expected state.');
    await sleep(20);
  }
  return Date.now() - started;
}

let database;
before(async () => {
  database = await MongoMemoryServer.create({ instance: { dbName: 'myacademy_whatsapp_tests', launchTimeout: 30000 } });
  await mongoose.connect(database.getUri());
  await WhatsAppSession.init();
}, { timeout: 240000 });
after(async () => { await mongoose.disconnect(); await database?.stop(); });

// Scenarios use separate teachers and run together, so the real 8-second limit is waited for once.
test('WhatsApp session loading', { concurrency: true, timeout: 60000 }, async (t) => {
  await Promise.all([
    t.test('a working saved session connects with the live version and keeps its credentials', async () => {
      const { teacher, me } = await linkedTeacher('920001', (entry) => emit(entry, { connection: 'open' }));
      assert.equal(manager.getSessionStatus(teacher).status, 'connecting');
      await until(() => manager.getSessionStatus(teacher).status === 'connected');
      assert.equal(manager.getSessionStatus(teacher).phone, '920001');
      assert.deepEqual(sockets.find(({ auth }) => auth.creds.me?.id === me).version, [2, 3000, 42]);
      await sleep(manager.LOAD_LIMIT_MS + 500); // The limit must not fire after a successful load.
      assert.equal(manager.getSessionStatus(teacher).status, 'connected');
      assert.equal(await saved(teacher), 1);
    }),

    t.test('a session removed on the phone is deleted at once and never retried by status checks', async () => {
      const { teacher, me } = await linkedTeacher('920002', (entry) => close(entry, 401));
      manager.getSessionStatus(teacher);
      await until(() => manager.getSessionStatus(teacher).needsReconnect);
      await until(async () => (await saved(teacher)) === 0);
      await sleep(1500);
      const status = manager.getSessionStatus(teacher);
      assert.deepEqual([status.status, status.problem, attempts(me)], ['disconnected', 'expired', 1]);
    }),

    ...[['refuses every attempt', '920003', (entry) => close(entry, 405)], ['never answers', '920004', () => {}]]
      .map(([label, phone, behaviour]) => t.test(`credentials are deleted after 8 seconds when WhatsApp ${label}`, async () => {
        const { teacher, me } = await linkedTeacher(phone, behaviour);
        manager.getSessionStatus(teacher);
        await sleep(manager.LOAD_LIMIT_MS - 1000);
        assert.equal(manager.getSessionStatus(teacher).status, 'connecting');
        assert.equal(await saved(teacher), 1);
        const extra = await until(() => manager.getSessionStatus(teacher).needsReconnect);
        assert.ok(extra < 2000, `limit was exceeded by ${extra - 1000}ms`);
        await until(async () => (await saved(teacher)) === 0);
        assert.equal(manager.getSessionStatus(teacher).problem, 'expired');
        const before = attempts(me);
        await sleep(1500);
        assert.equal(attempts(me), before);
        assert.ok(sockets.filter(({ auth }) => auth.creds.me?.id === me).every(({ sock }) => sock.ended));
      })),

    t.test('unreadable credentials are also deleted instead of loading forever', async () => {
      const teacher = new mongoose.Types.ObjectId();
      await WhatsAppSession.create({ teacherId: teacher, creds: 'enc:v1:AAAA' });
      manager.getSessionStatus(teacher);
      await until(() => manager.getSessionStatus(teacher).needsReconnect);
      await until(async () => (await saved(teacher)) === 0);
    }),

    t.test('a short drop reconnects without losing the link', async () => {
      let opened = 0;
      const { teacher } = await linkedTeacher('920005', (entry) => {
        emit(entry, { connection: 'open' });
        if (!opened++) setTimeout(() => close(entry, 428), 50);
      });
      manager.getSessionStatus(teacher);
      await until(() => opened === 2 && manager.getSessionStatus(teacher).status === 'connected');
      assert.equal(await saved(teacher), 1);
    }),
  ]);
});

test('a linked socket applies direct message receipts to the correct alert', async () => {
  const Alert = require('../models/AbsenceAlert');
  const { teacher } = await linkedTeacher('920008', entry => emit(entry, { connection: 'open' }));
  manager.getSessionStatus(teacher);
  await until(() => manager.getSessionStatus(teacher).status === 'connected');
  const record = await Alert.create({ teacher, attendance: new mongoose.Types.ObjectId(), date: new Date(),
    providerId: 'A'.repeat(32) });
  const sock = manager.getWhatsAppSocket(teacher);
  const receipt = code => sock.ev.emit('messages.update', [{
    key: { fromMe: true, id: record.providerId }, update: { status: code },
  }]);
  receipt(baileys.proto.WebMessageInfo.Status.SERVER_ACK);
  await until(async () => (await Alert.findById(record._id)).status === 'sent');
  receipt(baileys.proto.WebMessageInfo.Status.DELIVERY_ACK);
  await until(async () => (await Alert.findById(record._id)).status === 'delivered');
  await manager.disconnectSession(teacher);
  assert.equal(manager.getWhatsAppSocket(teacher), null);
});

test('reconnecting shows a QR code, and scanning it saves a link that survives the restart', async () => {
  const { teacher } = await linkedTeacher('920006', (entry) => close(entry, 401));
  manager.getSessionStatus(teacher);
  await until(() => manager.getSessionStatus(teacher).needsReconnect);

  let fresh;
  onNewLink = (entry) => { fresh = entry; emit(entry, { qr: 'fixture-qr' }); };
  assert.equal(manager.connectSession(teacher).status, 'connecting');
  await until(() => manager.getSessionStatus(teacher).qrCode);
  const status = manager.getSessionStatus(teacher);
  assert.deepEqual([status.status, status.needsReconnect], ['disconnected', false]);
  assert.match(status.qrCode, /^data:image\/png;base64,/);

  // Scanning: Baileys stores the account, then WhatsApp requires an immediate restart (515).
  const me = '920007:1@s.whatsapp.net';
  behaviours.set(me, (entry) => emit(entry, { connection: 'open' }));
  fresh.auth.creds.me = { id: me };
  fresh.sock.ev.emit('creds.update', {});
  close(fresh, 515);
  await until(() => manager.getSessionStatus(teacher).status === 'connected');
  assert.equal(manager.getSessionStatus(teacher).phone, '920007');

  await manager.disconnectSession(teacher);
  assert.equal(await saved(teacher), 0);
});
