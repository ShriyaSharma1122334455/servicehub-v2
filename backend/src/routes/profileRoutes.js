import express from 'express';
import { getMe, updateMe } from '../controllers/userController.js';
import { authenticate } from '../middleware/authMiddleware.js';

const router = express.Router();

// Own profile — any authenticated role (PostgreSQL)
router.get('/me', authenticate, getMe);
router.put('/me', authenticate, updateMe);

export default router;
