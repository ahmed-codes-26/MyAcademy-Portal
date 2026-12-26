const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { jwtSecret, jwtIssuer, jwtAudience } = require('../config/security');

function credentialVersion(user) {
  return crypto.createHmac('sha256', jwtSecret)
    .update(String(user._id) + ':' + user.password + (user.sessionVersion ? ':' + user.sessionVersion : '')).digest('hex');
}

const idleSeconds = 2 * 3600;
const absoluteSeconds = 12 * 3600;

function issueToken(user, role, sid = crypto.randomUUID(), started = Math.floor(Date.now() / 1000)) {
  const exp = Math.min(started + absoluteSeconds, Math.floor(Date.now() / 1000) + idleSeconds);
  return jwt.sign({ id: user._id.toString(), role, sid, started, exp, credentialVersion: credentialVersion(user) },
    jwtSecret, { algorithm: 'HS256', jwtid: crypto.randomUUID(), issuer: jwtIssuer, audience: jwtAudience });
}

function matchesCredentials(user, version) {
  if (typeof version !== 'string' || !/^[a-f0-9]{64}$/.test(version)) return false;
  return crypto.timingSafeEqual(Buffer.from(version, 'hex'), Buffer.from(credentialVersion(user), 'hex'));
}

module.exports = { issueToken, matchesCredentials, idleSeconds, absoluteSeconds };
