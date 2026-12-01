import { verifyAccessToken } from '../auth/tokens.js';

// ── Token verification (swappable in tests) ───────────────────────────────
// Verifies our own signed JWTs locally — no database or network call. The
// role comes from the signed token, not from anything the client can edit.
let _verify = verifyAccessToken;

/** Replaces the token verifier. For use in Jest tests only. */
export const setAccessTokenVerifier   = (fn) => { _verify = fn; };
/** Restores the real verifier. For use in Jest tests only. */
export const resetAccessTokenVerifier = () => { _verify = verifyAccessToken; };

function readBearerToken(req) {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  return token || null;
}

// ── authenticate ──────────────────────────────────────────────────────────
// Requires a valid access token; sets req.user = { id, email, role }.
// An expired token returns code TOKEN_EXPIRED so the frontend knows to call
// POST /api/auth/refresh and retry, instead of logging the user out.
export const authenticate = async (req, res, next) => {
  const token = readBearerToken(req);
  if (!token) {
    return res.status(401).json({
      success: false,
      error:   'Unauthorized',
      message: 'Missing or malformed Authorization header. Expected: Bearer <token>',
    });
  }

  try {
    req.user = await _verify(token);
    return next();
  } catch (err) {
    const expired = err?.code === 'ERR_JWT_EXPIRED';
    return res.status(401).json({
      success: false,
      error:   'Unauthorized',
      code:    expired ? 'TOKEN_EXPIRED' : 'TOKEN_INVALID',
      message: expired ? 'Access token expired.' : 'Invalid token.',
    });
  }
};

// ── requireRole ───────────────────────────────────────────────────────────
export const requireRole = (...allowedRoles) => (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      error:   'Unauthorized',
      message: 'authenticate() must run before requireRole().',
    });
  }

  if (!allowedRoles.includes(req.user.role)) {
    return res.status(403).json({
      success: false,
      error:   'Forbidden',
      message: `Required role(s): ${allowedRoles.join(', ')}. Your role: ${req.user.role}.`,
    });
  }

  return next();
};

// ── optionalAuthenticate ──────────────────────────────────────────────────
// Sets req.user when a valid token is present; never blocks the request.
export const optionalAuthenticate = async (req, _res, next) => {
  const token = readBearerToken(req);
  if (token) {
    try {
      req.user = await _verify(token);
    } catch {
      // Invalid or expired token on an optional route: continue as a guest.
    }
  }
  return next();
};

export default {
  authenticate,
  requireRole,
  optionalAuthenticate,
  setAccessTokenVerifier,
  resetAccessTokenVerifier,
};
