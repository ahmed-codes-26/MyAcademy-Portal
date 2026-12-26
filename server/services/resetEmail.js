function settings() {
  const local = process.env.NODE_ENV !== 'production';
  const origin = new URL(process.env.CLIENT_URL || (local ? 'http://localhost:5173' : ''));
  if (origin.protocol !== 'https:' && !(local && origin.protocol === 'http:' &&
      ['localhost', '127.0.0.1'].includes(origin.hostname))) throw new Error('Invalid CLIENT_URL');
  const from = process.env.EMAIL_FROM || (local ? 'MyAcademy Portal <onboarding@resend.dev>' : '');
  if (!from || !process.env.RESEND_API_KEY) throw new Error('Email is not configured');
  return { origin: origin.origin, from };
}

async function sendReset({ to, role, rollNumber, token }) {
  const { origin, from } = settings();
  const url = new URL('/login', origin);
  url.searchParams.set('role', role);
  // Fragments stay out of HTTP request logs and referrers.
  url.hash = new URLSearchParams({ reset: token }).toString();
  const label = role === 'student' ? 'student ' + rollNumber : role;
  const safeLabel = label.replace(/[^a-zA-Z0-9 -]/g, '');
  const subject = 'Reset your MyAcademy password — ' + safeLabel;
  const description = 'Use this link within 30 minutes. It works once. If you did not request a reset, ignore this email.';
  return deliver({ from, to: [to], subject,
      text: subject + '\n\n' + description + '\n\n' + url.href,
      html: `<div style="font:16px/1.6 Arial,sans-serif;color:#182437;max-width:480px;margin:24px auto;padding:24px;border:1px solid #dde3eb;border-radius:16px">
        <strong>My<span style="color:#ad6100">Academy</span> Portal</strong>
        <h2>Reset your password</h2><p>Account: <b>${safeLabel}</b></p>
        <p>${description}</p><a href="${url.href}" style="display:inline-block;background:#fbbf24;color:#172033;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:bold">Reset password</a>
        ${origin.startsWith('http:') ? '<p>Open this link on the computer running the local portal.</p>' : ''}
      </div>`,
  });
}

async function sendTemporaryPassword({ to, temporaryPassword }) {
  const { origin, from } = settings();
  const url = new URL('/login?role=student', origin);
  const escaped = temporaryPassword.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
  const instructions = 'Your academy admin has issued a temporary password. Sign in with your student registration number within 24 hours, then choose a new password.';
  const help = 'Keep this password private. If you did not request it, contact your academy admin immediately.';
  return deliver({
    from, to: [to], subject: 'Your temporary MyAcademy student password',
    text: [instructions, 'Temporary password', temporaryPassword, url.href, help].join('\n\n'),
    html: `<div style="font:16px/1.6 Arial,sans-serif;color:#182437;max-width:480px;margin:24px auto;padding:24px;border:1px solid #dde3eb;border-radius:16px">
      <strong>My<span style="color:#ad6100">Academy</span> Portal</strong>
      <h2>Student account recovery</h2><p>${instructions}</p>
      <p>Temporary password</p>
      <pre style="white-space:pre-wrap;overflow-wrap:anywhere;background:#f1f5f9;padding:14px">${escaped}</pre>
      <a href="${url.href}" style="display:inline-block;background:#fbbf24;color:#172033;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:bold">Student sign in</a>
      <p>${help}</p>
      ${origin.startsWith('http:') ? '<p>Open this link on the computer running the local portal.</p>' : ''}
    </div>`,
  });
}

async function deliver(message) {
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
    headers: { Authorization: 'Bearer ' + process.env.RESEND_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(message),
  });
  if (!response.ok) throw new Error('Resend HTTP ' + response.status);
  if (process.env.NODE_ENV !== 'production') console.info('Reset email accepted by Resend');
}
module.exports = { settings, sendReset, sendTemporaryPassword };
