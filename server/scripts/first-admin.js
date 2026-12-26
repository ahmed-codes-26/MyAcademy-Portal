const mongoose = require('mongoose');
const Admin = require('../models/Admin');
const AuditLog = require('../models/AuditLog');
const { password: validPassword } = require('../middleware/validation');

// Deliberately separate from demo seeding. Never replace an existing account.
async function firstAdmin({ name, email, password }) {
  if (typeof name !== 'string' || !name.trim() || name.length > 120 ||
      typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      !validPassword(password)) throw new Error('Invalid first-admin settings.');
  await Admin.db.transaction(async session => {
    if (await Admin.exists({}).session(session)) throw new Error('Admin already exists.');
    // The fixed key serializes concurrent initializations even with different emails.
    await Admin.db.collection('initialization').insertOne({ _id: 'first-admin' }, { session });
    const account = new Admin({ name, email, password });
    await account.save({ session });
    await new AuditLog({ actor: { role: 'system', name: 'Local setup' }, category: 'Accounts',
      action: 'Account created', target: { role: 'admin', id: account._id, name: account.name } }).save({ session });
  });
}

if (require.main === module) {
  const env = process.env;
  mongoose.connect(env.MONGODB_URI, { serverSelectionTimeoutMS: 15000, tls: env.NODE_ENV === 'production' || undefined })
    .then(() => firstAdmin({ name: env.FIRST_ADMIN_NAME, email: env.FIRST_ADMIN_EMAIL, password: env.FIRST_ADMIN_PASSWORD }))
    .then(() => console.log('First administrator created.'))
    .catch(() => {
      console.error('Setup stopped. Check the database, existing administrator and first-admin settings.');
      process.exitCode = 1;
    })
    .finally(() => mongoose.disconnect());
}

module.exports = firstAdmin;
