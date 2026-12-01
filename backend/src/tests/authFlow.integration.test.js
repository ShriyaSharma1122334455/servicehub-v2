/**
 * @fileoverview End-to-end auth flow against a real PostgreSQL database:
 * register → /me → login → refresh (rotation) → stolen-token reuse → logout.
 *
 * Needs the Docker database: `docker compose up -d postgres` and
 * `npm run db:migrate`. Skipped when DATABASE_URL isn't set. Test users use
 * the authflow.*@example.com addresses and are deleted before and after.
 */

import dotenv from 'dotenv';
dotenv.config();

process.env.PORT = '0';   // don't clash with a dev server already on :3000

const describeIfDb = process.env.DATABASE_URL ? describe : describe.skip;

const { default: app } = process.env.DATABASE_URL ? await import('../server.js') : { default: null };
const { query, closePool } = await import('../config/database.js');
const { default: request } = await import('supertest');

const PASSWORD = 'correct-horse-battery';
const CUSTOMER_EMAIL = 'authflow.customer@example.com';
const PROVIDER_EMAIL = 'authflow.provider@example.com';

const cleanUp = () => query("DELETE FROM users WHERE email LIKE 'authflow.%@example.com'");

// "servicehub_refresh=abc; Path=/api/auth; HttpOnly; ..." → "servicehub_refresh=abc"
const refreshCookieOf = (res) =>
  (res.headers['set-cookie'] ?? [])
    .find((c) => c.startsWith('servicehub_refresh='))
    ?.split(';')[0];

describeIfDb('auth flow (real database)', () => {
  beforeAll(cleanUp);
  afterAll(async () => {
    await cleanUp();
    await closePool();
  });

  let customerCookie;

  it('registers a customer, returns an access token and an httpOnly refresh cookie', async () => {
    const res = await request(app).post('/api/auth/register').send({
      email: CUSTOMER_EMAIL, password: PASSWORD, full_name: 'Auth Flow Customer',
    });

    expect(res.statusCode).toBe(201);
    expect(res.body.data.user).toMatchObject({ email: CUSTOMER_EMAIL, role: 'customer' });
    expect(res.body.data.accessToken).toEqual(expect.any(String));

    const raw = res.headers['set-cookie'].find((c) => c.startsWith('servicehub_refresh='));
    expect(raw).toMatch(/HttpOnly/i);
    expect(raw).toMatch(/Path=\/api\/auth/);
    customerCookie = refreshCookieOf(res);

    const me = await request(app).get('/api/users/me')
      .set('Authorization', `Bearer ${res.body.data.accessToken}`);
    expect(me.statusCode).toBe(200);
    expect(me.body.data).toMatchObject({ type: 'user', email: CUSTOMER_EMAIL, role: 'customer' });
  });

  it('stores the password as an argon2id hash, never in plain text', async () => {
    const { rows } = await query('SELECT password_hash FROM users WHERE email = $1', [CUSTOMER_EMAIL]);
    expect(rows[0].password_hash).toMatch(/^\$argon2id\$/);
    expect(rows[0].password_hash).not.toContain(PASSWORD);
  });

  it('rejects the same email again, regardless of case (409)', async () => {
    const res = await request(app).post('/api/auth/register').send({
      email: CUSTOMER_EMAIL.toUpperCase(), password: PASSWORD, full_name: 'Duplicate',
    });
    expect(res.statusCode).toBe(409);
  });

  it('refuses to create an admin through registration (400)', async () => {
    const res = await request(app).post('/api/auth/register').send({
      email: 'authflow.admin@example.com', password: PASSWORD, full_name: 'Sneaky', role: 'admin',
    });
    expect(res.statusCode).toBe(400);
  });

  it('registers a provider with business details and trades in one step', async () => {
    const res = await request(app).post('/api/auth/register').send({
      email: PROVIDER_EMAIL, password: PASSWORD, full_name: 'Auth Flow Provider', role: 'provider',
      provider: { business_name: 'Flow Plumbing & Electric', category_ids: [1, 2] },
    });
    expect(res.statusCode).toBe(201);

    const me = await request(app).get('/api/users/me')
      .set('Authorization', `Bearer ${res.body.data.accessToken}`);
    expect(me.body.data).toMatchObject({
      type: 'provider',
      business_name: 'Flow Plumbing & Electric',
      service_categories: [{ category_id: 1 }, { category_id: 2 }],
      profile_incomplete: false,
    });
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    const wrongPassword = await request(app).post('/api/auth/login')
      .send({ email: CUSTOMER_EMAIL, password: 'not-the-password' });
    const unknownEmail = await request(app).post('/api/auth/login')
      .send({ email: 'authflow.nobody@example.com', password: PASSWORD });

    expect(wrongPassword.statusCode).toBe(401);
    expect(unknownEmail.statusCode).toBe(401);
    expect(wrongPassword.body).toEqual(unknownEmail.body);
  });

  it('logs in with any letter case in the email', async () => {
    const res = await request(app).post('/api/auth/login')
      .send({ email: 'AuthFlow.Customer@Example.com', password: PASSWORD });
    expect(res.statusCode).toBe(200);
    expect(refreshCookieOf(res)).toBeDefined();
  });

  it('rotates the refresh token, and treats reuse of an old one as theft', async () => {
    // Normal refresh: new access token and a new refresh cookie.
    const first = await request(app).post('/api/auth/refresh').set('Cookie', customerCookie);
    expect(first.statusCode).toBe(200);
    expect(first.body.data.accessToken).toEqual(expect.any(String));
    const rotatedCookie = refreshCookieOf(first);
    expect(rotatedCookie).not.toEqual(customerCookie);

    // The old cookie comes back (e.g. stolen) → rejected...
    const reuse = await request(app).post('/api/auth/refresh').set('Cookie', customerCookie);
    expect(reuse.statusCode).toBe(401);

    // ...and the whole login is revoked, so the newer cookie stops working too.
    const afterTheft = await request(app).post('/api/auth/refresh').set('Cookie', rotatedCookie);
    expect(afterTheft.statusCode).toBe(401);

    const { rows } = await query(
      `SELECT count(*) AS n FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE u.email = $1 AND s.revoked_reason = 'reuse_detected'`,
      [CUSTOMER_EMAIL],
    );
    expect(rows[0].n).toBeGreaterThan(0);
  });

  it('logout ends the session', async () => {
    const login = await request(app).post('/api/auth/login')
      .send({ email: CUSTOMER_EMAIL, password: PASSWORD });
    const cookie = refreshCookieOf(login);

    const out = await request(app).post('/api/auth/logout').set('Cookie', cookie);
    expect(out.statusCode).toBe(200);

    const res = await request(app).post('/api/auth/refresh').set('Cookie', cookie);
    expect(res.statusCode).toBe(401);
  });

  it('logout-all ends every session of the user', async () => {
    const a = await request(app).post('/api/auth/login').send({ email: PROVIDER_EMAIL, password: PASSWORD });
    const b = await request(app).post('/api/auth/login').send({ email: PROVIDER_EMAIL, password: PASSWORD });

    const res = await request(app).post('/api/auth/logout-all')
      .set('Authorization', `Bearer ${a.body.data.accessToken}`);
    expect(res.statusCode).toBe(200);
    expect(res.body.data.sessionsRevoked).toBeGreaterThanOrEqual(2);

    const refreshB = await request(app).post('/api/auth/refresh').set('Cookie', refreshCookieOf(b));
    expect(refreshB.statusCode).toBe(401);
  });
});
