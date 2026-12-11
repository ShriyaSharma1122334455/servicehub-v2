import express from 'express';
import { getProvider, getProvidersByService } from '../controllers/providerController.js';
import { notAvailable } from '../middleware/notAvailable.js';

const router = express.Router();

// All provider browse routes are PUBLIC
router.get('/by-service/:serviceId', getProvidersByService);  // providers offering a service (PostgreSQL)

// The plain list and search still use the old Supabase code. The search bar
// (docs/roadmap.md) replaces them on PostgreSQL.
router.get('/',       notAvailable);
router.get('/search', notAvailable);

// Single provider: still Supabase; moved to PostgreSQL with reviews.
router.get('/:id', getProvider);   // must be last — catches all IDs

export default router;
