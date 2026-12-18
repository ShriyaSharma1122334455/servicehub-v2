import express from 'express';
import { listNotifications, markAllRead } from '../controllers/notificationController.js';
import { authenticate } from '../middleware/authMiddleware.js';

const router = express.Router();

// Every route is for the signed-in user's own notifications.
router.get('/',      authenticate, listNotifications);
router.post('/read', authenticate, markAllRead);

export default router;
