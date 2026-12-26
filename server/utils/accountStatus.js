const Student = require('../models/Student');
const Teacher = require('../models/Teacher');
const { bodyFields, objectId } = require('../middleware/validation');
const { reportError } = require('./logger');

const audit = require('./audit');
const active = { $ne: false };

module.exports = function registerStatus(router, Model) {
  const teacher = Model === Teacher;
  async function change(req, res) {
    const enabled = req.method === 'DELETE' ? false : req.body.active;
    if (typeof enabled !== 'boolean') return res.status(400).json({ message: 'Select an account status.' });
    const id = req.params.id;
    const replacement = req.body?.replacementTeacher;
    if (replacement && (!teacher || enabled || replacement.toLowerCase() === id.toLowerCase())) {
      return res.status(400).json({ message: 'Select another active teacher.' });
    }
    try {
      const update = async session => {
        const user = await Model.findById(id).session(session);
        if (!user) return { error: 'Account not found.', status: 404 };
        if ((user.active !== false) === enabled) return { moved: 0 };
        if (!teacher && enabled && !await Teacher.exists({ _id: user.assignedTeacher, active }).session(session)) {
          return { error: 'Assign an active teacher before reactivating this student.' };
        }
        let moved = 0;
        if (teacher && !enabled) {
          const roster = { assignedTeacher: id, active };
          if (await Student.exists(roster).session(session)) {
            if (!replacement || !await Teacher.exists({ _id: replacement, active }).session(session)) {
              return { error: 'Choose an active replacement teacher for this batch.' };
            }
            moved = (await Student.updateMany(roster, { $set: { assignedTeacher: replacement } }, { session })).modifiedCount;
          }
        }
        const statusFields = { active: enabled };
        if (!teacher) {
          const billing = require('../services/monthlyBilling');
          if (enabled) statusFields.billedThrough = billing.current() - 1;
          else await billing.accrue(await Student.findById(id, require('./feePolicy').privateFeeFields).session(session), session, billing.current() - 1);
        }
        await Model.updateOne({ _id: id }, {
          $set: statusFields, $inc: { sessionVersion: 1 },
          $unset: { resetDigest: 1, resetExpires: 1, resetRequestId: 1, resetCompletedAt: 1 },
        }, { session });
        await audit.record(audit.event(req, 'Accounts', enabled ? 'Account reactivated' : 'Account deactivated', {
          target: audit.identity(user, teacher ? 'teacher' : 'student'),
          ...(moved && { count: moved, replacement }),
        }), session);
        return { moved };
      };
      const result = await Teacher.db.transaction(update);
      if (result.error) return res.status(result.status || 409).json({ message: result.error });
      res.json({ active: enabled, moved: result.moved, message: enabled ? 'Account reactivated.' :
        result.moved ? 'Account deactivated. Students reassigned: ' + result.moved : 'Account deactivated.' });
    } catch (err) {
      reportError(err, 'account_status_error', req);
      res.status(500).json({ message: 'Could not change account status.' });
    }
  }
  router.patch('/:id/status', bodyFields({ active: value => typeof value === 'boolean', replacementTeacher: objectId }), change);
  // Existing clients must also preserve historical records.
  router.delete('/:id', change);
};
