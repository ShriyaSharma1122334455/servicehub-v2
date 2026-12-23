import express from 'express';
import { authenticate, requireRole } from '../middleware/authMiddleware.js';
import {
  getSetup, upsertOffer, replaceHours, updateArea, addTimeOff, deleteTimeOff,
} from '../controllers/providerSetupController.js';

// Mounted at /api/providers/me, before the public /api/providers routes (whose
// /:id would otherwise treat "me" as a provider id). Providers only.
const router = express.Router();
router.use(authenticate, requireRole('provider'));

router.get('/setup', getSetup);
router.put('/services/:serviceId', upsertOffer);
router.put('/hours', replaceHours);
router.put('/area', updateArea);
router.post('/time-off', addTimeOff);
router.delete('/time-off/:id', deleteTimeOff);

export default router;
