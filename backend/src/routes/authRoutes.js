import express from 'express';
import { register, login, refresh, logout, logoutAll } from '../controllers/authController.js';
import { authenticate } from '../middleware/authMiddleware.js';

const router = express.Router();

router.post('/register',   register);
router.post('/login',      login);
router.post('/refresh',    refresh);      // uses the httpOnly refresh cookie
router.post('/logout',     logout);
router.post('/logout-all', authenticate, logoutAll);

export default router;
