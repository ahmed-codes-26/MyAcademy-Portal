const { reportError } = require('./logger');
const makeWASocket = require('@whiskeysockets/baileys').default;
const { DisconnectReason, Browsers, fetchLatestWaWebVersion } = require('@whiskeysockets/baileys');
const pino = require('pino');
const QRCode = require('qrcode');
const { useMongoDBAuthState } = require('./whatsappAuthHelper');
const WhatsAppSession = require('../models/WhatsAppSession');

// A connection (or a QR code) must be ready within this time, retries included. After that the
// saved credentials are deleted and the teacher is asked to reconnect.
const LOAD_LIMIT_MS = 8000;
const RETRY_DELAY_MS = 1000;
const VERSION_TIMEOUT_MS = 2500;
const VERSION_MAX_AGE_MS = 6 * 60 * 60 * 1000;

// In-memory state per teacher. `problem` is set when the teacher has to press Reconnect:
// 'expired' (saved link removed) or 'unreachable' (WhatsApp gave no QR code in time).
const sessions = new Map();

const getSession = (teacherId) => {
  const id = teacherId.toString();
  if (!sessions.has(id)) {
    sessions.set(id, { id, status: 'idle', attempt: 0, sock: null, creds: null, qrCode: null, phone: null,
      problem: null, deadline: null, retry: null, saving: null, wiping: null });
  }
  return sessions.get(id);
};

// Create a Pino logger locked to 'error' level to avoid terminal flooding
const baileysLogger = pino({ level: 'error',
  redact: ['creds', 'keys', 'qr', 'phone', 'token', '*.creds', '*.keys', '*.qr', '*.phone', '*.token'],
  serializers: { err: (error) => ({ type: error?.name,
    code: typeof error?.code === 'number' ? error.code : undefined }) },
});

// WhatsApp refuses outdated web versions with code 405, including the one bundled with Baileys
// once it ages. Use the live version, falling back to the last known or bundled one.
let knownVersion = null;
let versionCheckedAt = 0;
async function currentVersion() {
  if (knownVersion && Date.now() - versionCheckedAt < VERSION_MAX_AGE_MS) return knownVersion;
  const latest = await fetchLatestWaWebVersion({ signal: AbortSignal.timeout(VERSION_TIMEOUT_MS) });
  if (latest.isLatest) {
    knownVersion = latest.version;
    versionCheckedAt = Date.now();
  } else {
    reportError(latest.error, 'whatsapp_version_lookup_failed');
  }
  return knownVersion;
}

function clearTimers(session) {
  clearTimeout(session.deadline);
  clearTimeout(session.retry);
  session.deadline = null;
  session.retry = null;
}

// Drop the current socket. Raising `attempt` makes every late event from it be ignored.
function detachSocket(session) {
  const { sock } = session;
  session.attempt += 1;
  session.sock = null;
  session.creds = null;
  session.qrCode = null;
  session.phone = null;
  return sock;
}

function endSocket(sock) {
  if (!sock) return;
  try { sock.end(undefined); } catch { /* Already closed. */ }
}

// Stop, delete the saved credentials, and wait for the teacher to reconnect.
async function requireReconnect(session, problem) {
  clearTimers(session);
  endSocket(detachSocket(session));
  session.status = 'idle';
  session.problem = problem;
  const wiping = WhatsAppSession.deleteOne({ teacherId: session.id })
    .then(() => console.log(`WhatsApp credentials removed for teacher ${session.id} (${problem}).`))
    .catch((error) => reportError(error, 'failed_to_delete_session_record_for_teacher'));
  session.wiping = wiping;
  await wiping;
  if (session.wiping === wiping) session.wiping = null;
}

// One deadline covers the whole load; retries do not extend it.
function beginLoading(session) {
  session.status = 'connecting';
  session.problem = null;
  session.deadline ||= setTimeout(() => {
    // A teacher without a linked phone has nothing that could have expired.
    const problem = session.creds && !session.creds.me ? 'unreachable' : 'expired';
    console.log(`WhatsApp did not load within ${LOAD_LIMIT_MS / 1000}s for teacher ${session.id}.`);
    requireReconnect(session, problem);
  }, LOAD_LIMIT_MS);
}

function scheduleRetry(session, delay) {
  clearTimeout(session.retry);
  session.retry = setTimeout(() => {
    session.retry = null;
    openSocket(session);
  }, delay);
}

async function openSocket(session) {
  endSocket(detachSocket(session));
  const { attempt } = session;
  const isCurrent = () => session.attempt === attempt;

  try {
    // Finish pending writes first, so a new link is neither read half-saved nor deleted.
    await Promise.all([session.wiping, session.saving]);
    const [{ state, saveCreds }, version] = await Promise.all([useMongoDBAuthState(session.id), currentVersion()]);
    if (!isCurrent()) return;

    const sock = makeWASocket({
      ...(version ? { version } : {}),
      logger: baileysLogger,
      auth: state,
      browser: Browsers.ubuntu('Chrome'), // Stable browser signature
      syncFullHistory: false,
      markOnlineOnConnect: false,
      keepAliveIntervalMs: 30000,
      connectTimeoutMs: LOAD_LIMIT_MS,
      defaultQueryTimeoutMs: undefined,
    });
    session.sock = sock;
    session.creds = state.creds;

    sock.ev.on('messages.update', updates => {
      if (isCurrent()) require('../services/absenceAlerts').applyReceipts(session.id, updates)
        .catch(error => reportError(error, 'absence_receipt_error'));
    });
    sock.ev.on('creds.update', () => {
      if (isCurrent()) session.saving = Promise.resolve(session.saving).then(saveCreds);
    });
    sock.ev.on('connection.update', (update) => {
      if (isCurrent()) handleUpdate(session, isCurrent, update)
        .catch((error) => reportError(error, 'whatsapp_connection_update_failed'));
    });
  } catch (error) {
    reportError(error, 'failed_to_initialize_whatsapp_session_for_teacher');
    if (isCurrent()) scheduleRetry(session, RETRY_DELAY_MS); // The deadline ends this.
  }
}

async function handleUpdate(session, isCurrent, { connection, lastDisconnect, qr }) {
  if (qr) {
    const image = await QRCode.toDataURL(qr);
    if (!isCurrent()) return;
    clearTimers(session); // Scanning is up to the teacher, so it is not timed.
    session.qrCode = image;
    session.status = 'disconnected';
  }

  if (connection === 'open') {
    clearTimers(session);
    const jid = session.sock.user?.id || '';
    session.status = 'connected';
    session.qrCode = null;
    session.phone = jid.split(':')[0] || jid.split('@')[0];
    console.log(`WhatsApp session opened successfully for teacher ${session.id}`);
  }

  if (connection === 'close') {
    const code = lastDisconnect?.error?.output?.statusCode;
    console.log(`WhatsApp connection closed for teacher ${session.id}. Status code: ${code}`);

    if (code === DisconnectReason.loggedOut || code === DisconnectReason.forbidden) {
      await requireReconnect(session, 'expired');
      return;
    }
    if (session.qrCode && !session.creds.me) {
      // Nobody scanned the QR code. The next status check from an open page starts a new one.
      clearTimers(session);
      endSocket(detachSocket(session));
      session.status = 'idle';
      return;
    }
    if (code === 405) versionCheckedAt = 0;
    endSocket(detachSocket(session));
    beginLoading(session);
    // WhatsApp asks for an immediate restart right after a QR code is scanned.
    scheduleRetry(session, code === DisconnectReason.restartRequired ? 0 : RETRY_DELAY_MS);
  }
}

const describe = (session) => ({
  status: session.status === 'idle' ? 'disconnected' : session.status,
  qrCode: session.qrCode,
  phone: session.phone,
  needsReconnect: Boolean(session.problem),
  problem: session.problem,
});

/**
 * Start connecting, also after a failure. Does nothing while a connection or QR code is active.
 */
const connectSession = (teacherId) => {
  const session = getSession(teacherId);
  if (session.status === 'idle') {
    beginLoading(session);
    openSocket(session);
  }
  return describe(session);
};

/**
 * Get the status of a teacher's WhatsApp connection. Loads a saved session on first use, but
 * never restarts a failed one by itself: that is the teacher's decision.
 */
const getSessionStatus = (teacherId) => {
  const session = getSession(teacherId);
  return session.problem ? describe(session) : connectSession(teacherId);
};

/**
 * Safely disconnect WhatsApp, logout, and remove DB credentials
 */
const disconnectSession = async (teacherId) => {
  const session = getSession(teacherId);
  clearTimers(session);
  const sock = detachSocket(session);
  session.status = 'disconnected'; // Not idle yet: status checks must not reconnect meanwhile.
  session.problem = null;
  try {
    if (sock) {
      try { await sock.logout(); }
      catch (error) { reportError(error, 'error_logging_out_baileys_socket_for_teacher'); }
      endSocket(sock);
    }
    await session.saving;
    await WhatsAppSession.deleteOne({ teacherId: session.id });
    console.log(`WhatsApp credentials deleted and session cleaned up for teacher ${session.id}`);
  } finally {
    session.status = 'idle';
  }
};

/**
 * Get active Baileys socket for a teacher
 */
const getWhatsAppSocket = (teacherId) => {
  const session = sessions.get(teacherId.toString());
  return session?.status === 'connected' ? session.sock : null;
};

module.exports = {
  LOAD_LIMIT_MS,
  connectSession,
  getSessionStatus,
  disconnectSession,
  getWhatsAppSocket,
};
