/**
 * @fileoverview Provider self-serve ("My business") against a real database:
 * a brand-new provider signs up, adds a service, sets hours, gets booked,
 * blocks time off; plus the validation and access rules.
 *
 * Needs the Docker database with the dev seed. Skipped without DATABASE_URL.
 * The provider is created here and removed after (email below).
 */
import dotenv from 'dotenv';
dotenv.config();

process.env.PORT = '0';

const describeIfDb = process.env.DATABASE_URL ? describe : describe.skip;

const { default: app } = process.env.DATABASE_URL ? await import('../server.js') : { default: null };
const { query, getPool, closePool } = await import('../config/database.js');
const { signAccessToken } = await import('../auth/tokens.js');
const { default: request } = await import('supertest');

const EMAIL = 'setup-test-provider@example.com';
const MAYA = { id: '01900000-0000-7000-8000-00000000c001', email: 'maya.chen@example.com', role: 'customer' };
const PAT  = { id: '01900000-0000-7000-8000-00000000b001', email: 'pat.rivera@example.com', role: 'provider' };
const LEAK_REPAIR = 101;      // Plumbing
const OUTLET_INSTALL = 201;   // Electrical: not one of the new provider's trades at sign-up
const PLUMBING = 1;

let me;           // { id, token }
let mayaToken;
let patToken;
const as = (token) => ({ Authorization: `Bearer ${token}` });
const setup = () => request(app).get('/api/providers/me/setup').set(as(me.token));
const putOffer = (serviceId, body, token = me.token) =>
  request(app).put(`/api/providers/me/services/${serviceId}`).set(as(token)).send(body);
const putHours = (hours) => request(app).put('/api/providers/me/hours').set(as(me.token)).send({ hours });
const addTimeOff = (body) => request(app).post('/api/providers/me/time-off').set(as(me.token)).send(body);
const offersFor = async (serviceId) =>
  (await request(app).get(`/api/providers/by-service/${serviceId}`)).body.data.map((p) => p.id ?? p.provider_id);

async function cleanUp() {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL session_replication_role = replica');
    const { rows } = await client.query('SELECT id FROM users WHERE email = $1', [EMAIL]);
    if (rows[0]) {
      const { rows: b } = await client.query('SELECT id::text FROM bookings WHERE provider_id = $1', [rows[0].id]);
      const ids = b.map((r) => r.id);
      if (ids.length) {
        await client.query('DELETE FROM booking_events WHERE booking_id = ANY($1::uuid[])', [ids]);
        await client.query("DELETE FROM outbox WHERE payload->>'booking_id' = ANY($1::text[])", [ids]);
        await client.query('DELETE FROM notifications WHERE booking_id = ANY($1::uuid[])', [ids]);
        await client.query('DELETE FROM bookings WHERE id = ANY($1::uuid[])', [ids]);
      }
      await client.query('DELETE FROM users WHERE id = $1', [rows[0].id]);
    }
    await client.query('COMMIT');
  } finally {
    client.release();
  }
}

// A weekday 7-8 weeks out (clear of other test files), as a New York date.
let day;
const nyTime = async (hhmm) => (await query(
  "SELECT ($1::date + $2::time) AT TIME ZONE 'America/New_York' AS ts", [day, hhmm],
)).rows[0].ts.toISOString();

describeIfDb('provider self-serve (real database)', () => {
  beforeAll(async () => {
    await cleanUp();
    const reg = await request(app).post('/api/auth/register').send({
      email: EMAIL, password: 'Setup-test-2026!', full_name: 'Setup Test', role: 'provider',
      provider: { business_name: 'Setup Test Plumbing', category_ids: [PLUMBING] },
    });
    expect(reg.statusCode).toBe(201);
    me = { id: reg.body.user?.id ?? reg.body.data?.user?.id, token: reg.body.accessToken ?? reg.body.data?.accessToken };
    if (!me.id) me.id = (await query('SELECT id FROM users WHERE email = $1', [EMAIL])).rows[0].id;
    mayaToken = await signAccessToken(MAYA);
    patToken = await signAccessToken(PAT);
    day = (await query(
      `SELECT d::date::text AS day FROM generate_series(current_date + 50, current_date + 60, interval '1 day') d
        WHERE extract(isodow FROM d) = 3 LIMIT 1`,
    )).rows[0].day;
  });

  afterAll(async () => {
    await cleanUp();
    await closePool();
  });

  it('a new provider starts with nothing to book, and the checklist says so', async () => {
    const res = await setup();
    expect(res.statusCode).toBe(200);
    expect(res.body.data.checklist).toEqual({ has_active_service: false, has_hours: false, has_area: false, bookable: false });
    expect(res.body.data.services.length).toBeGreaterThan(10);
    expect(res.body.data.services.find((s) => s.service_id === LEAK_REPAIR))
      .toMatchObject({ offered: false, in_my_trades: true });
    expect(await offersFor(LEAK_REPAIR)).not.toContain(me.id);
  });

  it('checks offers: price, duration steps, unknown fields and services', async () => {
    expect((await putOffer(LEAK_REPAIR, { price_cents: 100, duration_minutes: 60 })).statusCode).toBe(400);
    const odd = await putOffer(LEAK_REPAIR, { price_cents: 9000, duration_minutes: 50 });
    expect(odd.statusCode).toBe(400);
    expect(odd.body.error).toMatch(/15-minute/);
    expect((await putOffer(LEAK_REPAIR, { price_cents: 9000, duration_minutes: 60, rating: 5 })).statusCode).toBe(400);
    expect((await putOffer(9999, { price_cents: 9000, duration_minutes: 60 })).statusCode).toBe(404);
  });

  it('adding an offer makes it show up for customers right away (cache cleared)', async () => {
    await offersFor(LEAK_REPAIR);   // warm the cache first
    const res = await putOffer(LEAK_REPAIR, { price_cents: 8900, duration_minutes: 90, description: 'Same-day leaks' });
    expect(res.statusCode).toBe(200);
    expect(res.body.data).toMatchObject({ price_cents: 8900, duration_minutes: 90, is_active: true });
    expect(await offersFor(LEAK_REPAIR)).toContain(me.id);
  });

  it('editing keeps the description unless one is sent', async () => {
    const res = await putOffer(LEAK_REPAIR, { price_cents: 9500, duration_minutes: 90 });
    expect(res.body.data).toMatchObject({ price_cents: 9500, description: 'Same-day leaks' });
  });

  it('offering a service in another trade adds the trade', async () => {
    const res = await putOffer(OUTLET_INSTALL, { price_cents: 7500, duration_minutes: 60 });
    expect(res.statusCode).toBe(200);
    const { rows } = await query('SELECT category_id FROM provider_categories WHERE provider_id = $1 ORDER BY 1', [me.id]);
    expect(rows.map((r) => r.category_id)).toEqual([1, 2]);
  });

  it('checks hours: overlaps, order, steps', async () => {
    const overlap = await putHours([
      { day_of_week: 3, start_time: '09:00', end_time: '13:00' },
      { day_of_week: 3, start_time: '12:00', end_time: '17:00' },
    ]);
    expect(overlap.statusCode).toBe(400);
    expect(overlap.body.error).toBe('Wednesday: two ranges overlap');
    expect((await putHours([{ day_of_week: 3, start_time: '17:00', end_time: '09:00' }])).body.error)
      .toMatch(/end time must be after/);
    expect((await putHours([{ day_of_week: 3, start_time: '09:10', end_time: '17:00' }])).statusCode).toBe(400);
    expect((await putHours([{ day_of_week: 8, start_time: '09:00', end_time: '17:00' }])).statusCode).toBe(400);
  });

  it('hours and an area make the provider bookable, with free slots that day', async () => {
    const hours = [1, 2, 3, 4, 5].flatMap((d) => [
      { day_of_week: d, start_time: '09:00', end_time: '12:00' },
      { day_of_week: d, start_time: '13:00', end_time: '17:00' },
    ]);
    expect((await putHours(hours)).statusCode).toBe(200);
    // Still missing: where they work.
    expect((await setup()).body.data.checklist).toMatchObject({ has_area: false, bookable: false });
    const area = await request(app).put('/api/providers/me/area').set(as(me.token)).send({ home_zip: '07105', travel_miles: 15 });
    expect(area.statusCode).toBe(200);
    const res = await setup();
    expect(res.body.data.checklist.bookable).toBe(true);
    expect(res.body.data.hours).toHaveLength(10);

    const slots = await request(app).get(`/api/availability/${me.id}`).query({ date: day, service_id: LEAK_REPAIR });
    expect(slots.statusCode).toBe(200);
    expect(JSON.stringify(slots.body)).toMatch(/09:00|T14:00|T13:00/);
  });

  it('a customer can book; time off over that booking is refused', async () => {
    const startsAt = await nyTime('10:00');
    const booking = await request(app).post('/api/bookings').set(as(mayaToken)).send({
      provider_id: me.id, service_id: LEAK_REPAIR, scheduled_at: startsAt,
      address_street: '3 Setup St', address_city: 'Newark', address_state: 'NJ', address_zip: '07102',
    });
    expect(booking.statusCode).toBe(201);

    const res = await addTimeOff({ starts_at: await nyTime('08:00'), ends_at: await nyTime('18:00'), reason: 'Dentist' });
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('BOOKINGS_IN_PERIOD');
    expect(res.body.bookings).toHaveLength(1);
    expect(res.body.error).toMatch(/1 booking during this time/);
  });

  let timeOffId;
  it('time off elsewhere is saved, hides those slots, and overlapping time off is refused', async () => {
    const res = await addTimeOff({ starts_at: await nyTime('13:00'), ends_at: await nyTime('17:00'), reason: 'Dentist' });
    expect(res.statusCode).toBe(201);
    timeOffId = res.body.data.id;

    const slots = await request(app).get(`/api/availability/${me.id}`).query({ date: day, service_id: LEAK_REPAIR });
    expect(JSON.stringify(slots.body)).not.toMatch(/T1[89]:00:00\.000Z/);   // 13:00-15:00 NY = 18:00-20:00 UTC (winter)

    const again = await addTimeOff({ starts_at: await nyTime('14:00'), ends_at: await nyTime('16:00') });
    expect(again.statusCode).toBe(409);
    expect(again.body.code).toBe('TIME_OFF_OVERLAP');

    expect((await setup()).body.data.time_off.map((t) => t.id)).toContain(timeOffId);
  });

  it('checks time off: order, length, past', async () => {
    expect((await addTimeOff({ starts_at: await nyTime('12:00'), ends_at: await nyTime('11:00') })).statusCode).toBe(400);
    expect((await addTimeOff({ starts_at: '2026-01-01T00:00:00Z', ends_at: '2026-01-02T00:00:00Z' })).statusCode).toBe(400);
    const long = await addTimeOff({ starts_at: await nyTime('12:00'), ends_at: new Date(Date.parse(await nyTime('12:00')) + 100 * 86_400_000).toISOString() });
    expect(long.statusCode).toBe(400);
  });

  it("a provider can only remove their own time off", async () => {
    expect((await request(app).delete(`/api/providers/me/time-off/${timeOffId}`).set(as(patToken))).statusCode).toBe(404);
    expect((await request(app).delete(`/api/providers/me/time-off/${timeOffId}`).set(as(me.token))).statusCode).toBe(200);
    expect((await request(app).delete(`/api/providers/me/time-off/${timeOffId}`).set(as(me.token))).statusCode).toBe(404);
  });

  it('turning an offer off hides it from customers and stops new bookings', async () => {
    const res = await putOffer(LEAK_REPAIR, { price_cents: 9500, duration_minutes: 90, is_active: false });
    expect(res.body.data.is_active).toBe(false);
    expect(await offersFor(LEAK_REPAIR)).not.toContain(me.id);

    const booking = await request(app).post('/api/bookings').set(as(mayaToken)).send({
      provider_id: me.id, service_id: LEAK_REPAIR, scheduled_at: await nyTime('15:00'),
      address_street: '3 Setup St', address_city: 'Newark', address_state: 'NJ', address_zip: '07102',
    });
    expect(booking.statusCode).toBe(404);
    // The other offer is still on, so the checklist is still fine.
    expect((await setup()).body.data.checklist.has_active_service).toBe(true);
  });

  it('an empty week means no new bookings', async () => {
    expect((await putHours([])).statusCode).toBe(200);
    expect((await setup()).body.data.checklist).toMatchObject({ has_hours: false, bookable: false });
  });

  it('customers and visitors cannot use these endpoints', async () => {
    expect((await request(app).get('/api/providers/me/setup').set(as(mayaToken))).statusCode).toBe(403);
    expect((await request(app).get('/api/providers/me/setup')).statusCode).toBe(401);
    expect((await putOffer(LEAK_REPAIR, { price_cents: 9000, duration_minutes: 60 }, mayaToken)).statusCode).toBe(403);
  });
});
