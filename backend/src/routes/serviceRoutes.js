import express from 'express';
import { listServices, getService } from '../controllers/serviceController.js';

// The catalog is read-only. Providers don't add services to it; they make
// offers on them with PUT /api/providers/me/services/:id.
const router = express.Router();

router.get('/',    listServices);
router.get('/:id', getService);

export default router;
