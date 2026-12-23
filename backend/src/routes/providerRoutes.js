import express from 'express';
import { getProvider, getProvidersByService } from '../controllers/providerController.js';

const router = express.Router();

// All provider browse routes are PUBLIC
router.get('/by-service/:serviceId', getProvidersByService);  // providers offering a service (PostgreSQL)

// Single provider profile (PostgreSQL, cached; cleared when a review is posted).
router.get('/:id', getProvider);   // must be last — catches all IDs

export default router;
