/**
 * @fileoverview Customer and provider dashboards against a real PostgreSQL
 * database with the dev seed.
 *
 * Expects a freshly seeded database (`npm run db:reset`): the numbers below
 * are what backend/db/seeds/dev_seed.sql produces. Skipped when DATABASE_URL
 * isn't set. Test files run one at a time (`--runInBand`), so the bookings
 * tests (which clean up after themselves) never overlap with these.
 */

import dotenv from 'dotenv';
dotenv.config();

process.env.PORT = '0';

const describeIfDb = process.env.DATABASE_URL ? describe : describe.skip;

const { default: app } = process.env.DATABASE_URL ? await import('../server.js') : { default: null };
const { query, closePool } = await import('../config/database.js');
const { signAccessToken } = await import('../auth/tokens.js');
const { default: request } = await import('supertest');

// Seeded users (backend/db/seeds/dev_seed.sql)
const MAYA = { id: '01900000-0000-7000-8000-00000000c001', email: 'maya.chen@example.com',   role: 'customer' };
const OMAR = { id: '01900000-0000-7000-8000-00000000c002', email: 'omar.hassan@example.com', role: 'customer' };
const LENA = { id: '01900000-0000-7000-8000-00000000c003', email: 'lena.park@example.com',   role: 'customer' };
const PAT  = { id: '01900000-0000-7000-8000-00000000b001', email: 'pat.rivera@example.com',  role: 'provider' };
const SAM  = { id: '01900000-0000-7000-8000-00000000b002', email: 'sam.okafor@example.com',  role: 'provider' };

const IVY  = { id: '01900000-0000-7000-8000-00000000b005', email: 'ivy.grant@example.com',   role: 'provider' };

const tokens = {};
const get = (user, path) => request(app).get(path).set('Authorization', `Bearer ${tokens[user.id]}`);

describeIfDb('dashboards (real database, dev seed)', () => {
  beforeAll(async () => {
    for (const u of [MAYA, OMAR, LENA, PAT, SAM, IVY]) tokens[u.id] = await signAccessToken(u);
  });
  afterAll(closePool);

  // ── Customer dashboard ────────────────────────────────────────────────────
  describe('GET /api/dashboard/customer', () => {
    it('counts a customer\'s bookings by what they mean to the customer', async () => {
      // Maya: completed drain cleaning ($125, past) + pending panel upgrade ($1,850, upcoming)
      const res = await get(MAYA, '/api/dashboard/customer');
      expect(res.statusCode).toBe(200);
      expect(res.body.stats).toEqual({
        total: 2, upcoming: 1, pending: 1, completed: 1, cancelled: 0, scheduledSpend: 1850,
      });
    });

    it('counts declined bookings as cancelled', async () => {
      // Lena: one completed, one declined by the provider
      const res = await get(LENA, '/api/dashboard/customer');
      expect(res.body.stats).toMatchObject({ total: 2, completed: 1, cancelled: 1, upcoming: 0 });
    });

    it('lists upcoming bookings with service and provider names', async () => {
      const res = await get(MAYA, '/api/dashboard/customer?status=upcoming');
      expect(res.body.bookings).toEqual([
        expect.objectContaining({
          serviceName: 'Panel upgrade', providerName: 'Volt Pro Electric', status: 'upcoming',
        }),
      ]);
    });

    it('gives each booking what the next-visit card shows', async () => {
      const res = await get(MAYA, '/api/dashboard/customer?status=upcoming');
      const { rows } = await query(
        `SELECT u.full_name, b.address_line1, b.address_city
           FROM bookings b JOIN users u ON u.id = b.provider_id WHERE b.id = $1`,
        [res.body.bookings[0].id],
      );
      expect(res.body.bookings[0]).toMatchObject({
        state: 'pending', serviceSlug: 'panel-upgrade', categorySlug: 'electrical', price: 1850,
        providerPerson: rows[0].full_name,
        address: `${rows[0].address_line1}, ${rows[0].address_city}`,
      });
    });

    it('filters by status', async () => {
      const done = await get(MAYA, '/api/dashboard/customer?status=completed');
      expect(done.body.bookings.map((b) => b.serviceName)).toEqual(['Drain cleaning']);

      const cancelled = await get(OMAR, '/api/dashboard/customer?status=cancelled');
      expect(cancelled.body.bookings).toEqual([
        expect.objectContaining({ serviceName: 'Rodent control', status: 'cancelled' }),
      ]);
    });

    it('searches by provider name, matching % literally', async () => {
      const volt = await get(MAYA, '/api/dashboard/customer?search=volt');
      expect(volt.body.bookings).toHaveLength(1);

      const wildcard = await get(MAYA, '/api/dashboard/customer?search=%25');
      expect(wildcard.body.bookings).toHaveLength(0);
    });

    it('requires login', async () => {
      const res = await request(app).get('/api/dashboard/customer');
      expect(res.statusCode).toBe(401);
    });
  });

  // ── Provider dashboard ────────────────────────────────────────────────────
  describe('GET /api/dashboard/provider', () => {
    it('shows stats and earnings from completed jobs only', async () => {
      // Pat: one completed ($125), one confirmed upcoming job
      const res = await get(PAT, '/api/dashboard/provider');
      expect(res.statusCode).toBe(200);
      expect(res.body.data.provider).toMatchObject({ business_name: 'Rivera Plumbing', rating_avg: 5 });
      expect(res.body.data.stats).toEqual({
        total_bookings: 2, pending: 0, confirmed: 1, completed: 1, cancelled: 0, total_earnings: 125,
        week_earnings: expect.any(Number),
      });
    });

    it('counts a job in this week\'s earnings from Monday 00:00 in the provider\'s time zone', async () => {
      const finishedAt = (sql) => query(
        `UPDATE bookings SET completed_at = ${sql} WHERE provider_id = $1 AND status = 'completed'`, [PAT.id]);
      const monday = "date_trunc('week', now() AT TIME ZONE 'America/New_York') AT TIME ZONE 'America/New_York'";
      const week = async () => (await get(PAT, '/api/dashboard/provider')).body.data.stats.week_earnings;

      const { rows } = await query(
        "SELECT completed_at FROM bookings WHERE provider_id = $1 AND status = 'completed'", [PAT.id]);
      await finishedAt(monday);
      expect(await week()).toBe(125);
      await finishedAt(`${monday} - interval '1 second'`);
      expect(await week()).toBe(0);
      await finishedAt(`'${rows[0].completed_at.toISOString()}'`);
    });

    it('gives the street address of accepted jobs, and only the area of requests', async () => {
      // Ivy: one request from Maya, not accepted yet
      const ivy = await get(IVY, '/api/dashboard/provider');
      expect(ivy.body.data.breakdown.pending[0]).toMatchObject({ address: null, area: 'Newark, NJ 07102' });
      expect(JSON.stringify(ivy.body)).not.toContain('Halsey');

      const pat = await get(PAT, '/api/dashboard/provider');
      expect(pat.body.data.breakdown.confirmed[0].address).toMatch(/^\d+ .+, .+ \d{5}/);
    });

    it('counts declined bookings as cancelled for the provider too', async () => {
      const res = await get(SAM, '/api/dashboard/provider');
      expect(res.body.data.stats).toMatchObject({ completed: 1, cancelled: 1, total_earnings: 90 });
    });

    it('lists confirmed jobs in the provider\'s own time zone', async () => {
      const res = await get(PAT, '/api/dashboard/provider');
      expect(res.body.data.calendar_meta.provider_timezone).toBe('America/New_York');
      expect(res.body.data.breakdown.confirmed).toEqual([
        expect.objectContaining({
          service_name: 'Leak repair', customer_name: 'Raj Mehta', scheduled_time: '09:00', total_price: 95,
        }),
      ]);
    });

    it('groups the calendar by local day and honours the date range', async () => {
      const { rows } = await query(
        "SELECT to_char((now() AT TIME ZONE 'America/New_York')::date + 2, 'YYYY-MM-DD') AS day",
      );
      const day = rows[0].day;

      const inRange = await get(PAT, `/api/dashboard/provider?start_date=${day}&end_date=${day}`);
      expect(inRange.body.data.calendar).toEqual([
        { date: day, items: [expect.objectContaining({ scheduled_date: day, status: 'confirmed' })] },
      ]);

      const outOfRange = await get(PAT, '/api/dashboard/provider?start_date=2020-01-01&end_date=2020-01-31');
      expect(outOfRange.body.data.calendar).toEqual([]);
    });

    it('is only for providers (403 for customers)', async () => {
      const res = await get(MAYA, '/api/dashboard/provider');
      expect(res.statusCode).toBe(403);
    });
  });
});
