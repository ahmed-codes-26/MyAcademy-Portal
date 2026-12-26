const { reportError } = require('../utils/logger');
const express = require('express');
const { body, validationResult } = require('express-validator');
const auth = require('../middleware/auth');
const Teacher = require('../models/Teacher');
const requireRole = require('../middleware/roles');
const { bodyFields, teacherFields, validateId } = require('../middleware/validation');

const audit = require('../utils/audit');
const router = express.Router();

// All routes require authentication
router.use(auth, requireRole('admin'));
router.param('id', validateId);

// GET /api/teachers — List all teachers
router.get('/', async (req, res) => {
  try {
    const teachers = await Teacher.find().sort({ createdAt: -1, _id: -1 }).setOptions(req.pageOptions);
    res.json(teachers);
  } catch (error) {
    reportError(error, 'get_teachers_error', req);
    res.status(500).json({ message: 'Server error.' });
  }
});

// POST /api/teachers — Create a teacher
router.post(
  '/',
  bodyFields(teacherFields),
  [
    body('name').trim().notEmpty().withMessage('Name is required'),
    body('phone').trim().notEmpty().withMessage('Phone number is required'),
    body('email').isEmail().withMessage('Valid email is required'),
    body('batchName').trim().notEmpty().withMessage('Batch name is required'),
    body('password').isLength({ min: 8 }).withMessage('Password must be at least 8 characters'),
  ],
  async (req, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ message: errors.array()[0].msg });
      }

      const { name, phone, email, batchName, password } = req.body;
      const teacher = new Teacher({ name, phone, email, batchName, password,
        subjects: req.body.subjects, canRecordFees: req.body.canRecordFees });

      await audit.saveAccount(req, teacher);
      res.status(201).json(teacher);
    } catch (error) {
      if (error.code === 11000) return res.status(409).json({ message: 'This teacher email is already registered.' });
      reportError(error, 'create_teacher_error', req);
      res.status(500).json({ message: 'Server error.' });
    }
  }
);

// PUT /api/teachers/:id — Update a teacher
router.put(
  '/:id',
  bodyFields(teacherFields),
  [
    body('name').optional().trim().notEmpty().withMessage('Name cannot be empty'),
    body('phone').optional().trim().notEmpty().withMessage('Phone cannot be empty'),
    body('email').optional().isEmail().withMessage('Valid email is required'),
    body('batchName').optional().trim().notEmpty().withMessage('Batch name cannot be empty'),
    body('password').optional().isLength({ min: 8 }).withMessage('Password must be at least 8 characters'),
  ],
  async (req, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ message: errors.array()[0].msg });
      }

      const teacher = await Teacher.findById(req.params.id);
      if (!teacher) {
        return res.status(404).json({ message: 'Teacher not found.' });
      }

      const { name, phone, email, batchName, password } = req.body;

      if (req.body.subjects !== undefined) teacher.subjects = req.body.subjects;
      if (req.body.canRecordFees !== undefined) teacher.canRecordFees = req.body.canRecordFees;
      if (name) teacher.name = name;
      if (phone) teacher.phone = phone;
      if (email) teacher.email = email;
      if (batchName) teacher.batchName = batchName;
      if (password) {
        teacher.password = password;
        teacher.temporaryPasswordExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);
      }

      await audit.saveAccount(req, teacher);

      res.json(teacher);
    } catch (error) {
      if (error.code === 11000) return res.status(409).json({ message: 'This teacher email is already registered.' });
      reportError(error, 'update_teacher_error', req);
      res.status(500).json({ message: 'Server error.' });
    }
  }
);

require('../utils/accountStatus')(router, Teacher);

module.exports = router;
