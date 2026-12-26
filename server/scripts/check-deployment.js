const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '../.env'), quiet: true });

// Offline only. Report setting names, never credentials or connection strings.
const env = process.env;
const errors = [];
if (env.NODE_ENV !== 'production') errors.push('Set NODE_ENV to production.');
process.env.NODE_ENV = 'production';
try {
  const { allowedOrigins } = require('../config/security');
  errors.push(...require('../config/deployment')(env, allowedOrigins));
} catch {
  errors.push('Review JWT_SECRET, WHATSAPP_AUTH_KEY and HTTPS CORS_ORIGINS.');
}
if (errors.length) {
  errors.forEach(message => console.error(message));
  process.exitCode = 1;
} else {
  console.log('Offline settings check passed. Verify HTTPS, email delivery and backups separately.');
}
