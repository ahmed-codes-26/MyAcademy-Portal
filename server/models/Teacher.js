const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const teacherSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Name is required'],
      trim: true,
    },
    phone: {
      type: String,
      required: [true, 'Phone number is required'],
      trim: true,
    },
    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      lowercase: true,
      trim: true,
    },
    subjects: { type: [{ type: String, enum: require('../../client/subjects.json') }], default: [] },
    canRecordFees: { type: Boolean, default: false },
    batchName: {
      type: String,
      required: [true, 'Batch name is required'],
      trim: true,
    },
    password: {
      type: String,
      required: [true, 'Password is required'],
      select: false,
      minlength: 8,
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

// Hash password before saving
teacherSchema.plugin(require('./recoveryFields'));
teacherSchema.pre('save', async function () {
  if (!this.isModified('password')) return;
  if (this.password.trim().length < 8 || Buffer.byteLength(this.password) > 72) throw new Error('Invalid password length.');
  const salt = await bcrypt.genSalt(12);
  this.password = await bcrypt.hash(this.password, salt);
});

// Compare password
teacherSchema.methods.comparePassword = async function (candidatePassword) {
  return typeof candidatePassword === 'string' && Buffer.byteLength(candidatePassword) <= 72 && bcrypt.compare(candidatePassword, this.password);
};

// Remove password from JSON
teacherSchema.methods.toJSON = function () {
  const obj = this.toObject();
  delete obj.password;
  return obj;
};

module.exports = mongoose.model('Teacher', teacherSchema);
