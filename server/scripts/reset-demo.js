const path = require('node:path');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
const connectDB = require('../config/db');
const Admin = require('../models/Admin');
const Teacher = require('../models/Teacher');
const Student = require('../models/Student');
const dbName = 'myacademy_reset_demo';

async function seed(email) {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email || '')) throw new Error('Provide the Resend test address');
  if (await Admin.exists({}) || await Teacher.exists({}) || await Student.exists({})) {
    throw new Error('Demo accounts already exist. Refusing to overwrite them.');
  }
  const data = name => ({ name, email, password: crypto.randomBytes(32).toString('hex'), phone: '00000000000' });
  await Promise.all([Admin.init(), Teacher.init(), Student.init()]);
  await mongoose.connection.transaction(async session => {
    await new Admin(data('Demo Admin')).save({ session });
    const teacher = await new Teacher({ ...data('Demo Teacher'), batchName: 'Demo' }).save({ session });
    for (const [index, name] of ['Sara', 'Ali', 'Zara'].entries()) {
      await new Student({ ...data('Demo ' + name), rollNumber: 'DEMO-0' + (index + 1),
        assignedTeacher: teacher._id, studentClass: '09', fees: 5000 }).save({ session });
    }
  });
  console.log('Demo accounts created. Use Forgot Password to set each initial password.');
}

async function run() {
  if (process.env.NODE_ENV === 'production' || !/test|dummy/i.test(new URL(process.env.MONGODB_URI).hostname)) {
    throw new Error('Requires a development test cluster');
  }
  await connectDB(dbName);
  if (mongoose.connection.name !== dbName) throw new Error('Unexpected database');
  if (process.argv[2] === '--seed') {
    await seed(process.argv[3]);
    console.log('Verified counts:', await Admin.countDocuments(), await Teacher.countDocuments(), await Student.countDocuments());
    await mongoose.disconnect();
    return;
  }
  process.env.CLIENT_URL = 'http://127.0.0.1:5187';
  process.env.EMAIL_FROM = 'MyAcademy Portal <onboarding@resend.dev>';
  process.env.SERVE_CLIENT = 'true';
  // Browsers send the page origin on module, stylesheet and font requests.
  const app = require('../app')({ allowedOrigins: [process.env.CLIENT_URL, 'http://localhost:5187'] });
  app.listen(5187, '127.0.0.1', () => console.log('Reset demo ready on http://127.0.0.1:5187/login'));
}
run().catch(async error => {
  console.error('Demo setup stopped:', error.name, error.code || (error.name === 'Error' ? error.message : ''));
  await mongoose.disconnect();
  process.exitCode = 1;
});
