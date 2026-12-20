import express from 'express';
import { listServices, getService } from '../controllers/serviceController.js';
import { authenticate, requireRole } from '../middleware/authMiddleware.js';
import { notAvailable } from '../middleware/notAvailable.js';
 
const router = express.Router();
 
// Public routes
router.get('/',    listServices);
router.get('/:id', getService);
 
// Providers don't create catalog services; they make offers on them with
// PUT /api/providers/me/services/:id (providerSetupController.js). These old
// routes stay 501 until they're removed.
router.post('/',      authenticate, requireRole('provider'), notAvailable);
router.put('/:id',    authenticate, requireRole('provider'), notAvailable);
router.delete('/:id', authenticate, requireRole('provider'), notAvailable);
 
export default router;