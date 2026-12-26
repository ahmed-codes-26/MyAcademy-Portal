const auth = require('./auth');
const { objectId } = require('./validation');
const roles = { A: 'admin', T: 'teacher', S: 'student' };

// No fallback route. Public exceptions and supported query keys are explicit.
const routes = [
  ['GET', '/health', 'public', 'health'],
  ['POST', '/auth/login', 'public', 'credentials'],
  ['POST', '/auth/forgot-password', 'public', 'assistance'],
  ['POST', '/auth/request-reset', 'public', 'email'],
  ['GET', '/auth/reset-status', 'public', 'receipt', 'role,requestId'],
  ['POST', '/auth/reset-password', 'public', 'reset'],
  ['POST', '/auth/verify-backup-code', 'public', 'code'],
  ['POST', '/auth/reset-with-code', 'public', 'ticket'],
  ['GET', '/auth/csrf', 'public', 'browser'],
  ['GET', '/auth/backup-codes', 'A', 'own'],
  ['POST', '/auth/backup-codes', 'A', 'own'],
  ['POST', '/auth/logout', 'ATS', 'own'],
  ['POST', '/auth/refresh', 'ATS', 'own'],
  ['PUT', '/auth/change-password', 'TS', 'own'],
  ['GET', '/admin/profile', 'ATS', 'own'],
  ['PUT', '/admin/profile', 'A', 'own'],
  ['POST', '/admin/profile/picture', 'A', 'picture'],
  ['GET', '/admin/activity', 'A', 'audit', 'category,q,day,page'],
  ['GET', '/admin/password-requests', 'A', 'requests', 'page'],
  ['PUT', '/admin/password-requests/:id/resolve', 'A', 'requests'],
  ['PUT', '/admin/password-requests/:id/reject', 'A', 'requests'],
  ['DELETE', '/admin/password-requests/:id', 'A', 'requests'],
  ['GET', '/students', 'A', 'academy', 'page'],
  ['POST', '/students', 'A', 'academy'],
  ['PUT', '/students/:id', 'A', 'academy'],
  ['DELETE', '/students/:id', 'A', 'academy'],
  ['PATCH', '/students/:id/status', 'A', 'academy'],
  ['GET', '/teachers', 'A', 'academy', 'page'],
  ['POST', '/teachers', 'A', 'academy'],
  ['PUT', '/teachers/:id', 'A', 'academy'],
  ['DELETE', '/teachers/:id', 'A', 'academy'],
  ['PATCH', '/teachers/:id/status', 'A', 'academy'],
  ['GET', '/student/dashboard', 'S', 'own', 'viewMode,month,year'],
  ['GET', '/me/fees', 'S', 'own'],
  ['GET', '/teacher/dashboard', 'T', 'roster'],
  ['GET', '/teacher/attendance', 'T', 'roster', 'date'],
  ['POST', '/teacher/attendance', 'T', 'roster'],
  ['DELETE', '/teacher/attendance', 'T', 'roster', 'date'],
  ['GET', '/teacher/attendance-dates', 'T', 'roster'],
  ['GET', '/teacher/attendance/alerts', 'T', 'consent', 'date'],
  ['POST', '/teacher/attendance/alerts', 'T', 'consent'],
  ['GET', '/teacher/stats/students', 'T', 'roster', 'page'],
  ['GET', '/teacher/stats/overview', 'T', 'roster', 'studentId,month,year'],
  ['GET', '/teacher/stats/class', 'T', 'roster', 'month,year,studentClass'],
  ['POST', '/teacher/whatsapp/status', 'T', 'own'],
  ['POST', '/teacher/whatsapp/connect', 'T', 'own'],
  ['POST', '/teacher/whatsapp/disconnect', 'T', 'own'],
  ['GET', '/teacher/fee', 'T', 'ledger', 'month,year,page'],
  ['POST', '/teacher/fee/pay', 'T', 'ledger'],
  ['GET', '/fees', 'AT', 'ledger', 'month,year,page'],
  ['POST', '/fees/generate', 'AT', 'ledger'],
  ['POST', '/fees/charges', 'AT', 'ledger'],
  ['POST', '/fees/payments', 'AT', 'ledger'],
  ['POST', '/fees/:chargeId/payments', 'AT', 'ledger'],
  ['POST', '/fees/:chargeId/reversals', 'AT', 'ledger'],
  ['GET', '/notes', 'TS', 'materials', 'includeArchived,page'],
  ['GET', '/notes/:id/download', 'TS', 'materials'],
  ['GET', '/notes/classes', 'T', 'roster'],
  ['POST', '/notes', 'T', 'upload'],
  ['PATCH', '/notes/:id/archive', 'T', 'own'],
  ['DELETE', '/notes/:id', 'T', 'own'],
  ['GET', '/test-notes', 'T', 'own', 'q,date,page'],
  ['POST', '/test-notes', 'T', 'own'],
  ['PUT', '/test-notes/:id', 'T', 'own'],
  ['DELETE', '/test-notes/:id', 'T', 'own'],
].map(([method, path, access, scope, query]) => ({
  method, path, scope, query: query?.split(',') || [],
  roles: access === 'public' ? null : [...access].map(key => roles[key]),
  pattern: new RegExp('^' + path.replace(/:\w+/g, '([^/]+)') + '/?$'),
}));

function enforce(req, res, next) {
  const method = req.method === 'HEAD' ? 'GET' : req.method;
  const route = routes.find(r => r.method === method && r.pattern.test(req.path));
  if (!route) return res.status(404).json({ message: 'Route not found.' });
  req.auditPath = route.path;
  function validate() {
    if (route.roles && !route.roles.includes(req.userRole) ||
        route.scope === 'ledger' && req.userRole === 'teacher' && !req.user.canRecordFees) {
      return res.status(403).json({ message: 'Permission required.' });
    }
    if (route.path === '/me/fees' && Object.keys(req.query).length) {
      return res.status(403).json({ message: 'Personal records only.' });
    }
    const empty = method === 'GET' || method === 'DELETE' || /logout|refresh|reject|whatsapp/.test(route.path);
    if (req.path.match(route.pattern).slice(1).some(id => !objectId(id)) ||
        Object.entries(req.query).some(([key, value]) => !route.query.includes(key) ||
          typeof value !== 'string' || value.length > 300) ||
        (empty && (Array.isArray(req.body) || Object.keys(req.body || {}).length))) {
      return res.status(400).json({ message: 'Invalid request fields.' });
    }
    if (route.query.includes('page') && !['audit', 'own'].includes(route.scope)) {
      const page = req.query.page ?? '1';
      if (!/^[1-9]\d{0,4}$/.test(page)) return res.status(400).json({ message: 'Invalid page.' });
      req.pageOptions = { skip: (Number(page) - 1) * 100, limit: 100 };
    }
    next();
  }
  if (!route.roles) return validate();
  return auth(req, res, validate);
}

module.exports = { routes, enforce };
