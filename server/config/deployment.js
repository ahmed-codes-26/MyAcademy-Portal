const path = require('node:path');
const fs = require('node:fs');

module.exports = function deploymentErrors(env, allowedOrigins) {
  const errors = [];
  for (const key of ['MONGODB_URI', 'WHATSAPP_AUTH_KEY', 'RESEND_API_KEY', 'EMAIL_FROM',
    'CLIENT_URL', 'CORS_ORIGINS', 'CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET']) {
    if (!env[key]?.trim()) errors.push('Missing ' + key);
  }
  if (env.ALLOW_DEMO_SEED === 'true') errors.push('Disable ALLOW_DEMO_SEED.');
  if (env.EMAIL_FROM && (!env.EMAIL_FROM.includes('@') || /@resend\.dev/i.test(env.EMAIL_FROM))) {
    errors.push('Set EMAIL_FROM to a sender on your verified domain.');
  }
  if (env.SERVE_CLIENT === 'true') {
    for (const file of ['index.html', 'portal.html', '404.html']) {
      if (!fs.existsSync(path.resolve(__dirname, '../../client/dist', file))) errors.push('Missing build file ' + file);
    }
  }
  if (env.CLIENT_URL && !allowedOrigins.includes(env.CLIENT_URL)) {
    errors.push('CLIENT_URL must match an exact HTTPS origin in CORS_ORIGINS.');
  }
  if (/^mongodb/i.test(env.MONGODB_URI || '') &&
      /[?&](?:(?:tls|ssl)=false|(?:tlsInsecure|tlsAllowInvalidCertificates|tlsAllowInvalidHostnames)=true)(?:&|$)/i.test(env.MONGODB_URI)) {
    errors.push('MongoDB TLS and certificate verification must be enabled.');
  }
  if (['true', '0.0.0.0/0', '::/0'].includes(env.TRUST_PROXY)) errors.push('Restrict TRUST_PROXY.');
  return errors;
};
