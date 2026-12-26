const mongoose = require('mongoose');

const passwordRequestSchema = new mongoose.Schema(
  {
    role: { type: String, enum: ['teacher', 'student'] },
    accountId: mongoose.Schema.Types.ObjectId,
    accountName: String,
    handledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin' },
    handledAt: Date,
    emailStatus: { type: String, enum: ['pending', 'accepted', 'unconfirmed'] },
    identifier: {
      type: String,
      required: [true, 'Roll number or email is required'],
      trim: true,
    },
    message: {
      type: String,
      default: '',
      trim: true,
    },
    status: {
      type: String,
      enum: ['pending', 'resolved', 'rejected'],
      default: 'pending',
    },
  },
  { timestamps: true }
);

passwordRequestSchema.index({ role: 1, accountId: 1 }, {
  unique: true, partialFilterExpression: { status: 'pending', accountId: { $exists: true } },
});

module.exports = mongoose.model('PasswordRequest', passwordRequestSchema);
