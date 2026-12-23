/**
 * @fileoverview Visit reminders (day before, hour before) and the provider's
 * arrival time. Needs the Docker database with the dev seed (`npm run
 * db:reset`) and the dev worker stopped; skipped without DATABASE_URL.
 */
import dotenv from 'dotenv';
dotenv.config();
process.env.PORT = '0';
delete process.env.REDIS_URL;

const describeIfDb = process.env.DATABASE_URL ? describe : describe.skip;

const { default: app } = process.env.DATABASE_URL ? await import('../server.js') : { default: null };
const { query, getPool, closePool } = await import('../config/database.js');
const { signAccessToken } = await import('../auth/tokens.js');
const { remindDue, reminderFor } = await import('../queue/reminders.js');
const { notificationsFor } = await import('../queue/handlers.js');
const { default: request } = await import('supertest');

const PAT  = { id: '01900000-0000-7000-8000-00000000b001', email: 'pat.rivera@example.com', role: 'provider' };
const MAYA = { id: '01900000-0000-7000-8000-00000000c001', email: 'maya.chen@example.com',  role: 'customer' };
const NOTE = 'reminders-test';
const KINDS = ['booking_reminder_day', 'booking_reminder_hour'];
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const tokens = {};
const put = (user, id, action, body = {}) =>
  request(app).put(`/api/bookings/${id}/${action}`).set({ Authorization: `Bearer ${tokens[user.id]}` }).send(body);

async function cleanUp() {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL session_replication_role = replica');
    // Moving the clock also reminds about the seed's own visits: remove those too.
    await client.query('DELETE FROM notifications WHERE kind = ANY($1)', [KINDS]);
    const { rows } = await client.query('SELECT id::text FROM bookings WHERE customer_notes = $1', [NOTE]);
    const ids = rows.map((r) => r.id);
    await client.query('DELETE FROM booking_events WHERE booking_id = ANY($1::uuid[])', [ids]);
    await client.query("DELETE FROM outbox WHERE payload->>'booking_id' = ANY($1::text[])", [ids]);
    await client.query('DELETE FROM bookings WHERE id = ANY($1::uuid[])', [ids]);
    await client.query('COMMIT');
  } finally {
    client.release();
  }
}

// A visit on a weekday 7–11 days out (Pat's working hours, New York time).
async function visit(hhmm, { accept = true } = {}) {
  const { rows } = await query(
    `SELECT (d::date + $1::time) AT TIME ZONE 'America/New_York' AS ts
       FROM generate_series((now() AT TIME ZONE 'America/New_York')::date + 7,
                            (now() AT TIME ZONE 'America/New_York')::date + 11, interval '1 day') d
      WHERE extract(isodow FROM d) <= 5 LIMIT 1`,
    [hhmm],
  );
  const start = rows[0].ts;
  const res = await request(app).post('/api/bookings').set({ Authorization: `Bearer ${tokens[MAYA.id]}` })
    .send({ provider_id: PAT.id, service_id: 101, scheduled_at: start.toISOString(), notes: NOTE });
  expect(res.statusCode).toBe(201);
  const { id } = res.body.data;
  if (accept) expect((await put(PAT, id, 'accept')).statusCode).toBe(200);
  return { id, before: (ms) => new Date(start.getTime() - ms) };
}

const reminders = async (id) => (await query(
  'SELECT user_id, kind, title, body FROM notifications WHERE booking_id = $1 AND kind = ANY($2) ORDER BY kind, user_id',
  [id, KINDS],
)).rows;

describe('what a reminder says', () => {
  const b = {
    starts_at: '2026-12-24T19:00:00Z', time_zone: 'America/New_York', service_name: 'Leak repair',
    business_name: 'Rivera Plumbing', customer_name: 'Maya Chen', address_line1: '12 Ferry St', address_city: 'Newark',
  };
  it('names the day and time where the job is', () => {
    expect(reminderFor(b, new Date('2026-12-23T19:00:00Z'))).toEqual({
      title: 'Tomorrow at 2:00 PM: Leak repair',
      customer: 'Rivera Plumbing is coming to 12 Ferry St.',
      provider: 'For Maya Chen at 12 Ferry St, Newark.',
    });
    // 11:30 pm the evening before in New York, but already the 24th in UTC
    expect(reminderFor(b, new Date('2026-12-24T04:30:00Z')).title).toMatch(/^Tomorrow/);
    expect(reminderFor(b, new Date('2026-12-24T05:30:00Z')).title).toMatch(/^Today/);
  });

  it('gives the arrival time when the provider set one', () => {
    const [n] = notificationsFor({ to_status: 'on_the_way' }, { ...b, arrives_at: '2026-12-24T18:50:00Z' });
    expect(n.body).toBe('Your Leak repair pro should arrive around 1:50 PM.');
  });
});

describeIfDb('reminders (real database)', () => {
  beforeAll(async () => {
    for (const u of [PAT, MAYA]) tokens[u.id] = await signAccessToken(u);
    await cleanUp();
  });
  afterEach(cleanUp);
  afterAll(closePool);

  it('reminds both people the day before and the hour before, once each', async () => {
    const v = await visit('09:00');
    await remindDue({ now: v.before(24 * HOUR + MINUTE) });
    expect(await reminders(v.id)).toEqual([]);

    await remindDue({ now: v.before(24 * HOUR - MINUTE) });
    await remindDue({ now: v.before(23 * HOUR) });
    const day = await reminders(v.id);
    expect(day.map((n) => [n.kind, n.user_id])).toEqual([[KINDS[0], PAT.id], [KINDS[0], MAYA.id]]);
    expect(day[1].title).toBe('Tomorrow at 9:00 AM: Leak repair');

    await remindDue({ now: v.before(59 * MINUTE) });
    await remindDue({ now: v.before(30 * MINUTE) });
    const all = await reminders(v.id);
    expect(all.map((n) => n.kind)).toEqual([KINDS[0], KINDS[0], KINDS[1], KINDS[1]]);
    expect(all[3].title).toBe('Today at 9:00 AM: Leak repair');
  });

  it('sends one reminder even when several workers check at the same moment', async () => {
    const v = await visit('09:00');
    await Promise.all(Array.from({ length: 5 }, () => remindDue({ now: v.before(20 * HOUR) })));
    expect(await reminders(v.id)).toHaveLength(2);
  });

  it('says nothing about visits that are waiting, cancelled or already under way', async () => {
    const waiting = await visit('09:00', { accept: false });
    const cancelled = await visit('11:00');
    await put(MAYA, cancelled.id, 'cancel');
    const moving = await visit('14:00');
    await put(PAT, moving.id, 'on-the-way');
    for (const v of [waiting, cancelled, moving]) {
      await remindDue({ now: v.before(20 * HOUR) });
      await remindDue({ now: v.before(30 * MINUTE) });
      expect(await reminders(v.id)).toEqual([]);
    }
  });

  it('skips the day-before reminder when the visit was accepted later than that', async () => {
    const v = await visit('09:00');
    await query('UPDATE bookings SET confirmed_at = $2 WHERE id = $1', [v.id, v.before(5 * HOUR)]);
    await remindDue({ now: v.before(4 * HOUR) });
    expect(await reminders(v.id)).toEqual([]);
    await remindDue({ now: v.before(30 * MINUTE) });
    expect((await reminders(v.id)).map((n) => n.kind)).toEqual([KINDS[1], KINDS[1]]);
  });

  it('after the worker was down: sends what still helps, not what is too late', async () => {
    const v = await visit('09:00');
    await remindDue({ now: v.before(90 * MINUTE) });    // too late for "the day before"
    expect(await reminders(v.id)).toEqual([]);
    await remindDue({ now: v.before(-MINUTE) });        // the visit has started
    expect(await reminders(v.id)).toEqual([]);
  });

  it('saves when the provider will arrive', async () => {
    const v = await visit('09:00');
    const res = await put(PAT, v.id, 'on-the-way', { eta_minutes: 20 });
    expect(res.statusCode).toBe(200);
    const { on_the_way_at: left, arrives_at: arrives } = res.body.data;
    expect(new Date(arrives) - new Date(left)).toBe(20 * MINUTE);

    const list = await request(app).get('/api/dashboard/customer?status=upcoming')
      .set({ Authorization: `Bearer ${tokens[MAYA.id]}` });
    expect(list.body.bookings.find((b) => b.id === v.id).arrivesAt).toBe(arrives);
  });

  it('works without an arrival time, and refuses odd ones', async () => {
    const v = await visit('09:00');
    for (const eta_minutes of [0, -10, 15, 600, '20', null]) {
      expect((await put(PAT, v.id, 'on-the-way', { eta_minutes })).statusCode).toBe(400);
    }
    const res = await put(PAT, v.id, 'on-the-way');
    expect(res.statusCode).toBe(200);
    expect(res.body.data.arrives_at).toBeNull();
  });
});
