/**
 * @fileoverview ZIP matching against a real PostgreSQL database with the dev seed
 * (`npm run db:reset`). Skipped when DATABASE_URL isn't set.
 *
 * Seeded plumbers: Rivera (07105 Newark, 30 km), Okafor (07302 Jersey City, 25 km).
 * Bookings made here use the note "zip-test" and are cleaned up.
 */
import dotenv from 'dotenv';
dotenv.config();
process.env.PORT = '0';

const describeIfDb = process.env.DATABASE_URL ? describe : describe.skip;

const { default: app } = process.env.DATABASE_URL ? await import('../server.js') : { default: null };
const { query, getPool, closePool } = await import('../config/database.js');
const { closeRedis } = await import('../config/redis.js');
const { signAccessToken } = await import('../auth/tokens.js');
const { addDemoPros, removeDemoPros } = await import('../scripts/demoPros.js');
const { invalidate } = await import('../cache/cache.js');
const { default: request } = await import('supertest');

const PAT  = { id: '01900000-0000-7000-8000-00000000b001', email: 'pat.rivera@example.com', role: 'provider' };
const MAYA = { id: '01900000-0000-7000-8000-00000000c001', email: 'maya.chen@example.com', role: 'customer' };
const LEAK_REPAIR = 101;
const PIPE_INSTALLATION = 103;   // nobody in the dev seed offers it
const NOTE = 'zip-test';

const ATTACKS = [
  "07105' OR '1'='1", "07105'; DROP TABLE zip_locations; --", "' UNION SELECT password_hash FROM users --",
  '07105) OR true --', '$1', '07105\n', ' 07105', '7105', '071050', '07105-1234', '0710a', '０７１０５', '',
];

const near = (zip, service = LEAK_REPAIR) =>
  request(app).get(`/api/providers/by-service/${service}`).query({ zip });
const names = (res) => res.body.data.map((p) => p.business_name);

async function cleanUp() {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL session_replication_role = replica');
    const { rows } = await client.query('SELECT id::text FROM bookings WHERE customer_notes = $1', [NOTE]);
    const ids = rows.map((r) => r.id);
    await client.query('DELETE FROM booking_events WHERE booking_id = ANY($1::uuid[])', [ids]);
    await client.query("DELETE FROM outbox WHERE payload->>'booking_id' = ANY($1::text[])", [ids]);
    await client.query('DELETE FROM bookings WHERE id = ANY($1::uuid[])', [ids]);
    await client.query('COMMIT');
  } finally {
    client.release();
  }
  await query("UPDATE providers SET home_zip = '07105', service_radius_km = 30 WHERE user_id = $1", [PAT.id]);
  await removeDemoPros();
  await Promise.all([invalidate('catalog:'), invalidate('search:')]);
}

describeIfDb('ZIP matching (real database)', () => {
  let pat; let maya;
  beforeAll(async () => {
    await cleanUp();
    [pat, maya] = await Promise.all([signAccessToken(PAT), signAccessToken(MAYA)]);
  });
  afterAll(async () => {
    await cleanUp();
    await Promise.all([closePool(), closeRedis()]);
  });

  // ── The map and the distance ──────────────────────────────────────────────
  it('has every ZIP, with leading zeros kept', async () => {
    const { rows: [r] } = await query(
      "SELECT count(*)::int AS n, count(*) FILTER (WHERE zip LIKE '0%')::int AS zeros FROM zip_locations");
    expect(r.n).toBe(33791);
    expect(r.zeros).toBeGreaterThan(2000);
  });

  it('measures real distances (New York to Los Angeles is about 3,940 km)', async () => {
    const { rows: [r] } = await query('SELECT distance_km(40.7128, -74.0060, 34.0522, -118.2437) AS km');
    expect(r.km).toBeGreaterThan(3925);
    expect(r.km).toBeLessThan(3945);
  });

  it('the index square never cuts off part of the circle', async () => {
    // Every ZIP within reach by distance must also be inside the square, for
    // homes in the far south, the middle and the far north.
    const { rows } = await query(
      `SELECT home.zip, count(*)::int AS missed
         FROM zip_locations home JOIN zip_locations z
           ON distance_km(home.latitude, home.longitude, z.latitude, z.longitude) <= 160
          AND NOT coverage_box(home.latitude, home.longitude, 160)
                  @> box(point(z.longitude, z.latitude), point(z.longitude, z.latitude))
        WHERE home.zip IN ('00601', '33040', '07105', '59901', '99701') GROUP BY 1`);
    expect(rows).toEqual([]);
  });

  // ── Who comes to this ZIP ─────────────────────────────────────────────────
  it('lists who travels there, with the distance', async () => {
    const res = await near('07102');
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ zip: '07102', total: 2 });
    expect(names(res)).toEqual(['Okafor Home Repair', 'Rivera Plumbing']);   // cheapest first
    const [okafor, rivera] = res.body.data;
    expect(rivera.distance_miles).toBeLessThan(4);
    expect(okafor.distance_miles).toBeGreaterThan(rivera.distance_miles);
    expect(rivera).not.toHaveProperty('home_zip');   // where a pro lives stays private
  });

  it('leaves out a pro who doesn’t travel that far', async () => {
    // Livingston is ~15 km from Newark and ~26 km from Jersey City.
    expect(names(await near('07039'))).toEqual(['Rivera Plumbing']);
  });

  it('nobody travels there: an empty list and a ZIP that works', async () => {
    const res = await near('90001');
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ total: 0, data: [] });
    expect((await near(res.body.try_zip)).body.total).toBeGreaterThan(0);
  });

  it('nobody offers the job at all: no ZIP to suggest', async () => {
    expect((await near('07102', PIPE_INSTALLATION)).body).toMatchObject({ total: 0, try_zip: null });
  });

  it('each ZIP has its own cached answer', async () => {
    await near('07102');
    expect(names(await near('07039'))).toEqual(['Rivera Plumbing']);
    expect((await near('07102')).body.total).toBe(2);
  });

  it('says so when a ZIP doesn’t exist', async () => {
    const res = await near('00000');
    expect(res.statusCode).toBe(404);
    expect(res.body.code).toBe('ZIP_UNKNOWN');
  });

  it.each(ATTACKS)('refuses %j as a ZIP, everywhere one can be sent', async (zip) => {
    expect((await near(zip)).statusCode).toBe(400);
    expect((await request(app).get('/api/search').query({ q: 'leak', zip })).statusCode).toBe(400);
    const area = await request(app).put('/api/providers/me/area').set('Authorization', `Bearer ${pat}`)
      .send({ home_zip: zip, travel_miles: 10 });
    expect(area.statusCode).toBe(400);
  });

  it('refuses a ZIP sent twice', async () => {
    expect((await request(app).get('/api/providers/by-service/101?zip=07102&zip=07105')).statusCode).toBe(400);
  });

  // ── Search ────────────────────────────────────────────────────────────────
  it('search keeps only offers from pros who come to the ZIP', async () => {
    const res = await request(app).get('/api/search?q=leak&zip=07039');
    expect(res.statusCode).toBe(200);
    expect(res.body.data.map((o) => o.provider.business_name)).toEqual(['Rivera Plumbing']);
    expect(res.body.data[0].distance_miles).toBeGreaterThan(0);
    expect((await request(app).get('/api/search?q=leak&zip=90001')).body.total).toBe(0);
    expect((await request(app).get('/api/search?q=leak&zip=00000')).statusCode).toBe(404);
    const everywhere = await request(app).get('/api/search?q=leak');
    expect(everywhere.body.total).toBe(2);
    expect(everywhere.body.data[0]).not.toHaveProperty('distance_miles');
  });

  // ── The pro's side ────────────────────────────────────────────────────────
  it('a pro changes their area and customers see it at once', async () => {
    const save = (body) => request(app).put('/api/providers/me/area').set('Authorization', `Bearer ${pat}`).send(body);
    expect((await save({ home_zip: '07105', travel_miles: 2 })).statusCode).toBe(200);
    expect((await near('07039')).body.total).toBe(0);
    const setup = await request(app).get('/api/providers/me/setup').set('Authorization', `Bearer ${pat}`);
    expect(setup.body.data).toMatchObject({ home_zip: '07105', travel_miles: 2, checklist: { has_area: true } });

    expect((await save({ home_zip: '00000', travel_miles: 5 })).statusCode).toBe(404);
    expect((await save({ home_zip: '07105', travel_miles: 101 })).statusCode).toBe(400);
    expect((await save({ home_zip: '07105', travel_miles: 19 })).statusCode).toBe(200);
    expect((await near('07039')).body.total).toBe(1);
  });

  it('only a pro can set an area', async () => {
    const res = await request(app).put('/api/providers/me/area').set('Authorization', `Bearer ${maya}`)
      .send({ home_zip: '07105', travel_miles: 5 });
    expect(res.statusCode).toBe(403);
  });

  it('refuses a booking outside the area, and shows the distance on one inside it', async () => {
    const { rows: [{ slot }] } = await query('SELECT next_available_slot($1, 60) AS slot', [PAT.id]);
    const book = (zip) => request(app).post('/api/bookings').set('Authorization', `Bearer ${maya}`).send({
      provider_id: PAT.id, service_id: LEAK_REPAIR, scheduled_at: slot.toISOString(), notes: NOTE,
      address_street: '1 Zip Way', address_city: 'Newark', address_state: 'NJ', address_zip: zip,
    });
    const far = await book('90001');
    expect(far.statusCode).toBe(409);
    expect(far.body.code).toBe('OUT_OF_AREA');

    const ok = await book('07039-1234');
    expect(ok.statusCode).toBe(201);
    const dash = await request(app).get('/api/dashboard/provider').set('Authorization', `Bearer ${pat}`);
    const row = dash.body.data.breakdown.pending.find((b) => b.id === ok.body.data.id);
    expect(row.distance_miles).toBeGreaterThanOrEqual(8);
    expect(row.distance_miles).toBeLessThanOrEqual(12);
    expect(row.address).toBeNull();
  });

  // ── Demo profiles ─────────────────────────────────────────────────────────
  it('adds labelled demo profiles once, and removes them again', async () => {
    expect(await addDemoPros()).toBe(36);
    expect(await addDemoPros()).toBe(0);
    await invalidate('catalog:');
    const res = await near('07105', PIPE_INSTALLATION);
    expect(res.body.total).toBeGreaterThanOrEqual(4);
    expect(res.body.data.every((p) => p.is_demo && p.business_name.endsWith('(demo)')
      && p.rating_count === 0 && !p.is_fully_verified)).toBe(true);
    expect(await removeDemoPros()).toEqual({ removed: 36, off: 0 });
    const { rows } = await query("SELECT 1 FROM users WHERE email LIKE 'demo.%'");
    expect(rows).toEqual([]);
  });
});
