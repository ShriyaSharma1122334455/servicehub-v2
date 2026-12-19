import express from 'express';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import {
  createBooking, estimateBooking, listBookings, getBooking,
  acceptBooking, rejectBooking, completeBooking, cancelBooking, onTheWayBooking, startBooking,
} from '../controllers/bookingController.js';
import { uploadBookingPhoto, getBookingPhoto } from '../controllers/bookingPhotoController.js';
import { authenticate, requireRole } from '../middleware/authMiddleware.js';
import { rateLimitStore } from '../middleware/rateLimitStore.js';
import { MAX_PHOTO_BYTES } from '../services/photoStore.js';

// One photo per booking; kept in memory only until it's saved.
const photoUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_PHOTO_BYTES, files: 1 } });

// Each photo means an AI call later, so cap uploads per person.
const photoLimiter = rateLimit({
  store:           rateLimitStore('booking-photo'),
  windowMs:        60 * 60 * 1000,   // 1 hour
  max:             20,
  keyGenerator:    (req) => req.user.id,   // per account (they're signed in)
  standardHeaders: true,
  legacyHeaders:   false,
  message:         { success: false, error: 'Too many photo uploads. Try again later.' },
});

// multer's "file too large" → 413 instead of a 500.
const acceptPhoto = (req, res, next) => photoUpload.single('photo')(req, res, (err) => {
  if (err?.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ success: false, error: 'Photo is too large (max 5 MB).' });
  }
  if (err) return res.status(400).json({ success: false, error: 'Invalid upload.' });
  return next();
});

const router = express.Router();

// All booking routes require authentication
router.use(authenticate);

router.get('/',               listBookings);
router.get('/:id',            getBooking);
router.get('/:id/photo',      getBookingPhoto);   // customer or provider of the booking
router.post('/:id/photo',     requireRole('customer'), photoLimiter, acceptPhoto, uploadBookingPhoto);
router.post('/estimate',      requireRole('customer'), estimateBooking);   // price before booking
router.post('/',              requireRole('customer'), createBooking);
router.put('/:id/accept',     requireRole('provider'), acceptBooking);
router.put('/:id/reject',     requireRole('provider'), rejectBooking);
router.put('/:id/on-the-way', requireRole('provider'), onTheWayBooking);
router.put('/:id/start',      requireRole('provider'), startBooking);
router.put('/:id/complete',   requireRole('provider'), completeBooking);
router.put('/:id/cancel',     cancelBooking);   // customer or provider of the booking

export default router;
