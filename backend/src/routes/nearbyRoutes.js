import express from 'express';
import { checkNearby, getNearby } from '../controllers/nearbyController.js';
import { nearbyLimits } from '../middleware/nearbyLimits.js';

const router = express.Router();

// Public: real businesses near a ZIP that aren't on ServiceHub (Google Maps).
router.get('/:serviceId', checkNearby, nearbyLimits, getNearby);

export default router;
