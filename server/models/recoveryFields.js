// Keep the live digest on the account so redemption and the password update
// are one atomic write. Never use a TTL index on an account collection.
module.exports = function recoveryFields(schema) {
  schema.add({
    resetCompletedAt: { type: Date, select: false },
    resetRequestId: { type: String, select: false },
    resetDigest: { type: String, select: false },
    resetExpires: { type: Date, select: false },
  });
  schema.index({ resetRequestId: 1 }, { sparse: true });
  schema.index({ resetDigest: 1 }, { sparse: true });
  schema.pre('save', function () {
    if (!this.isNew && (this.isModified('password') || this.isModified('email'))) {
      this.resetRequestId = undefined;
      this.markModified('resetRequestId');
      this.resetDigest = undefined;
      this.resetExpires = undefined;
      this.markModified('resetDigest');
      this.markModified('resetExpires');
    }
  });
};
