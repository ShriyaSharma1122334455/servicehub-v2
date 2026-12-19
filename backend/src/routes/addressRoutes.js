import express from 'express';
import { listAddresses, deleteAddress } from '../controllers/addressController.js';
import { authenticate } from '../middleware/authMiddleware.js';

// A customer's saved addresses. They are saved from the booking form
// (POST /api/bookings with save_address), so there is no separate create here.
const router = express.Router();
router.use(authenticate);

router.get('/',       listAddresses);
router.delete('/:id', deleteAddress);

export default router;
