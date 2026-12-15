/**
 * @fileoverview Search, filters and "next available" against a real PostgreSQL database.
 *
 * Needs the Docker database with the dev seed: `docker compose up -d postgres`
 * and `npm run db:reset`. Skipped when DATABASE_URL isn't set.
 *
 * Seeded providers (backend/db/seeds/dev_seed.sql):
 *   Rivera Plumbing   ★5.0 (1)  plumbing: leak $95, drain $125, water heater $180
 *   Okafor Home Repair ★4.0 (1) plumbing + electrical
 *   Bright Home Cleaning ★5.0 (1) cleaning
 *   Green Shield, Volt Pro — no reviews yet
 * The one test that books a slot uses the note "search-test" and cleans up.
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

const PAT    = { id: '01900000-0000-7000-8000-00000000b001', email: 'pat.rivera@example.com', role: 'provider' };
const OKAFOR = '01900000-0000-7000-8000-00000000b002';
const VOLT   = '01900000-0000-7000-8000-00000000b005';
const LENA   = { id: '01900000-0000-7000-8000-00000000c003', email: 'lena.park@example.com', role: 'customer' };
const DRAIN_CLEANING = 102;
const NOTE = 'search-test';

const search = (qs) => request(app).get(`/api/search?${qs}`);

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

describeIfDb('search and next available (real database)', () => {
  beforeAll(cleanUp);
  afterAll(async () => {
    await cleanUp();
    await Promise.all([closePool(), closeRedis()]);
  });

  // ── Text matching ─────────────────────────────────────────────────────────
  it('tolerates typos: "plumbr" finds plumbing offers, best match first', async () => {
    const res = await search('q=plumbr');
    expect(res.statusCode).toBe(200);
    expect(res.body.sort).toBe('relevance');
    expect(res.body.total).toBeGreaterThan(0);
    expect(res.body.data.every((r) => r.category.slug === 'plumbing')).toBe(true);
    expect(res.body.data.map((r) => r.provider.business_name)).toContain('Rivera Plumbing');
  });

  it('matches multi-word typos in service names ("water heatr")', async () => {
    const res = await search('q=water%20heatr');
    expect(res.body.data.map((r) => r.service.name)).toEqual(['Water heater service']);
  });

  it('finds a provider by business name, returning only their offers', async () => {
    const res = await search('q=rivera');
    expect(res.body.total).toBe(3);
    expect(res.body.data.every((r) => r.provider.id === PAT.id)).toBe(true);
  });

  it('uses word stems from descriptions ("clogged" → drain cleaning)', async () => {
    const res = await search('q=clogged');
    expect(res.body.data.map((r) => r.service.name)).toContain('Drain cleaning');
  });

  it('returns nothing for gibberish, and treats SQL in the text as plain text', async () => {
    expect((await search('q=zzzzqqq')).body).toMatchObject({ total: 0, data: [] });
    const sneaky = await search(`q=${encodeURIComponent("'; DROP TABLE services; --")}`);
    expect(sneaky.statusCode).toBe(200);
    const { rows } = await query('SELECT count(*) AS n FROM services');
    expect(rows[0].n).toBeGreaterThan(0);
  });

  // ── Filters ───────────────────────────────────────────────────────────────
  it('filters by category (slug or id) and price range', async () => {
    const bySlug = await search('category=plumbing&maxPrice=100');
    const byId   = await search('category=1&maxPrice=100');
    expect(bySlug.body.data).toEqual(byId.body.data);
    expect(bySlug.body.total).toBeGreaterThan(0);
    expect(bySlug.body.data.every((r) => r.category.slug === 'plumbing' && r.price_cents <= 10000)).toBe(true);

    const pricey = await search('minPrice=150');
    expect(pricey.body.data.every((r) => r.price_cents >= 15000)).toBe(true);
  });

  it('filters by minimum rating, leaving out lower-rated and unrated providers', async () => {
    const res = await search('minRating=4.5');
    const ids = res.body.data.map((r) => r.provider.id);
    expect(res.body.total).toBeGreaterThan(0);
    expect(res.body.data.every((r) => r.provider.rating_avg >= 4.5)).toBe(true);
    expect(ids).not.toContain(OKAFOR);   // ★4.0
    expect(ids).not.toContain(VOLT);     // no reviews
  });

  it('"available today" keeps exactly the offers with a free slot today', async () => {
    const res = await search('availableToday=true&limit=50');
    // Compare with the database function directly, so the test holds at any time of day.
    const { rows } = await query(
      `SELECT ps.id::text
         FROM provider_services ps
         JOIN providers p ON p.user_id = ps.provider_id AND p.is_active
        WHERE ps.is_active
          AND next_available_slot(ps.provider_id, ps.duration_minutes, 1) IS NOT NULL`,
    );
    expect(res.body.data.map((r) => r.offer_id).sort()).toEqual(rows.map((r) => r.id).sort());
  });

  // ── Sorting and paging ────────────────────────────────────────────────────
  it('sorts by price or rating', async () => {
    const byPrice = (await search('sort=price&limit=50')).body.data.map((r) => r.price_cents);
    expect(byPrice).toEqual([...byPrice].sort((a, b) => a - b));

    const byRating = (await search('sort=rating&limit=50')).body.data.map((r) => r.provider.rating_avg ?? -1);
    expect(byRating).toEqual([...byRating].sort((a, b) => b - a));
  });

  it('pages through results with a stable total', async () => {
    const p1 = await search('sort=price&limit=3&page=1');
    const p2 = await search('sort=price&limit=3&page=2');
    expect(p1.body.data).toHaveLength(3);
    expect(p1.body.total).toBe(p2.body.total);
    const ids = [...p1.body.data, ...p2.body.data].map((r) => r.offer_id);
    expect(new Set(ids).size).toBe(ids.length);   // no repeats across pages
  });

  it('rejects bad parameters (400)', async () => {
    expect((await search('minPrice=abc')).statusCode).toBe(400);
    expect((await search('minRating=9')).statusCode).toBe(400);
    expect((await search('sort=random')).statusCode).toBe(400);
    expect((await search(`q=${'x'.repeat(101)}`)).statusCode).toBe(400);
  });

  // ── Next available ────────────────────────────────────────────────────────
  it('shows next available on search results, provider cards and the profile', async () => {
    const { rows } = await query('SELECT next_available_slot($1, 60) AS at', [PAT.id]);
    const expected = rows[0].at.toISOString();

    const hit = (await search('q=rivera')).body.data.find((r) => r.service.id === DRAIN_CLEANING);
    expect(new Date(hit.next_available).toISOString()).toBe(expected);

    const card = (await request(app).get(`/api/providers/by-service/${DRAIN_CLEANING}`)).body.data
      .find((r) => r.id === PAT.id);
    expect(new Date(card.next_available).toISOString()).toBe(expected);

    const profile = (await request(app).get(`/api/providers/${PAT.id}`)).body.data;
    expect(new Date(profile.next_available).toISOString()).toBe(expected);
    expect(profile.services.every((s) => 'next_available' in s)).toBe(true);
  });

  it('next available moves past a slot once it is booked', async () => {
    const before = (await query('SELECT next_available_slot($1, 60) AS at', [PAT.id])).rows[0].at;

    const booked = await request(app).post('/api/bookings')
      .set({ Authorization: `Bearer ${await signAccessToken(LENA)}` })
      .send({ provider_id: PAT.id, service_id: DRAIN_CLEANING, scheduled_at: before.toISOString(), notes: NOTE });
    expect(booked.statusCode).toBe(201);

    const after = (await query('SELECT next_available_slot($1, 60) AS at', [PAT.id])).rows[0].at;
    expect(after.getTime()).toBeGreaterThan(before.getTime());
  });

  it('availability API still lists the same slots via the shared database function', async () => {
    const { rows } = await query(
      "SELECT ((now() AT TIME ZONE 'America/New_York')::date + 1)::text AS day",
    );
    const res = await request(app).get(`/api/availability/${PAT.id}?date=${rows[0].day}&service_id=${DRAIN_CLEANING}`);
    expect(res.statusCode).toBe(200);
    const direct = await query(
      'SELECT starts_at FROM provider_free_slots($1, $2, 60)', [PAT.id, rows[0].day],
    );
    expect(res.body.data.map((s) => new Date(s.starts_at).toISOString()))
      .toEqual(direct.rows.map((r) => r.starts_at.toISOString()));
  });
});
