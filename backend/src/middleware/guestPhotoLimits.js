import rateLimit from 'express-rate-limit';
import { rateLimitStore } from './rateLimitStore.js';
import { photoProblem } from '../controllers/assessmentController.js';

// ── Limits for the free photo check (no account) ──────────────────────────
// Every check is a paid call to an AI model, and anyone can reach this route,
// so a request has to get through these in order (cheapest first):
//
//   1. attempts    10 uploads per 15 minutes from one address
//   2. browser     one check a day, remembered in a cookie. Cookies can be
//                  cleared, so this is manners, not security
//   3. real photo  a bad file is refused before it uses up anything
//   4. address     3 checks a day from one IP address. More than one, because
//                  a home, an office or a phone network can share an address
//   5. whole site  GUEST_CHECKS_PER_DAY (100) for everyone together: the most
//                  the free check can ever cost us, whatever someone tries
//
// 4 gives the check back if it fails; 5 doesn't, because the AI call may
// already have been made. Counters are in Redis, shared by all instances.

const DAY_MS = 24 * 60 * 60 * 1000;
const COOKIE = 'guest_photo_check';
export const GUEST_CHECKS_PER_ADDRESS = 3;

const siteLimit = () => {
  const n = Number(process.env.GUEST_CHECKS_PER_DAY?.trim() || 100);
  return Number.isInteger(n) && n >= 0 ? n : 100;
};

const refuse = (code, error) => (_req, res) => res.status(429).json({ success: false, code, error });

const usedUp = refuse('GUEST_LIMIT',
  'You’ve used today’s free photo check. Create a free account to check more photos.');

const attempts = rateLimit({
  store:           rateLimitStore('guest-photo-attempts'),
  windowMs:        15 * 60 * 1000,
  limit:           10,
  standardHeaders: true,
  legacyHeaders:   false,
  handler:         refuse('GUEST_TOO_FAST', 'Too many tries. Please wait 15 minutes, or sign in.'),
});

function onePerBrowser(req, res, next) {
  if (req.cookies?.[COOKIE]) return usedUp(req, res);

  // Set the cookie only when the check worked. Headers can't be added after
  // the answer is sent, so step in just before it is.
  const json = res.json.bind(res);
  res.json = (body) => {
    if (body?.success) {
      res.cookie(COOKIE, '1', {
        maxAge:   DAY_MS,
        httpOnly: true,
        sameSite: 'lax',
        secure:   process.env.NODE_ENV === 'production',
        path:     '/api/assessments',
      });
    }
    return json(body);
  };
  return next();
}

async function realPhoto(req, res, next) {
  const problem = await photoProblem(req.file);
  return problem ? res.status(400).json({ success: false, error: problem }) : next();
}

const perAddress = rateLimit({
  store:              rateLimitStore('guest-photo'),
  windowMs:           DAY_MS,
  limit:              GUEST_CHECKS_PER_ADDRESS,
  skipFailedRequests: true,
  standardHeaders:    false,
  legacyHeaders:      false,
  handler:            usedUp,
});

const wholeSite = rateLimit({
  store:           rateLimitStore('guest-photo-site'),
  windowMs:        DAY_MS,
  limit:           siteLimit,
  keyGenerator:    () => 'everyone',
  standardHeaders: false,
  legacyHeaders:   false,
  handler:         refuse('GUEST_SITE_LIMIT',
    'Today’s free photo checks are all used up. Create a free account to check yours now.'),
});

/** Before the upload is read, and after it. */
export const beforeUpload = [attempts, onePerBrowser];
export const afterUpload = [realPhoto, perAddress, wholeSite];
