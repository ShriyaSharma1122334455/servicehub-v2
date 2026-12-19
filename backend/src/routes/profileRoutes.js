import express from 'express';
import { getMe, updateMe } from '../controllers/userController.js';
import { authenticate, requireRole } from '../middleware/authMiddleware.js';
import { notAvailable } from '../middleware/notAvailable.js';

const router = express.Router();

// Own profile — any authenticated role (PostgreSQL)
router.get('/me', authenticate, getMe);
router.put('/me', authenticate, updateMe);

// Not built: switching role and the admin user list.
router.put('/me/role', authenticate, notAvailable);
router.get('/:id',     authenticate, requireRole('admin'), notAvailable);
router.get('/',        authenticate, requireRole('admin'), notAvailable);

export default router;
