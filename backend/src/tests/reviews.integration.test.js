/**
 * @fileoverview Reviews and the provider profile against a real PostgreSQL database.
 *
 * Needs the Docker database with the dev seed: `docker compose up -d postgres`
 * and `npm run db:reset`. Skipped when DATABASE_URL isn't set.
 *
 * Maya books Rivera Plumbing (Pat) through the API; Pat accepts and completes
 * it; then Maya reviews it. Bookings made here carry the note "reviews-test"
 * and are removed (with their reviews) before and after the run.
 */

import dotenv from 'dotenv';
dotenv.config();

process.env.PORT = '0';

const describeIfDb = process.env.DATABASE_URL ? describe : describe.skip;

const { default: app } = process.env.DATABASE_URL ? await import('../server.js') : { default: null };
const { query, getPool, closePool } = await import('../config/database.js');
const { closeRedis } = await import('../config/redis.js');
const { signAccessToken } = await import('../auth/tokens.js');
const { default: request } = await import('supertest');

// Seeded users (backend/db/seeds/dev_seed.sql)
const PAT   = { id: '01900000-0000-7000-8000-00000000b001', email: 'pat.rivera@example.com',  role: 'provider' };
const MAYA  = { id: '01900000-0000-7000-8000-00000000c001', email: 'maya.chen@example.com',   role: 'customer' };
const OMAR  = { id: '01900000-0000-7000-8000-00000000c002', email: 'omar.hassan@example.com', role: 'customer' };
const SEEDED_REVIEWED_BOOKING = '01900000-0000-7000-8000-00000000e001';  // Maya → Pat, completed + reviewed
const DRAIN_CLEANING = 102;
const NOTE = 'reviews-test';

const tokens = {};
const auth = (user) => ({ Authorization: `Bearer ${tokens[user.id]}` });

// Reviews are deleted normally first, so the rating trigger takes their
// stars back off Pat's counters. Bookings then need the trigger-free path
// (their history log is append-only), same as bookings.integration.test.js.
async function cleanUp() {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT id::text FROM bookings WHERE customer_notes = $1', [NOTE]);
    const ids = rows.map((r) => r.id);
    if (ids.length) {
      await client.query('DELETE FROM reviews WHERE booking_id = ANY($1::uuid[])', [ids]);
      await client.query('SET LOCAL session_replication_role = replica');
      await client.query('DELETE FROM booking_events WHERE booking_id = ANY($1::uuid[])', [ids]);
      await client.query("DELETE FROM outbox WHERE payload->>'booking_id' = ANY($1::text[])", [ids]);
      await client.query('DELETE FROM bookings WHERE id = ANY($1::uuid[])', [ids]);
    }
    await client.query('COMMIT');
  } finally {
    client.release();
  }
}

const patCounters = async () =>
  (await query('SELECT rating_count, rating_sum FROM providers WHERE user_id = $1', [PAT.id])).rows[0];

// A weekday 8–12 days out, 15:00 New York time.
async function nextSlot() {
  const { rows } = await query(
    `SELECT ((d::date + time '15:00') AT TIME ZONE 'America/New_York') AS ts
       FROM generate_series((now() AT TIME ZONE 'America/New_York')::date + 8,
                            (now() AT TIME ZONE 'America/New_York')::date + 12,
                            interval '1 day') AS d
      WHERE extract(isodow FROM d) <= 5
      LIMIT 1`,
  );
  return rows[0].ts.toISOString();
}

describeIfDb('reviews (real database)', () => {
  let bookingId;        // Maya's booking with Pat, completed in the first test
  let pendingId;        // a second booking that stays pending
  let before;           // Pat's rating counters before this run

  beforeAll(async () => {
    for (const u of [PAT, MAYA, OMAR]) tokens[u.id] = await signAccessToken(u);
    await cleanUp();
    before = await patCounters();

    const at = await nextSlot();
    const made = await request(app).post('/api/bookings').set(auth(MAYA))
      .send({ provider_id: PAT.id, service_id: DRAIN_CLEANING, scheduled_at: at, notes: NOTE });
    expect(made.statusCode).toBe(201);
    bookingId = made.body.data.id;

    const morning = new Date(new Date(at).getTime() - 5 * 3600_000).toISOString();   // 10:00 (12:00 is lunch)
    const pending = await request(app).post('/api/bookings').set(auth(MAYA))
      .send({ provider_id: PAT.id, service_id: DRAIN_CLEANING, scheduled_at: morning, notes: NOTE });
    expect(pending.statusCode).toBe(201);
    pendingId = pending.body.data.id;
  });

  afterAll(async () => {
    await cleanUp();
    await Promise.all([closePool(), closeRedis()]);
  });

  it('refuses to review a booking that is not completed (409 NOT_COMPLETED)', async () => {
    const res = await request(app).post('/api/reviews').set(auth(MAYA))
      .send({ booking_id: pendingId, rating: 5 });
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('NOT_COMPLETED');
  });

  it('a customer reviews a completed booking; Pat\'s rating counters move with it', async () => {
    await request(app).put(`/api/bookings/${bookingId}/accept`).set(auth(PAT)).expect(200);
    await request(app).put(`/api/bookings/${bookingId}/complete`).set(auth(PAT)).expect(200);

    const listed = await request(app).get('/api/bookings?status=completed').set(auth(MAYA));
    expect(listed.body.data.find((b) => b.id === bookingId).review).toBeNull();

    const res = await request(app).post('/api/reviews').set(auth(MAYA))
      .send({ booking_id: bookingId, rating: 4, comment: '  Fixed fast.  ' });
    expect(res.statusCode).toBe(201);
    expect(res.body.data).toMatchObject({ booking_id: bookingId, provider_id: PAT.id, rating: 4, comment: 'Fixed fast.' });

    expect(await patCounters()).toEqual({
      rating_count: before.rating_count + 1,
      rating_sum:   before.rating_sum + 4,
    });

    // The booking now shows its review.
    const one = await request(app).get(`/api/bookings/${bookingId}`).set(auth(MAYA));
    expect(one.body.data.review).toMatchObject({ rating: 4, comment: 'Fixed fast.' });
  });

  it('allows only one review per booking (409 ALREADY_REVIEWED)', async () => {
    const res = await request(app).post('/api/reviews').set(auth(MAYA))
      .send({ booking_id: bookingId, rating: 1 });
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('ALREADY_REVIEWED');
  });

  it('returns 404 for someone else\'s booking, so booking ids can\'t be probed', async () => {
    const res = await request(app).post('/api/reviews').set(auth(OMAR))
      .send({ booking_id: bookingId, rating: 5 });
    expect(res.statusCode).toBe(404);
  });

  it('validates input (400) and only lets customers review (403)', async () => {
    const bad = await request(app).post('/api/reviews').set(auth(MAYA))
      .send({ booking_id: 'nope', rating: 6 });
    expect(bad.statusCode).toBe(400);
    expect(bad.body.details.map((d) => d.field).sort()).toEqual(['booking_id', 'rating']);

    const provider = await request(app).post('/api/reviews').set(auth(PAT))
      .send({ booking_id: bookingId, rating: 5 });
    expect(provider.statusCode).toBe(403);

    const guest = await request(app).post('/api/reviews').send({ booking_id: bookingId, rating: 5 });
    expect(guest.statusCode).toBe(401);
  });

  it('lists a provider\'s reviews newest first, with reviewer, service and count', async () => {
    const res = await request(app).get(`/api/reviews/${PAT.id}?page=1&limit=5`);
    expect(res.statusCode).toBe(200);
    const { reviews, count, totalPages } = res.body.data;
    expect(count).toBe(before.rating_count + 1);
    expect(totalPages).toBe(Math.ceil(count / 5));
    expect(reviews[0]).toMatchObject({
      booking_id: bookingId, rating: 4, comment: 'Fixed fast.',
      reviewer: { full_name: expect.any(String) }, service_name: 'Drain cleaning',
    });
    expect(reviews[0]).not.toHaveProperty('reviewer_id');
  });

  it('returns an empty list for an unknown provider id', async () => {
    const res = await request(app).get('/api/reviews/not-a-uuid');
    expect(res.statusCode).toBe(200);
    expect(res.body.data).toMatchObject({ reviews: [], count: 0 });
  });

  it('summarises reviews for a catalog service', async () => {
    const res = await request(app).get(`/api/reviews/service/${DRAIN_CLEANING}?limit=5`);
    expect(res.statusCode).toBe(200);
    const { reviews, count, avgRating } = res.body.data;
    expect(count).toBeGreaterThanOrEqual(2);              // seeded 5★ + ours 4★
    expect(avgRating).toBeGreaterThan(0);
    expect(reviews.every((r) => r.service_name === 'Drain cleaning')).toBe(true);

    const bad = await request(app).get('/api/reviews/service/abc');
    expect(bad.statusCode).toBe(400);
  });

  it('shows the same rating in the catalog, and null (not 0) for a service nobody reviewed', async () => {
    const summary = await request(app).get(`/api/reviews/service/${DRAIN_CLEANING}`);
    const res = await request(app).get(`/api/services/${DRAIN_CLEANING}`);
    expect(res.body.data.rating_avg).toBe(summary.body.data.avgRating);
    expect(res.body.data.rating_count).toBe(summary.body.data.count);

    const { rows } = await query(
      `SELECT s.id FROM services s
        WHERE NOT EXISTS (SELECT 1 FROM reviews r
                            JOIN bookings b ON b.id = r.booking_id
                            JOIN provider_services ps ON ps.id = b.provider_service_id
                           WHERE ps.service_id = s.id) LIMIT 1`);
    const unrated = await request(app).get(`/api/services/${rows[0].id}`);
    expect(unrated.body.data).toMatchObject({ rating_avg: null, rating_count: 0 });
  });

  it('serves the provider profile from PostgreSQL with the new rating and services', async () => {
    const res = await request(app).get(`/api/providers/${PAT.id}`);
    expect(res.statusCode).toBe(200);
    const p = res.body.data;
    const after = await patCounters();
    expect(p).toMatchObject({
      id: PAT.id, business_name: 'Rivera Plumbing', role: 'provider',
      rating_count: after.rating_count,
      rating_avg: Math.round((after.rating_sum / after.rating_count) * 100) / 100,
    });
    expect(p).not.toHaveProperty('email');                // public page: no contact details
    expect(p.services.some((s) => s.service_id === DRAIN_CLEANING && s.base_price === 125)).toBe(true);

    const missing = await request(app).get('/api/providers/01900000-0000-7000-8000-0000000000ff');
    expect(missing.statusCode).toBe(404);
  });

  it('dashboard rows say which completed visits still need a review', async () => {
    const res = await request(app).get('/api/dashboard/customer?status=completed').set(auth(MAYA));
    const ours = res.body.bookings.find((b) => b.id === bookingId);
    const seeded = res.body.bookings.find((b) => b.id === SEEDED_REVIEWED_BOOKING);
    expect(ours).toMatchObject({ providerId: PAT.id, reviewed: true });
    expect(seeded.reviewed).toBe(true);
  });

  // Last, because it adds a second review that the tests above don't expect.
  it('lets exactly one of three simultaneous reviews of a booking win', async () => {
    await request(app).put(`/api/bookings/${pendingId}/accept`).set(auth(PAT)).expect(200);
    await request(app).put(`/api/bookings/${pendingId}/complete`).set(auth(PAT)).expect(200);
    const startCount = (await patCounters()).rating_count;

    const res = await Promise.all([1, 2, 3].map(() =>
      request(app).post('/api/reviews').set(auth(MAYA)).send({ booking_id: pendingId, rating: 2 })));
    expect(res.map((r) => r.statusCode).sort()).toEqual([201, 409, 409]);
    expect((await patCounters()).rating_count).toBe(startCount + 1);
  });
});
