import express from 'express';
import { search } from '../controllers/searchController.js';

const router = express.Router();

// Public — search offers by text with filters (see searchController.js).
router.get('/', search);

export default router;
