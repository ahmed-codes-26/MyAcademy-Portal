const express = require('express');
const auth = require('../middleware/auth');
const { bodyFields, objectId, text, dateOnly, integer } = require('../middleware/validation');
const { reportError } = require('../utils/logger');
const Student = require('../models/Student');
const { privateFeeFields } = require('../utils/feePolicy');
const fees = require('../services/fees');
const router = express.Router();

function handle(task, status = 200) {
  return async (req, res) => {
    try {
      const result = await task(req);
      res.status(status).json(result || { message: 'Fee already settled.' });
    } catch (err) {
      if (err.feeStatus) return res.status(err.feeStatus).json({ message: err.message });
      if (err.code === 11000) return res.status(409).json({ message: 'Already recorded. Refresh to see the latest balance.' });
      reportError(err, 'fee_ledger_error', req);
      res.status(500).json({ message: 'Could not confirm the fee record. Refresh before retrying.' });
    }
  };
}

const identity = { studentId: objectId, year: v => integer(v, 1000, 9999), month: v => integer(v, 0, 11) };
const amount = v => ['string', 'number'].includes(typeof v);
router.get('/me/fees', auth, (req, res, next) => {
  if (req.userRole !== 'student' || Object.keys(req.query).length) return res.status(403).json({ message: 'Personal records only.' });
  next();
}, handle(async req => fees.personalLedger(await Student.findById(req.userId, privateFeeFields))));
router.use('/fees', auth, (req, res, next) => {
  if (!['teacher', 'admin'].includes(req.userRole)) return res.status(403).json({ message: 'Staff access required.' });
  next();
});
router.get('/fees', handle(fees.roster));
router.post('/fees/generate', bodyFields({ year: identity.year, month: identity.month, dueDate: dateOnly, items: Array.isArray }),
  handle(fees.generate, 201));
router.post('/fees/charges', bodyFields({ ...identity, amount, dueDate: dateOnly }), handle(req => fees.write(req, 'charge'), 201));
router.post('/fees/payments', bodyFields({ ...identity, amount, date: dateOnly, method: text(32),
  requestId: text(36), allocations: Array.isArray }), handle(fees.collect, 201));
router.post('/fees/:chargeId/payments', bodyFields({ amount, date: dateOnly, method: text(32), requestId: text(36) }),
  handle(req => fees.write(req, 'pay'), 201));
router.post('/fees/:chargeId/reversals', bodyFields({ paymentId: objectId, reason: text(500) }),
  handle(req => fees.write(req, 'reverse'), 201));

module.exports = { router, list: handle(fees.roster), settle: [bodyFields(identity), handle(req => fees.write(req, 'settle'))] };
