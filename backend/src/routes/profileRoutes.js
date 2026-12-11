import express from 'express';
import { getMe } from '../controllers/userController.js';
import { authenticate, requireRole } from '../middleware/authMiddleware.js';
import { notAvailable } from '../middleware/notAvailable.js';

const router = express.Router();

// Own profile — any authenticated role (PostgreSQL)
router.get('/me', authenticate, getMe);

// Still on the old Supabase code: editing the profile, switching role, and
// the admin user list. Not available until they're moved to PostgreSQL.
router.put('/me',      authenticate, notAvailable);
router.put('/me/role', authenticate, notAvailable);
router.get('/:id',     authenticate, requireRole('admin'), notAvailable);
router.get('/',        authenticate, requireRole('admin'), notAvailable);

export default router;
