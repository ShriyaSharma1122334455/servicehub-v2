/**
 * @fileoverview Hardening, against a real PostgreSQL database:
 *   - deadlocks are retried by withTransaction
 *   - Idempotency-Key on POST /api/bookings and POST /api/complaints
 *   - request ids, JSON 404, bad JSON, CORS, security headers
 *
 * Needs the Docker database with the dev seed. Skipped without DATABASE_URL.
 * Bookings made here carry the note "hardening-test" and are removed after.
 */
import { jest } from '@jest/globals';
import dotenv from 'dotenv';
dotenv.config();

process.env.PORT = '0';

const describeIfDb = process.env.DATABASE_URL ? describe : describe.skip;

const { default: app } = process.env.DATABASE_URL ? await import('../server.js') : { default: null };
const { query, getPool, withTransaction, closePool } = await import('../config/database.js');
const { signAccessToken } = await import('../auth/tokens.js');
const { default: request } = await import('supertest');

const PAT  = { id: '01900000-0000-7000-8000-00000000b001', email: 'pat.rivera@example.com', role: 'provider' };
const MAYA = { id: '01900000-0000-7000-8000-00000000c001', email: 'maya.chen@example.com', role: 'customer' };
const DRAIN_CLEANING = 102;   // Pat: $125 fixed, 60 min
const NOTE = 'hardening-test';

const tokens = {};
const auth = (user) => ({ Authorization: `Bearer ${tokens[user.email]}` });
const newKey = () => `test-${Math.random().toString(36).slice(2)}${Date.now()}`;

async function cleanUp() {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL session_replication_role = replica');
    const { rows } = await client.query('SELECT id::text FROM bookings WHERE customer_notes = $1', [NOTE]);
    const ids = rows.map((r) => r.id);
    if (ids.length) {
      await client.query('DELETE FROM booking_events WHERE booking_id = ANY($1::uuid[])', [ids]);
      await client.query("DELETE FROM outbox WHERE payload->>'booking_id' = ANY($1::text[])", [ids]);
      await client.query('DELETE FROM bookings WHERE id = ANY($1::uuid[])', [ids]);
    }
    await client.query('DELETE FROM complaints WHERE description LIKE $1', [`%${NOTE}%`]);
    await client.query("DELETE FROM idempotency_keys WHERE key LIKE 'test-%'");
    await client.query('DROP TABLE IF EXISTS jest_deadlock');
    await client.query('COMMIT');
  } finally {
    client.release();
  }
}

// Weekdays 5-6 weeks out, clear of the other booking test files.
let slots;
const book = (startsAt, headers = {}) =>
  request(app).post('/api/bookings').set({ ...auth(MAYA), ...headers }).send({
    provider_id: PAT.id, service_id: DRAIN_CLEANING, scheduled_at: startsAt, notes: NOTE,
    address_street: '2 Retry Road', address_city: 'Newark', address_state: 'NJ', address_zip: '07102',
  });
const bookingCount = async () =>
  (await query('SELECT count(*)::int AS n FROM bookings WHERE customer_notes = $1', [NOTE])).rows[0].n;

describeIfDb('hardening (real database)', () => {
  beforeAll(async () => {
    await cleanUp();
    for (const u of [PAT, MAYA]) tokens[u.email] = await signAccessToken(u);
    const { rows } = await query(
      `SELECT ((d::date + time '10:00') AT TIME ZONE 'America/New_York') AS ts
         FROM generate_series((now() AT TIME ZONE 'America/New_York')::date + 35,
                              (now() AT TIME ZONE 'America/New_York')::date + 45,
                              interval '1 day') AS d
        WHERE extract(isodow FROM d) BETWEEN 1 AND 5
        LIMIT 6`,
    );
    slots = rows.map((r) => r.ts.toISOString());
  });

  afterAll(async () => {
    await cleanUp();
    await closePool();
  });

  // ── Deadlock retries ──────────────────────────────────────────────────────
  describe('withTransaction and deadlocks', () => {
    beforeEach(async () => {
      await query('DROP TABLE IF EXISTS jest_deadlock');
      await query('CREATE TABLE jest_deadlock (id int PRIMARY KEY, n int NOT NULL)');
      await query('INSERT INTO jest_deadlock VALUES (1, 0), (2, 0)');
    });

    // Two transactions lock row A then row B, in opposite orders, and wait
    // for each other in between: a real deadlock. PostgreSQL notices after
    // deadlock_timeout (1 s) and aborts one of them.
    const crossLock = (options) => {
      let locked = 0;
      const bothLocked = () => new Promise((resolve) => {
        const check = () => (locked >= 2 ? resolve() : setTimeout(check, 5));
        check();
      });
      const tx = (first, second) => {
        let attempt = 0;
        return withTransaction(async (client) => {
          attempt += 1;
          await client.query('UPDATE jest_deadlock SET n = n + 1 WHERE id = $1', [first]);
          if (attempt === 1) { locked += 1; await bothLocked(); }
          await client.query('UPDATE jest_deadlock SET n = n + 1 WHERE id = $1', [second]);
          return attempt;
        }, options);
      };
      return [tx(1, 2), tx(2, 1)];
    };

    it('retries the loser, so both transactions succeed', async () => {
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      const attempts = await Promise.all(crossLock());
      warn.mockRestore();

      expect(attempts.sort()).toEqual([1, 2]);   // one went through, one needed a retry
      const { rows } = await query('SELECT n FROM jest_deadlock ORDER BY id');
      expect(rows.map((r) => r.n)).toEqual([2, 2]);   // each counted exactly once per transaction
    });

    it('with retries: 0 the deadlock error reaches the caller', async () => {
      const results = await Promise.allSettled(crossLock({ retries: 0 }));
      const failed = results.filter((r) => r.status === 'rejected');
      expect(failed).toHaveLength(1);
      expect(failed[0].reason.code).toBe('40P01');
    });

    it('other errors are not retried', async () => {
      let calls = 0;
      await expect(withTransaction(async (client) => {
        calls += 1;
        await client.query('INSERT INTO jest_deadlock VALUES (1, 0)');   // duplicate key
      })).rejects.toMatchObject({ code: '23505' });
      expect(calls).toBe(1);
    });
  });

  // ── Idempotency keys ──────────────────────────────────────────────────────
  describe('Idempotency-Key', () => {
    it('sending a booking twice with one key makes one booking and the same answer', async () => {
      const key = newKey();
      const first = await book(slots[0], { 'Idempotency-Key': key });
      expect(first.statusCode).toBe(201);
      expect(first.headers['idempotent-replayed']).toBeUndefined();

      const again = await book(slots[0], { 'Idempotency-Key': key });
      expect(again.statusCode).toBe(201);
      expect(again.headers['idempotent-replayed']).toBe('true');
      expect(again.body.data.id).toBe(first.body.data.id);
      expect(await bookingCount()).toBe(1);
    });

    it('two requests with one key at the same moment still make one booking', async () => {
      const key = newKey();
      const [a, b] = await Promise.all([
        book(slots[1], { 'Idempotency-Key': key }),
        book(slots[1], { 'Idempotency-Key': key }),
      ]);
      expect([a.statusCode, b.statusCode]).toEqual([201, 201]);
      expect(a.body.data.id).toBe(b.body.data.id);
      expect(await bookingCount()).toBe(2);   // this one plus the previous test's
    });

    it('a business error is saved too: the retry gets the same 409', async () => {
      const key = newKey();
      const taken = await book(slots[0], { 'Idempotency-Key': key });   // slot from the first test
      expect(taken.statusCode).toBe(409);
      const again = await book(slots[0], { 'Idempotency-Key': key });
      expect(again.statusCode).toBe(409);
      expect(again.headers['idempotent-replayed']).toBe('true');
    });

    it('the same key with a different request is refused (422)', async () => {
      const key = newKey();
      expect((await book(slots[2], { 'Idempotency-Key': key })).statusCode).toBe(201);
      const other = await book(slots[3], { 'Idempotency-Key': key });
      expect(other.statusCode).toBe(422);
      expect(other.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
    });

    it('a malformed key is refused; no key works as before', async () => {
      expect((await book(slots[4], { 'Idempotency-Key': 'bad key!' })).statusCode).toBe(400);
      const plain = await book(slots[4]);
      expect(plain.statusCode).toBe(201);
    });

    it('filing a complaint twice with one key files it once', async () => {
      const { rows: [b] } = await query(
        'SELECT id FROM bookings WHERE customer_notes = $1 LIMIT 1', [NOTE],
      );
      const body = { booking_id: b.id, category: 'late', subject: 'Arrived late', description: `Two hours late. ${NOTE}` };
      const key = newKey();
      const post = () => request(app).post('/api/complaints').set({ ...auth(MAYA), 'Idempotency-Key': key }).send(body);
      const first = await post();
      const again = await post();
      expect(first.statusCode).toBe(201);
      expect(again.body.data.reference).toBe(first.body.data.reference);
      const { rows } = await query('SELECT count(*)::int AS n FROM complaints WHERE description LIKE $1', [`%${NOTE}%`]);
      expect(rows[0].n).toBe(1);
    });

    it('keys are per user: the same key from another user is a separate request', async () => {
      const key = newKey();
      expect((await book(slots[5], { 'Idempotency-Key': key })).statusCode).toBe(201);
      // Pat (a provider) can't book, but his key is looked up separately: a 403, not a replay.
      const other = await request(app).post('/api/bookings').set({ ...auth(PAT), 'Idempotency-Key': key })
        .send({ provider_id: PAT.id, service_id: DRAIN_CLEANING, scheduled_at: slots[5] });
      expect(other.headers['idempotent-replayed']).toBeUndefined();
    });
  });

  // ── HTTP basics ───────────────────────────────────────────────────────────
  describe('HTTP hardening', () => {
    it('every answer has a request id; a sane incoming one is kept', async () => {
      const res = await request(app).get('/api/categories');
      expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
      const kept = await request(app).get('/api/categories').set('X-Request-Id', 'lb-12345678');
      expect(kept.headers['x-request-id']).toBe('lb-12345678');
      const replaced = await request(app).get('/api/categories').set('X-Request-Id', '<script>');
      expect(replaced.headers['x-request-id']).not.toBe('<script>');
    });

    it('unknown API paths answer JSON 404', async () => {
      const res = await request(app).get('/api/nope');
      expect(res.statusCode).toBe(404);
      expect(res.body).toEqual({ success: false, error: 'No API route for GET /api/nope' });
    });

    it('broken JSON is a 400, not a 500', async () => {
      const res = await request(app).post('/api/auth/login')
        .set('Content-Type', 'application/json').send('{"email": ');
      expect(res.statusCode).toBe(400);
      expect(res.body.error).toBe('The request body is not valid JSON.');
    });

    it('bodies over 100 kB are refused with 413', async () => {
      const res = await request(app).post('/api/auth/login')
        .set('Content-Type', 'application/json').send(JSON.stringify({ email: 'x'.repeat(110_000) }));
      expect(res.statusCode).toBe(413);
    });

    it('other websites get a 403 from CORS; ours gets the CORS header', async () => {
      const evil = await request(app).get('/api/categories').set('Origin', 'https://evil.example');
      expect(evil.statusCode).toBe(403);
      expect(evil.headers['access-control-allow-origin']).toBeUndefined();

      const ours = await request(app).get('/api/categories').set('Origin', 'http://localhost:5173');
      expect(ours.statusCode).toBe(200);
      expect(ours.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    });

    it('sends security headers and hides the framework', async () => {
      const res = await request(app).get('/api/categories');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['strict-transport-security']).toMatch(/max-age=/);
      expect(res.headers['content-security-policy']).toMatch(/default-src 'self'/);
      expect(res.headers['x-powered-by']).toBeUndefined();
    });
  });
});
