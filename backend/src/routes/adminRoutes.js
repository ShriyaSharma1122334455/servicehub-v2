import express from 'express';
import { authenticate, requireRole } from '../middleware/authMiddleware.js';
import { listComplaints, updateComplaint } from '../controllers/adminComplaintsController.js';

// Admin-only tools. Admin accounts can't be created through sign-up (the
// register schema only allows customer and provider); they're made in the
// database.
const router = express.Router();
router.use(authenticate, requireRole('admin'));

router.get('/complaints', listComplaints);
router.patch('/complaints/:id', updateComplaint);

export default router;
