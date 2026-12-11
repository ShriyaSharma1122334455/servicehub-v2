import express from 'express';
import { listServices, getService } from '../controllers/serviceController.js';
import { authenticate, requireRole } from '../middleware/authMiddleware.js';
import { notAvailable } from '../middleware/notAvailable.js';
 
const router = express.Router();
 
// Public routes
router.get('/',    listServices);
router.get('/:id', getService);
 
// Provider-only writes: still the old Supabase code (it predates the shared
// catalog, where providers make offers instead of creating services).
router.post('/',      authenticate, requireRole('provider'), notAvailable);
router.put('/:id',    authenticate, requireRole('provider'), notAvailable);
router.delete('/:id', authenticate, requireRole('provider'), notAvailable);
 
export default router;