// Exercise the same cookie and header exchange as the browser, including anonymous writes.
module.exports = async function attachCsrf(base, method, headers) {
  if (method === 'GET') return;
  const response = await fetch(base + '/auth/csrf', { headers });
  if (!response.ok) return;
  headers['X-CSRF-Token'] = (await response.json()).csrfToken;
  headers.Cookie = [headers.Cookie, response.headers.get('set-cookie').split(';')[0]].filter(Boolean).join('; ');
};
