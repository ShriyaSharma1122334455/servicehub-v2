/**
 * @fileoverview Tests for authMiddleware.js and auth/tokens.js using real
 * signed JWTs — no mocks, no database.
 */

import { SignJWT } from 'jose';
import express from 'express';
import request from 'supertest';

process.env.JWT_SECRET = 'test-secret-that-is-at-least-32-characters-long';

const { signAccessToken, verifyAccessToken } = await import('../auth/tokens.js');
const { authenticate, requireRole, optionalAuthenticate } = await import('../middleware/authMiddleware.js');

const CUSTOMER = { id: '01900000-0000-7000-8000-00000000c001', email: 'maya@test.dev', role: 'customer' };
const PROVIDER = { id: '01900000-0000-7000-8000-00000000b001', email: 'pat@test.dev',  role: 'provider' };

// A token signed like ours, with overrides (to forge expired / foreign tokens).
function forgeToken({ secret = process.env.JWT_SECRET, expiresAt = '15m', issuer = 'servicehub-api', role = 'admin' } = {}) {
  return new SignJWT({ email: 'x@test.dev', role })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(CUSTOMER.id)
    .setIssuer(issuer)
    .setAudience('servicehub-app')
    .setIssuedAt(Math.floor(Date.now() / 1000) - 3600)
    .setExpirationTime(expiresAt)
    .sign(new TextEncoder().encode(secret));
}

// Tiny app exposing the middleware.
const app = express();
app.get('/private',  authenticate, (req, res) => res.json({ user: req.user }));
app.get('/provider', authenticate, requireRole('provider'), (_req, res) => res.json({ ok: true }));
app.get('/optional', optionalAuthenticate, (req, res) => res.json({ user: req.user ?? null }));

const bearer = (token) => ({ Authorization: `Bearer ${token}` });

describe('access tokens', () => {
  it('round-trips id, email and role', async () => {
    const token = await signAccessToken(CUSTOMER);
    await expect(verifyAccessToken(token)).resolves.toEqual(CUSTOMER);
  });

  it('rejects a token signed with another secret', async () => {
    const token = await forgeToken({ secret: 'a-completely-different-secret-of-32-chars!!' });
    await expect(verifyAccessToken(token)).rejects.toThrow();
  });

  it('rejects a token from another issuer', async () => {
    const token = await forgeToken({ issuer: 'someone-else' });
    await expect(verifyAccessToken(token)).rejects.toThrow();
  });
});

describe('authenticate', () => {
  it('returns 401 without an Authorization header', async () => {
    const res = await request(app).get('/private');
    expect(res.statusCode).toBe(401);
  });

  it('returns 401 for a malformed header', async () => {
    const res = await request(app).get('/private').set('Authorization', 'Token abc');
    expect(res.statusCode).toBe(401);
  });

  it('sets req.user from a valid token', async () => {
    const res = await request(app).get('/private').set(bearer(await signAccessToken(CUSTOMER)));
    expect(res.statusCode).toBe(200);
    expect(res.body.user).toEqual(CUSTOMER);
  });

  it('returns TOKEN_EXPIRED for an expired token, so the client knows to refresh', async () => {
    const expired = await forgeToken({ expiresAt: Math.floor(Date.now() / 1000) - 60, role: 'customer' });
    const res = await request(app).get('/private').set(bearer(expired));
    expect(res.statusCode).toBe(401);
    expect(res.body.code).toBe('TOKEN_EXPIRED');
  });

  it('rejects a forged admin token signed with the wrong secret', async () => {
    const forged = await forgeToken({ secret: 'attacker-guessed-secret-that-is-32-chars' });
    const res = await request(app).get('/private').set(bearer(forged));
    expect(res.statusCode).toBe(401);
    expect(res.body.code).toBe('TOKEN_INVALID');
  });

  it('rejects a tampered token (role changed after signing)', async () => {
    const token = await signAccessToken(CUSTOMER);
    const [header, , signature] = token.split('.');
    const payload = Buffer.from(JSON.stringify({ ...CUSTOMER, sub: CUSTOMER.id, role: 'admin' })).toString('base64url');
    const res = await request(app).get('/private').set(bearer(`${header}.${payload}.${signature}`));
    expect(res.statusCode).toBe(401);
  });
});

describe('requireRole', () => {
  it('returns 403 for the wrong role', async () => {
    const res = await request(app).get('/provider').set(bearer(await signAccessToken(CUSTOMER)));
    expect(res.statusCode).toBe(403);
  });

  it('allows the right role', async () => {
    const res = await request(app).get('/provider').set(bearer(await signAccessToken(PROVIDER)));
    expect(res.statusCode).toBe(200);
  });
});

describe('optionalAuthenticate', () => {
  it('continues as a guest with no token', async () => {
    const res = await request(app).get('/optional');
    expect(res.statusCode).toBe(200);
    expect(res.body.user).toBeNull();
  });

  it('continues as a guest with an invalid token', async () => {
    const res = await request(app).get('/optional').set(bearer('not-a-token'));
    expect(res.statusCode).toBe(200);
    expect(res.body.user).toBeNull();
  });

  it('sets req.user with a valid token', async () => {
    const res = await request(app).get('/optional').set(bearer(await signAccessToken(PROVIDER)));
    expect(res.body.user).toEqual(PROVIDER);
  });
});
