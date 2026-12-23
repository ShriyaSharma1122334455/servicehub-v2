/**
 * @fileoverview Availability and bookings against a real PostgreSQL database.
 *
 * Needs the Docker database with the dev seed: `docker compose up -d postgres`
 * and `npm run db:reset`. Skipped when DATABASE_URL isn't set.
 *
 * Uses the seeded accounts (Rivera Plumbing as provider, the four customers).
 * Bookings made here carry the note "integration-test" and are removed before
 * and after the run.
 */

import dotenv from 'dotenv';
dotenv.config();

process.env.PORT = '0';   // don't clash with a dev server already on :3000

const describeIfDb = process.env.DATABASE_URL ? describe : describe.skip;

const { default: app } = process.env.DATABASE_URL ? await import('../server.js') : { default: null };
const { query, getPool, closePool } = await import('../config/database.js');
const { signAccessToken } = await import('../auth/tokens.js');
const { default: request } = await import('supertest');

// Seeded users (backend/db/seeds/dev_seed.sql)
const PAT   = { id: '01900000-0000-7000-8000-00000000b001', email: 'pat.rivera@example.com',  role: 'provider' };
const MAYA  = { id: '01900000-0000-7000-8000-00000000c001', email: 'maya.chen@example.com',   role: 'customer' };
const OMAR  = { id: '01900000-0000-7000-8000-00000000c002', email: 'omar.hassan@example.com', role: 'customer' };
const LENA  = { id: '01900000-0000-7000-8000-00000000c003', email: 'lena.park@example.com',   role: 'customer' };
const RAJ   = { id: '01900000-0000-7000-8000-00000000c004', email: 'raj.mehta@example.com',   role: 'customer' };
const DRAIN_CLEANING = 102;       // Pat offers it: $125, 60 min
const OUTLET_INSTALL = 201;       // Pat does NOT offer it
const NOTE = 'integration-test';

const tokens = {};
const auth = (user) => ({ Authorization: `Bearer ${tokens[user.id]}` });

// Bookings can't normally be deleted (their history log is append-only), so
// test cleanup turns triggers and FK checks off for its own session only.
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
    await client.query('COMMIT');
  } finally {
    client.release();
  }
}

// A weekday at least a week out (Pat works Mon–Fri; his seeded time off is
// two weeks out), as Pat's local date, plus "HH:MM local" → exact instant.
let day;
const at = async (hhmm) => {
  const { rows } = await query(
    "SELECT ($1::date + $2::time) AT TIME ZONE 'America/New_York' AS ts",
    [day, hhmm],
  );
  return rows[0].ts.toISOString();
};

const book = (user, startsAt, extra = {}) =>
  request(app).post('/api/bookings').set(auth(user)).send({
    provider_id: PAT.id, service_id: DRAIN_CLEANING, scheduled_at: startsAt, notes: NOTE, ...extra,
  });

const slotsOn = (date) =>
  request(app).get(`/api/availability/${PAT.id}?date=${date}&service_id=${DRAIN_CLEANING}`);

describeIfDb('availability and bookings (real database)', () => {
  beforeAll(async () => {
    for (const u of [PAT, MAYA, OMAR, LENA, RAJ]) tokens[u.id] = await signAccessToken(u);
    const { rows } = await query(
      `SELECT d::date AS day
         FROM generate_series((now() AT TIME ZONE 'America/New_York')::date + 7,
                              (now() AT TIME ZONE 'America/New_York')::date + 11,
                              interval '1 day') AS d
        WHERE extract(isodow FROM d) <= 5
        LIMIT 1`,
    );
    day = rows[0].day;
    await cleanUp();
  });

  afterAll(async () => {
    await cleanUp();
    await closePool();
  });

  // ── Availability ──────────────────────────────────────────────────────────
  it('lists free slots inside working hours, sized to the job, skipping lunch', async () => {
    const res = await slotsOn(day);
    expect(res.statusCode).toBe(200);
    expect(res.body.duration_minutes).toBe(60);
    const starts = res.body.data.map((s) => s.start_time);
    expect(starts[0]).toBe('09:00');
    expect(starts).toContain('11:00');      // 11:00–12:00 fits before lunch
    expect(starts).not.toContain('11:30');  // would run into the 12:00–13:00 break
    expect(starts).toContain('13:00');
    expect(starts.at(-1)).toBe('16:00');    // last hour-long job ends at 17:00
  });

  it('has no slots on a day without working hours (Sunday)', async () => {
    const { rows } = await query(
      `SELECT ($1::date + (7 - extract(isodow FROM $1::date))::int) AS sunday`, [day],
    );
    const res = await slotsOn(rows[0].sunday);
    expect(res.statusCode).toBe(200);
    expect(res.body.data).toEqual([]);
  });

  it('rejects a malformed date', async () => {
    const res = await request(app).get(`/api/availability/${PAT.id}?date=next-tuesday`);
    expect(res.statusCode).toBe(400);
  });

  // ── Creating bookings ─────────────────────────────────────────────────────
  let mayaBookingId;

  it('books a free slot: price and address are copied, history and email are recorded', async () => {
    const res = await book(MAYA, await at('10:00'));
    expect(res.statusCode).toBe(201);
    expect(res.body.data).toMatchObject({
      status: 'pending',
      price_cents: 12500,
      total_price: 125,
      service: { id: DRAIN_CLEANING, name: 'Drain cleaning' },
      provider: { id: PAT.id, business_name: 'Rivera Plumbing' },
      customer: { id: MAYA.id },
      address: { line1: '88 Halsey St', city: 'Newark', state: 'NJ', postal_code: '07102' },
    });
    mayaBookingId = res.body.data.id;

    const events = await query(
      'SELECT from_status, to_status, actor_user_id FROM booking_events WHERE booking_id = $1', [mayaBookingId],
    );
    expect(events.rows).toEqual([{ from_status: null, to_status: 'pending', actor_user_id: MAYA.id }]);

    // The trigger queued exactly one message for the queue, in the same transaction.
    const outbox = await query(
      "SELECT topic, payload->>'to_status' AS to_status FROM outbox WHERE payload->>'booking_id' = $1",
      [mayaBookingId],
    );
    expect(outbox.rows).toEqual([{ topic: 'booking.status_changed', to_status: 'pending' }]);
  });

  it('removes the booked time from availability (including overlapping starts)', async () => {
    const starts = (await slotsOn(day)).body.data.map((s) => s.start_time);
    expect(starts).not.toContain('10:00');
    expect(starts).not.toContain('09:30');  // 09:30–10:30 would overlap
    expect(starts).not.toContain('10:30');  // 10:30–11:30 would overlap
    expect(starts).toContain('09:00');      // 09:00–10:00 ends exactly when the booking starts
    expect(starts).toContain('11:00');
  });

  it('refuses the same slot for someone else (409 SLOT_UNAVAILABLE)', async () => {
    const res = await book(OMAR, await at('10:00'));
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('SLOT_UNAVAILABLE');
  });

  it('lets exactly one of three simultaneous requests win the same slot', async () => {
    const slot = await at('14:00');
    const results = await Promise.all([OMAR, LENA, RAJ].map((u) => book(u, slot)));
    const codes = results.map((r) => r.statusCode).sort();
    expect(codes).toEqual([201, 409, 409]);
  });

  it('refuses times outside working hours', async () => {
    const res = await book(MAYA, await at('07:00'));
    expect(res.statusCode).toBe(409);
    expect(res.body.error).toMatch(/working hours/);
  });

  it('refuses times in the past', async () => {
    const res = await book(MAYA, new Date(Date.now() - 3_600_000).toISOString());
    expect(res.statusCode).toBe(409);
  });

  it('refuses a service the provider does not offer (404)', async () => {
    const res = await book(MAYA, await at('15:00'), { service_id: OUTLET_INSTALL });
    expect(res.statusCode).toBe(404);
  });

  it('refuses invalid input (400)', async () => {
    const res = await book(MAYA, 'tomorrow at ten');
    expect(res.statusCode).toBe(400);
  });

  it('only lets customers create bookings (403 for providers)', async () => {
    const res = await book(PAT, await at('15:00'));
    expect(res.statusCode).toBe(403);
  });

  // ── Reading bookings ──────────────────────────────────────────────────────
  it('shows a booking to its customer and provider, and 404 to anyone else', async () => {
    const mine = await request(app).get(`/api/bookings/${mayaBookingId}`).set(auth(MAYA));
    expect(mine.statusCode).toBe(200);
    // The visit page says "Pat is on the way" and picks a photo by trade.
    expect(mine.body.data.provider.full_name).toMatch(/^Pat /);
    expect(mine.body.data.service.category_slug).toBe('plumbing');
    expect((await request(app).get(`/api/bookings/${mayaBookingId}`).set(auth(PAT))).statusCode).toBe(200);
    expect((await request(app).get(`/api/bookings/${mayaBookingId}`).set(auth(OMAR))).statusCode).toBe(404);
  });

  it('lists a customer\'s own bookings and a provider\'s incoming ones', async () => {
    const mine = await request(app).get('/api/bookings').set(auth(MAYA));
    expect(mine.body.data.every((b) => b.customer.id === MAYA.id)).toBe(true);
    expect(mine.body.data.map((b) => b.id)).toContain(mayaBookingId);

    const pats = await request(app).get('/api/bookings?status=pending').set(auth(PAT));
    expect(pats.body.data.every((b) => b.provider.id === PAT.id && b.status === 'pending')).toBe(true);
    expect(pats.body.data.map((b) => b.id)).toContain(mayaBookingId);
  });

  // ── Status changes ────────────────────────────────────────────────────────
  it('hides the street address from the provider until they accept', async () => {
    const one = await request(app).get(`/api/bookings/${mayaBookingId}`).set(auth(PAT));
    expect(one.body.data.address).toMatchObject({ line1: null, line2: null, city: 'Newark', postal_code: '07102' });
    const list = await request(app).get('/api/bookings?status=pending').set(auth(PAT));
    expect(list.body.data.find((b) => b.id === mayaBookingId).address.line1).toBeNull();

    // The customer always sees their own address.
    const own = await request(app).get(`/api/bookings/${mayaBookingId}`).set(auth(MAYA));
    expect(own.body.data.address.line1).toBe('88 Halsey St');
  });

  it('provider accepts, then completes; history records each step', async () => {
    const accept = await request(app).put(`/api/bookings/${mayaBookingId}/accept`).set(auth(PAT));
    expect(accept.statusCode).toBe(200);
    expect(accept.body.data.status).toBe('confirmed');
    expect(accept.body.data.address.line1).toBe('88 Halsey St');

    const again = await request(app).put(`/api/bookings/${mayaBookingId}/accept`).set(auth(PAT));
    expect(again.statusCode).toBe(409);

    const done = await request(app).put(`/api/bookings/${mayaBookingId}/complete`).set(auth(PAT));
    expect(done.statusCode).toBe(200);
    expect(done.body.data.status).toBe('completed');

    const { rows } = await query(
      'SELECT to_status, actor_user_id FROM booking_events WHERE booking_id = $1 ORDER BY id', [mayaBookingId],
    );
    expect(rows.map((r) => r.to_status)).toEqual(['pending', 'confirmed', 'completed']);
    expect(rows.at(-1).actor_user_id).toBe(PAT.id);
  });

  it('customer cancels a pending booking, which frees the slot', async () => {
    const created = await book(MAYA, await at('15:00'));
    expect(created.statusCode).toBe(201);
    const id = created.body.data.id;

    const cancel = await request(app).put(`/api/bookings/${id}/cancel`).set(auth(MAYA))
      .send({ reason: 'Fixed it myself' });
    expect(cancel.statusCode).toBe(200);
    expect(cancel.body.data).toMatchObject({ status: 'cancelled', cancellation_reason: 'Fixed it myself' });

    const starts = (await slotsOn(day)).body.data.map((s) => s.start_time);
    expect(starts).toContain('15:00');
  });

  it('provider declines a pending booking with a default reason', async () => {
    const created = await book(MAYA, await at('16:00'));
    const res = await request(app).put(`/api/bookings/${created.body.data.id}/reject`).set(auth(PAT));
    expect(res.statusCode).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'declined', cancellation_reason: 'Declined by provider' });
  });

  it('does not let a customer change someone else\'s booking (404)', async () => {
    const created = await book(MAYA, await at('09:00'));
    const res = await request(app).put(`/api/bookings/${created.body.data.id}/cancel`).set(auth(OMAR));
    expect(res.statusCode).toBe(404);
  });
});
