import rateLimit from 'express-rate-limit';
import { rateLimitStore } from './rateLimitStore.js';

// ── Limits for "Other businesses nearby" ──────────────────────────────────
// Every request that gets past these is one search at Google. 1,000 a month
// are free: 30 a day stays under that in every month (31 × 30 = 930).
//
// This is the friendly limit, with a clear message. The one that can't be
// passed is the daily quota in Google Cloud (docs/google-places.md): it still
// holds if Redis loses its counters.

const DAY_MS = 24 * 60 * 60 * 1000;
export const SEARCHES_PER_ADDRESS = 10;

const siteLimit = () => {
  const n = Number(process.env.NEARBY_SEARCHES_PER_DAY?.trim() || 30);
  return Number.isInteger(n) && n >= 0 ? n : 30;
};

export const limitReached = (req, res) => res.status(429).json({
  success: false, code: 'NEARBY_LIMIT', error: 'Today’s searches are used up. Please try again tomorrow.',
  center: req.nearby?.center,
});

const options = {
  windowMs:        DAY_MS,
  standardHeaders: false,
  legacyHeaders:   false,
  handler:         limitReached,
};

export const nearbyLimits = [
  // One visitor can't use up everybody's searches.
  rateLimit({ ...options, store: rateLimitStore('nearby'), limit: SEARCHES_PER_ADDRESS }),
  rateLimit({ ...options, store: rateLimitStore('nearby-site'), limit: siteLimit, keyGenerator: () => 'everyone' }),
];
