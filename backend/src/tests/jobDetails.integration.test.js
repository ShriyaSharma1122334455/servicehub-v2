/**
 * @fileoverview Job details, price estimates and saved addresses against a
 * real PostgreSQL database (migration 0011).
 *
 * Needs the Docker database with the dev seed (`npm run db:reset`). Skipped
 * when DATABASE_URL isn't set. Bookings made here carry the note
 * "jobdetails-test"; a throwaway customer is created and removed.
 */

import dotenv from 'dotenv';
dotenv.config();

process.env.PORT = '0';

const describeIfDb = process.env.DATABASE_URL ? describe : describe.skip;

const { default: app } = process.env.DATABASE_URL ? await import('../server.js') : { default: null };
const { query, getPool, closePool } = await import('../config/database.js');
const { signAccessToken } = await import('../auth/tokens.js');
const { parseQuestions } = await import('../services/jobEstimate.js');
const { default: request } = await import('supertest');

const PAT  = { id: '01900000-0000-7000-8000-00000000b001', email: 'pat.rivera@example.com', role: 'provider' };
const MAYA = { id: '01900000-0000-7000-8000-00000000c001', email: 'maya.chen@example.com',  role: 'customer' };
const OMAR = { id: '01900000-0000-7000-8000-00000000c002', email: 'omar.hassan@example.com', role: 'customer' };
// A customer with no saved addresses yet, made for this file.
const NEW  = { id: null, email: 'jobdetails-test@example.com', role: 'customer' };
const DRAIN_CLEANING = 102;   // Pat: $125 fixed, 60 min
const OUTLET_INSTALL = 201;   // Pat does not offer it
const NOTE = 'jobdetails-test';
const TEST_STREET = '1 Test Lane';

const tokens = {};
const auth = (user) => ({ Authorization: `Bearer ${tokens[user.email]}` });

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
    await client.query('DELETE FROM addresses WHERE line1 ILIKE $1', [`${TEST_STREET}%`]);
    await client.query('DELETE FROM users WHERE email = $1', [NEW.email]);
    await client.query('COMMIT');
  } finally {
    client.release();
  }
}

// Weekdays three weeks out, clear of the other booking test files.
let days;
const at = async (day, hhmm) => {
  const { rows } = await query("SELECT ($1::date + $2::time) AT TIME ZONE 'America/New_York' AS ts", [day, hhmm]);
  return rows[0].ts.toISOString();
};

const book = (user, startsAt, extra = {}) =>
  request(app).post('/api/bookings').set(auth(user)).send({
    provider_id: PAT.id, service_id: DRAIN_CLEANING, scheduled_at: startsAt, notes: NOTE, ...extra,
  });

const estimate = (user, body) =>
  request(app).post('/api/bookings/estimate').set(auth(user)).send({ provider_id: PAT.id, ...body });

const typedAddress = (line1 = TEST_STREET) => ({
  address_street: line1, address_city: 'Newark', address_state: 'NJ', address_zip: '07102',
});

describeIfDb('job details, estimates and saved addresses (real database)', () => {
  beforeAll(async () => {
    await cleanUp();
    const { rows } = await query(
      `INSERT INTO users (email, password_hash, full_name, role)
       VALUES ($1, 'not-a-real-hash', 'Job Details Test', 'customer') RETURNING id`,
      [NEW.email],
    );
    NEW.id = rows[0].id;
    for (const u of [PAT, MAYA, OMAR, NEW]) tokens[u.email] = await signAccessToken(u);

    const { rows: d } = await query(
      `SELECT d::date AS day
         FROM generate_series((now() AT TIME ZONE 'America/New_York')::date + 21,
                              (now() AT TIME ZONE 'America/New_York')::date + 30,
                              interval '1 day') AS d
        WHERE extract(isodow FROM d) <= 5
        LIMIT 3`,
    );
    days = d.map((r) => r.day);
  });

  afterAll(async () => {
    await cleanUp();
    await closePool();
  });

  // ── The catalog's questions ──────────────────────────────────────────────
  it('every active service has valid questions', async () => {
    const { rows } = await query('SELECT id, job_questions FROM services WHERE is_active');
    expect(rows.length).toBeGreaterThan(0);
    for (const s of rows) {
      expect(() => parseQuestions(s.job_questions)).not.toThrow();
      expect(s.job_questions.length).toBeGreaterThan(0);
    }
  });

  it('the database refuses job_questions that are not a list', async () => {
    await expect(query(`UPDATE services SET job_questions = '{}' WHERE id = $1`, [DRAIN_CLEANING]))
      .rejects.toMatchObject({ code: '23514' });
  });

  // ── Estimate preview ─────────────────────────────────────────────────────
  it('returns the questions and the estimate for some answers', async () => {
    const res = await estimate(MAYA, { service_id: DRAIN_CLEANING, job_details: { drains: 3, blockage: 'full' } });
    expect(res.statusCode).toBe(200);
    expect(res.body.data.questions.map((q) => q.key)).toEqual(['drains', 'blockage']);
    expect(res.body.data.base_cents).toBe(12500);
    expect(res.body.data.estimate_cents).toBe(25000);
  });

  it('rejects answers the service does not ask for', async () => {
    const res = await estimate(MAYA, { service_id: DRAIN_CLEANING, job_details: { drains: 99, color: 'red' } });
    expect(res.statusCode).toBe(400);
    expect(res.body.details.map((d) => d.field).sort()).toEqual(['color', 'drains']);
  });

  it('is 404 for a service the provider does not offer', async () => {
    const res = await estimate(MAYA, { service_id: OUTLET_INSTALL });
    expect(res.statusCode).toBe(404);
  });

  it('is for customers only', async () => {
    const res = await estimate(PAT, { service_id: DRAIN_CLEANING });
    expect(res.statusCode).toBe(403);
  });

  // ── Booking with job details ─────────────────────────────────────────────
  it('stores the answers and the server-side estimate on the booking', async () => {
    const res = await book(MAYA, await at(days[0], '09:00'), {
      job_details: { drains: 2, blockage: 'full' },
      // A price sent by the client is ignored: not in the schema.
      estimate_cents: 100,
    });
    expect(res.statusCode).toBe(201);
    expect(res.body.data.estimate_cents).toBe(20000);   // 125 + 40 % + 20 %
    expect(res.body.data.total_price).toBe(200);
    expect(res.body.data.job_details).toEqual([
      { key: 'drains', label: 'Drains to clear', value: 2, display: '2' },
      { key: 'blockage', label: 'How blocked?', value: 'full', display: 'Fully blocked' },
    ]);
  });

  it('refuses a booking with invalid job details, and books nothing', async () => {
    const startsAt = await at(days[0], '10:00');
    const res = await book(MAYA, startsAt, { job_details: { drains: 0 } });
    expect(res.statusCode).toBe(400);
    expect(res.body.details[0].field).toBe('drains');
    const { rows } = await query(
      'SELECT count(*)::int AS n FROM bookings WHERE customer_notes = $1 AND lower(scheduled_period) = $2',
      [NOTE, startsAt],
    );
    expect(rows[0].n).toBe(0);
  });

  // ── Saved addresses ──────────────────────────────────────────────────────
  it('saves a typed address; the first one becomes the default', async () => {
    const res = await book(NEW, await at(days[0], '10:00'), {
      ...typedAddress(), save_address: true, address_label: 'Home',
    });
    expect(res.statusCode).toBe(201);
    expect(res.body.address_saved).toBe(true);

    const list = await request(app).get('/api/addresses').set(auth(NEW));
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0]).toMatchObject({ line1: TEST_STREET, is_default: true, label: 'Home' });
  });

  it('booking at the same address again (any case or spacing) reuses it', async () => {
    const res = await book(NEW, await at(days[0], '13:00'), {
      ...typedAddress(`  ${TEST_STREET.toUpperCase()} `), save_address: true,
    });
    expect(res.statusCode).toBe(201);
    const list = await request(app).get('/api/addresses').set(auth(NEW));
    expect(list.body.data).toHaveLength(1);
  });

  it('the database itself refuses a duplicate address', async () => {
    await expect(query(
      `INSERT INTO addresses (user_id, line1, city, state, postal_code)
       VALUES ($1, lower($2), 'NEWARK', 'NJ', '07102')`,
      [NEW.id, TEST_STREET],
    )).rejects.toMatchObject({ code: '23505' });
  });

  it('books at a saved address by id, copying it onto the booking', async () => {
    const list = await request(app).get('/api/addresses').set(auth(NEW));
    const saved = list.body.data[0];
    const res = await book(NEW, await at(days[0], '14:00'), { address_id: saved.id });
    expect(res.statusCode).toBe(201);
    expect(res.body.data.address).toMatchObject({ line1: TEST_STREET, city: 'Newark', postal_code: '07102' });
  });

  it("won't book at someone else's saved address", async () => {
    const mine = await request(app).get('/api/addresses').set(auth(NEW));
    const res = await book(OMAR, await at(days[1], '09:00'), { address_id: mine.body.data[0].id });
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toMatch(/saved address was not found/);
  });

  it("can't see or delete someone else's addresses", async () => {
    const mine = await request(app).get('/api/addresses').set(auth(NEW));
    const theirs = await request(app).get('/api/addresses').set(auth(OMAR));
    expect(theirs.body.data.map((a) => a.id)).not.toContain(mine.body.data[0].id);
    const del = await request(app).delete(`/api/addresses/${mine.body.data[0].id}`).set(auth(OMAR));
    expect(del.statusCode).toBe(404);
  });

  it('deleting the default makes the newest other address the default; past bookings keep theirs', async () => {
    await book(NEW, await at(days[1], '10:00'), { ...typedAddress(`${TEST_STREET} 2`), save_address: true });
    let list = await request(app).get('/api/addresses').set(auth(NEW));
    expect(list.body.data).toHaveLength(2);
    const def = list.body.data.find((a) => a.is_default);

    const del = await request(app).delete(`/api/addresses/${def.id}`).set(auth(NEW));
    expect(del.statusCode).toBe(200);

    list = await request(app).get('/api/addresses').set(auth(NEW));
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0]).toMatchObject({ line1: `${TEST_STREET} 2`, is_default: true });

    const { rows } = await query(
      'SELECT address_line1, address_id FROM bookings WHERE customer_id = $1 AND address_line1 = $2',
      [NEW.id, TEST_STREET],
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.address_id === null)).toBe(true);
  });

  it('without save_address, a typed address is not saved', async () => {
    const before = await request(app).get('/api/addresses').set(auth(MAYA));
    const res = await book(MAYA, await at(days[1], '13:00'), typedAddress(`${TEST_STREET} 3`));
    expect(res.statusCode).toBe(201);
    const after = await request(app).get('/api/addresses').set(auth(MAYA));
    expect(after.body.data).toHaveLength(before.body.data.length);
  });
});
