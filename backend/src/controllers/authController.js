import { z } from 'zod';
import { query, withTransaction } from '../config/database.js';
import { hashPassword, verifyPassword, verifyAgainstDummy } from '../auth/passwords.js';
import { signAccessToken, ACCESS_TOKEN_TTL_SECONDS, REFRESH_TOKEN_TTL_DAYS } from '../auth/tokens.js';
import { createSession, rotateSession, revokeSession, revokeAllSessions } from '../auth/sessions.js';

// ── Refresh-token cookie ──────────────────────────────────────────────────
// httpOnly: page JavaScript can't read it, so an XSS bug can't steal it.
// path: only sent to /api/auth, not with every API call.
// In production the frontend and API live on different sites, which needs
// SameSite=None + Secure (HTTPS); locally Lax works over plain HTTP.
export const REFRESH_COOKIE = 'servicehub_refresh';
const isProduction = () => process.env.NODE_ENV === 'production';

const refreshCookieOptions = () => {
  const sameSite = process.env.COOKIE_SAMESITE || (isProduction() ? 'none' : 'lax');
  return {
    httpOnly: true,
    secure:   sameSite === 'none' || isProduction(),
    sameSite,
    path:     '/api/auth',
    maxAge:   REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
  };
};

const clearRefreshCookie = (res) => {
  const options = refreshCookieOptions();
  delete options.maxAge;   // clearCookie sets its own expiry
  res.clearCookie(REFRESH_COOKIE, options);
};

// ── Input validation ──────────────────────────────────────────────────────
// strictObject rejects unknown fields, so a client can't sneak in extras like
// role: "admin" or verification_status: "verified".
const passwordSchema = z.string().min(8, 'Password must be at least 8 characters')
  .max(128, 'Password must be at most 128 characters');

const registerSchema = z.strictObject({
  email:     z.email().max(254),
  password:  passwordSchema,
  full_name: z.string().trim().min(1).max(100),
  phone:     z.string().regex(/^\+[1-9][0-9]{7,14}$/, 'Phone must be in international format, e.g. +12015551234').optional(),
  role:      z.enum(['customer', 'provider']).default('customer'),
  provider:  z.strictObject({
    business_name: z.string().trim().min(2).max(120),
    description:   z.string().trim().max(2000).optional(),
    category_ids:  z.array(z.number().int().min(1).max(32767)).min(1).max(4),
  }).optional(),
}).refine((data) => data.role !== 'provider' || data.provider, {
  message: 'Provider accounts need a provider section (business_name, category_ids)',
  path: ['provider'],
});

const loginSchema = z.strictObject({
  email:    z.email().max(254),
  password: z.string().min(1).max(128),
});

const validationError = (res, error) => res.status(400).json({
  success: false,
  error:   'Invalid input',
  details: error.issues.map((issue) => ({ field: issue.path.join('.'), message: issue.message })),
});

// ── Helpers ───────────────────────────────────────────────────────────────
const publicUser = (u) => ({
  id:                  u.id,
  email:               u.email,
  full_name:           u.full_name,
  role:                u.role,
  verification_status: u.verification_status,
});

const clientInfo = (req) => ({ userAgent: req.get('user-agent'), ip: req.ip });

async function sendLoginResponse(res, status, user, refreshToken) {
  res.cookie(REFRESH_COOKIE, refreshToken, refreshCookieOptions());
  res.status(status).json({
    success: true,
    data: {
      user:        publicUser(user),
      accessToken: await signAccessToken(user),
      expiresIn:   ACCESS_TOKEN_TTL_SECONDS,
    },
  });
}

// ── POST /api/auth/register ───────────────────────────────────────────────
// Creates the user (and provider profile + trades for providers) and logs
// them in, all in one transaction: either everything is created or nothing.
export const register = async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) return validationError(res, parsed.error);
  const input = parsed.data;

  try {
    const passwordHash = await hashPassword(input.password);

    const { user, refreshToken } = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO users (email, password_hash, full_name, phone, role)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, email, full_name, role, verification_status`,
        [input.email, passwordHash, input.full_name, input.phone ?? null, input.role],
      );
      const newUser = rows[0];

      if (input.role === 'provider') {
        await client.query(
          'INSERT INTO providers (user_id, business_name, description) VALUES ($1, $2, $3)',
          [newUser.id, input.provider.business_name, input.provider.description ?? null],
        );
        await client.query(
          `INSERT INTO provider_categories (provider_id, category_id)
           SELECT $1, unnest($2::smallint[])
           ON CONFLICT DO NOTHING`,
          [newUser.id, input.provider.category_ids],
        );
      }

      const session = await createSession({ userId: newUser.id, ...clientInfo(req) }, client);
      return { user: newUser, refreshToken: session.refreshToken };
    });

    return sendLoginResponse(res, 201, user, refreshToken);
  } catch (err) {
    if (err.code === '23505') {   // unique_violation on users.email
      return res.status(409).json({ success: false, error: 'An account with this email already exists' });
    }
    if (err.code === '23503') {   // foreign_key_violation on category_id
      return res.status(400).json({ success: false, error: 'Unknown category in category_ids' });
    }
    console.error('register error:', err);
    return res.status(500).json({ success: false, error: 'Registration failed' });
  }
};

// ── POST /api/auth/login ──────────────────────────────────────────────────
// The same message for "no such email" and "wrong password", so the login
// form can't be used to discover which emails have accounts.
export const login = async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) return validationError(res, parsed.error);
  const { email, password } = parsed.data;

  try {
    const { rows } = await query(
      `SELECT id, email, password_hash, full_name, role, verification_status
         FROM users
        WHERE email = $1 AND deleted_at IS NULL`,
      [email],
    );
    const user = rows[0];

    const ok = user
      ? await verifyPassword(user.password_hash, password)
      : await verifyAgainstDummy(password);
    if (!ok) {
      return res.status(401).json({ success: false, error: 'Invalid email or password' });
    }

    const { refreshToken } = await createSession({ userId: user.id, ...clientInfo(req) });
    return sendLoginResponse(res, 200, user, refreshToken);
  } catch (err) {
    console.error('login error:', err);
    return res.status(500).json({ success: false, error: 'Login failed' });
  }
};

// ── POST /api/auth/refresh ────────────────────────────────────────────────
// Swaps the refresh cookie for a new one and returns a new access token.
export const refresh = async (req, res) => {
  const token = req.cookies?.[REFRESH_COOKIE];
  if (!token) {
    return res.status(401).json({ success: false, error: 'Not logged in' });
  }

  try {
    const result = await rotateSession(token, clientInfo(req));
    if (result.status !== 'ok') {
      clearRefreshCookie(res);
      return res.status(401).json({ success: false, error: 'Session expired. Please log in again.' });
    }

    res.cookie(REFRESH_COOKIE, result.refreshToken, refreshCookieOptions());
    return res.json({
      success: true,
      data: {
        accessToken: await signAccessToken(result.user),
        expiresIn:   ACCESS_TOKEN_TTL_SECONDS,
      },
    });
  } catch (err) {
    console.error('refresh error:', err);
    return res.status(500).json({ success: false, error: 'Could not refresh session' });
  }
};

// ── POST /api/auth/logout ─────────────────────────────────────────────────
// Ends this device's session. Always succeeds, even if already logged out.
export const logout = async (req, res) => {
  try {
    const token = req.cookies?.[REFRESH_COOKIE];
    if (token) await revokeSession(token, 'logout');
  } catch (err) {
    console.error('logout error:', err);
  }
  clearRefreshCookie(res);
  return res.json({ success: true });
};

// ── POST /api/auth/logout-all ─────────────────────────────────────────────
// Ends every session of the logged-in user (requires authenticate).
export const logoutAll = async (req, res) => {
  try {
    const revoked = await revokeAllSessions(req.user.id, 'logout_all');
    clearRefreshCookie(res);
    return res.json({ success: true, data: { sessionsRevoked: revoked } });
  } catch (err) {
    console.error('logoutAll error:', err);
    return res.status(500).json({ success: false, error: 'Could not log out of all devices' });
  }
};

export default { register, login, refresh, logout, logoutAll };
