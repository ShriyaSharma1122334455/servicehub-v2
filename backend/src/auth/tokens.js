import { createHash, randomBytes } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';

// ── Access tokens ─────────────────────────────────────────────────────────
// Short-lived JWTs sent as `Authorization: Bearer <token>`. They are not
// stored anywhere: the signature proves we issued them, so checking one needs
// no database call. Short lifetime = a leaked token is only useful briefly.

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
const ISSUER   = 'servicehub-api';
const AUDIENCE = 'servicehub-app';

let _secret = null;
function getSecret() {
  if (!_secret) {
    const secret = process.env.JWT_SECRET;
    if (!secret || secret.length < 32) {
      throw new Error('JWT_SECRET must be set and at least 32 characters long');
    }
    _secret = new TextEncoder().encode(secret);
  }
  return _secret;
}

export function signAccessToken(user) {
  return new SignJWT({ email: user.email, role: user.role })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(user.id)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${ACCESS_TOKEN_TTL_SECONDS}s`)
    .sign(getSecret());
}

// Throws if the token is expired, tampered with, or not one of ours.
// `algorithms` is pinned so a token can't pick a weaker algorithm (or none).
export async function verifyAccessToken(token) {
  const { payload } = await jwtVerify(token, getSecret(), {
    issuer: ISSUER,
    audience: AUDIENCE,
    algorithms: ['HS256'],
  });
  return { id: payload.sub, email: payload.email, role: payload.role };
}

// ── Refresh tokens ────────────────────────────────────────────────────────
// Long-lived random strings kept in an httpOnly cookie. Only their SHA-256
// hash is stored (sessions.refresh_token_hash), so a database leak doesn't
// leak usable tokens. They're random and long, so a fast hash is enough —
// unlike passwords, they can't be guessed from a dictionary.

export const REFRESH_TOKEN_TTL_DAYS = 30;

export const generateRefreshToken = () => randomBytes(32).toString('base64url');

export const hashToken = (token) => createHash('sha256').update(token).digest('hex');
