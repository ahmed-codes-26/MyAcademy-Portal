const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const studentSchema = new mongoose.Schema(
  {
    rollNumber: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
    },
    name: {
      type: String,
      required: [true, 'Name is required'],
      trim: true,
    },
    studentClass: {
      type: String,
      required: [true, 'Class is required'],
      trim: true,
      validate: {
        validator: function (v) {
          return /^(?:0?[6-9]|1[0-2])$/.test(v);
        },
        message: 'Class must be between 6 and 12',
      },
    },
    assignedTeacher: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Teacher',
      required: [true, 'Assigned teacher is required'],
    },
    fees: {
      type: Number,
      required: [true, 'Fees amount is required'],
      min: [0, 'Fees cannot be negative'],
    },
    billedThrough: { type: Number, select: false },
    feeExempt: { type: Boolean, default: false, select: false },
    feeExemptFrom: { type: Date, default: null, select: false },
    feesPaid: {
      type: Number,
      default: 0,
      min: [0, 'Fees paid cannot be negative'],
      validate: {
        validator: function (v) {
          return v <= this.fees;
        },
        message: 'Fees paid cannot exceed total fees',
      },
    },
    guardianName: { type: String, select: false },
    guardianPhone: { type: String, select: false },
    guardianConsent: { type: Boolean, select: false },
    email: { type: String, trim: true, lowercase: true },
    phone: {
      type: String,
      required: [true, 'Phone number is required'],
      trim: true,
    },
    password: {
      type: String,
      required: [true, 'Password is required'],
      select: false,
      minlength: 8,
    },
    enrollmentDate: {
      type: Date,
      default: Date.now,
    },
    active: { type: Boolean, default: true },
    sessionVersion: { type: Number, default: 0 },
    temporaryPasswordExpires: Date,
    profilePicture: {
      type: String,
      default: '',
    },
  },
  { timestamps: true }
);

// Hash password and normalize enrollmentDate before saving
studentSchema.plugin(require('./recoveryFields'));
studentSchema.pre('save', async function () {
  if (this.enrollmentDate) {
    const d = new Date(this.enrollmentDate);
    d.setUTCHours(0, 0, 0, 0);
    this.enrollmentDate = d;
  }
  if (!this.isModified('password')) return;
  if (this.password.trim().length < 8 || Buffer.byteLength(this.password) > 72) throw new Error('Invalid password length.');
  const salt = await bcrypt.genSalt(12);
  this.password = await bcrypt.hash(this.password, salt);
});

// Compare password
studentSchema.methods.comparePassword = async function (candidatePassword) {
  return typeof candidatePassword === 'string' && Buffer.byteLength(candidatePassword) <= 72 && bcrypt.compare(candidatePassword, this.password);
};

// Remove password from JSON
studentSchema.methods.toJSON = function () {
  const obj = this.toObject();
  delete obj.password;
  delete obj.billedThrough;
  delete obj.feeExempt;
  delete obj.feeExemptFrom;
  return obj;
};

studentSchema.index({ assignedTeacher: 1, enrollmentDate: 1, name: 1 });
studentSchema.index({ assignedTeacher: 1, name: 1 });
studentSchema.index({ createdAt: -1 });
module.exports = mongoose.model('Student', studentSchema);
