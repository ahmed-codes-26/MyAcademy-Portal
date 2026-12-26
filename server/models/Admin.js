const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const adminSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Name is required'],
      trim: true,
    },
    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      lowercase: true,
      trim: true,
    },
    password: {
      type: String,
      required: [true, 'Password is required'],
      select: false,
      minlength: 8,
    },
    phone: {
      type: String,
      default: '',
      trim: true,
    },
    backupReset: {
      type: new mongoose.Schema({ digest: String, codeHash: String, expires: Date }, { _id: false }),
      select: false,
    },
    backupCodeHashes: { type: [String], select: false, default: undefined },
    profilePicture: {
      type: String,
      default: '',
    },
  },
  { timestamps: true }
);

// Hash password before saving (only when modified)
adminSchema.plugin(require('./recoveryFields'));
adminSchema.pre('save', async function () {
  if (!this.isModified('password')) return;
  if (!this.isNew) {
    this.backupReset = undefined;
    this.markModified('backupReset');
  }
  if (this.password.trim().length < 8 || Buffer.byteLength(this.password) > 72) throw new Error('Invalid password length.');
  const salt = await bcrypt.genSalt(12);
  this.password = await bcrypt.hash(this.password, salt);
});

// Compare candidate password with stored hash
adminSchema.methods.comparePassword = async function (candidatePassword) {
  return typeof candidatePassword === 'string' && Buffer.byteLength(candidatePassword) <= 72 && bcrypt.compare(candidatePassword, this.password);
};

// Remove password from JSON output
adminSchema.methods.toJSON = function () {
  const admin = this.toObject();
  delete admin.password;
  delete admin.backupCodeHashes;
  delete admin.backupReset;
  return admin;
};

module.exports = mongoose.model('Admin', adminSchema);
