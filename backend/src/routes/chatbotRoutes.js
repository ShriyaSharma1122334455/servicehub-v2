import express from 'express';
import rateLimit from 'express-rate-limit';
import { postChatbotMessage, createComplaint } from '../controllers/chatbotController.js';
import { authenticate, requireRole } from '../middleware/authMiddleware.js';
import { rateLimitStore } from '../middleware/rateLimitStore.js';

// Every message is a paid-for (or free-tier-limited) model call, so cap them
// per account. Shared across instances through Redis.
const chatLimiter = rateLimit({
  store:           rateLimitStore('chatbot'),
  windowMs:        60 * 60 * 1000,   // 1 hour
  max:             30,
  keyGenerator:    (req) => req.user.id,
  standardHeaders: true,
  legacyHeaders:   false,
  message:         { success: false, error: "You've sent a lot of messages. Please try again in a little while." },
});

const complaintLimiter = rateLimit({
  store:           rateLimitStore('complaint'),
  windowMs:        60 * 60 * 1000,
  max:             5,
  keyGenerator:    (req) => req.user.id,
  standardHeaders: true,
  legacyHeaders:   false,
  message:         { success: false, error: 'Too many complaints at once. Please try again later.' },
});

// Mounted at /api/chatbot. Signed-in users only: answers use their own data.
export const chatbotRouter = express.Router();
chatbotRouter.post('/message', authenticate, chatLimiter, postChatbotMessage);

// Mounted at /api/complaints. Customers file them, after confirming a draft.
export const complaintRouter = express.Router();
complaintRouter.post('/', authenticate, requireRole('customer'), complaintLimiter, createComplaint);

export default chatbotRouter;
