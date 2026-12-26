const { doubleCsrf } = require('csrf-csrf');
const { jwtSecret } = require('../config/security');
const { issueToken, absoluteSeconds, idleSeconds } = require('../utils/tokens');

function sessionPolicy(production) {
  const name = production ? '__Host-academy' : 'academy';
  const options = { httpOnly: true, secure: production, sameSite: 'lax', path: '/' };
  const csrf = doubleCsrf({
    getSecret: () => jwtSecret,
    getSessionIdentifier: req => req.sessionToken || 'anonymous',
    cookieName: name + '-csrf',
    cookieOptions: options,
  });
  return (req, res, next) => {
    // A custom header requires browser preflight. Only exact trusted origins pass CORS.
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) &&
        (req.get('X-Portal-Request') !== '1' || (production && !req.get('Origin')))) {
      return res.status(403).json({ message: 'Missing portal request header or origin.' });
    }
    req.sessionToken = typeof req.cookies[name] === 'string' ? req.cookies[name] : undefined;
    req.issueCsrf = () => csrf.generateCsrfToken(req, res);
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !csrf.validateRequest(req)) {
      return res.status(403).json({ message: 'Session changed. Reload and try again.' });
    }
    res.startSession = (user, role) => {
      const now = Math.floor(Date.now() / 1000);
      const started = req.sessionStarted ?? now;
      const seconds = Math.min(idleSeconds, started + absoluteSeconds - now);
      res.cookie(name, issueToken(user, role, req.sessionId, started),
        { ...options, maxAge: Math.max(0, seconds) * 1000 });
    };
    res.endSession = () => res.clearCookie(name, options);
    next();
  };
}

module.exports = sessionPolicy;
