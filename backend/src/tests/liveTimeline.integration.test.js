/**
 * @fileoverview Live booking timeline: the new steps (on the way, in progress),
 * their rules, and live updates over Server-Sent Events.
 *
 * Needs the Docker database with the dev seed (`npm run db:reset`); skipped
 * without DATABASE_URL. The live-stream tests also need TEST_REDIS_URL. Stop
 * the dev worker first (`docker compose stop worker`), or it handles the
 * queued messages these tests dispatch themselves.
 */
import { jest } from '@jest/globals';
import dotenv from 'dotenv';
dotenv.config();

process.env.PORT = '0';
const REDIS = process.env.TEST_REDIS_URL;
const previousRedisUrl = process.env.REDIS_URL;
if (REDIS) process.env.REDIS_URL = REDIS;
else delete process.env.REDIS_URL;

const describeIfDb = process.env.DATABASE_URL ? describe : describe.skip;
const describeIfDbAndRedis = process.env.DATABASE_URL && REDIS ? describe : describe.skip;

const { default: app } = process.env.DATABASE_URL ? await import('../server.js') : { default: null };
const { query, getPool, closePool } = await import('../config/database.js');
const { getRedis, isRedisReady, closeRedis } = await import('../config/redis.js');
const { signAccessToken } = await import('../auth/tokens.js');
const { dispatch, notificationsFor } = await import('../queue/handlers.js');
const { publishToUsers } = await import('../live/publish.js');
const { closeAllStreams, openStreamCount } = await import('../live/hub.js');
const { default: request } = await import('supertest');

const PAT  = { id: '01900000-0000-7000-8000-00000000b001', email: 'pat.rivera@example.com',  role: 'provider' };
const MAYA = { id: '01900000-0000-7000-8000-00000000c001', email: 'maya.chen@example.com',   role: 'customer' };
const OMAR = { id: '01900000-0000-7000-8000-00000000c002', email: 'omar.hassan@example.com', role: 'customer' };
const LEAK_REPAIR = 101;
const NOTE = 'live-timeline-test';

const tokens = {};
const auth = (user) => ({ Authorization: `Bearer ${tokens[user.id]}` });
const put = (user, id, action, body = {}) =>
  request(app).put(`/api/bookings/${id}/${action}`).set(auth(user)).send(body);

async function cleanUp() {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL session_replication_role = replica');
    const { rows } = await client.query('SELECT id::text FROM bookings WHERE customer_notes = $1', [NOTE]);
    const ids = rows.map((r) => r.id);
    if (ids.length) {
      await client.query('DELETE FROM notifications WHERE booking_id = ANY($1::uuid[])', [ids]);
      await client.query('DELETE FROM booking_events WHERE booking_id = ANY($1::uuid[])', [ids]);
      await client.query("DELETE FROM outbox WHERE payload->>'booking_id' = ANY($1::text[])", [ids]);
      await client.query('DELETE FROM bookings WHERE id = ANY($1::uuid[])', [ids]);
    }
    await client.query('COMMIT');
  } finally {
    client.release();
  }
}

// A weekday 7–11 days out at HH:MM, New York time (Pat's working hours).
async function slot(hhmm) {
  const { rows } = await query(
    `SELECT (d::date + $1::time) AT TIME ZONE 'America/New_York' AS ts
       FROM generate_series((now() AT TIME ZONE 'America/New_York')::date + 7,
                            (now() AT TIME ZONE 'America/New_York')::date + 11, interval '1 day') d
      WHERE extract(isodow FROM d) <= 5 LIMIT 1`,
    [hhmm],
  );
  return rows[0].ts.toISOString();
}
const book = async (hhmm, customer = MAYA) =>
  request(app).post('/api/bookings').set(auth(customer)).send({
    provider_id: PAT.id, service_id: LEAK_REPAIR, scheduled_at: await slot(hhmm), notes: NOTE,
  });
async function newBooking(hhmm) {
  const res = await book(hhmm);
  expect(res.statusCode).toBe(201);
  return res.body.data.id;
}

// One teardown for the whole file: both groups share the pool and Redis.
afterAll(async () => {
  if (process.env.DATABASE_URL) await cleanUp();
  await closeAllStreams();
  await closeRedis();
  await closePool();
  if (previousRedisUrl === undefined) delete process.env.REDIS_URL;
  else process.env.REDIS_URL = previousRedisUrl;
});

describe('notifications for the new steps', () => {
  const b = {
    customer_id: MAYA.id, provider_id: PAT.id, customer_name: 'Maya Chen', business_name: 'Rivera Plumbing',
    service_name: 'Leak repair', starts_at: '2026-12-21T14:00:00Z', time_zone: 'America/New_York',
  };
  it('tells the customer when the provider is on the way and when work starts', () => {
    expect(notificationsFor({ to_status: 'on_the_way', actor_user_id: PAT.id }, b)).toEqual([
      expect.objectContaining({ user_id: MAYA.id, kind: 'booking_on_the_way', title: 'Rivera Plumbing is on the way' }),
    ]);
    expect(notificationsFor({ to_status: 'in_progress', actor_user_id: PAT.id }, b)).toEqual([
      expect.objectContaining({ user_id: MAYA.id, kind: 'booking_started' }),
    ]);
  });
});

describeIfDb('booking steps (real database)', () => {
  beforeAll(async () => {
    for (const u of [PAT, MAYA, OMAR]) tokens[u.id] = await signAccessToken(u);
    await cleanUp();
  });

  it('goes requested → accepted → on the way → working → done, with a timeline', async () => {
    const id = await newBooking('09:00');
    for (const [action, status] of [['accept', 'confirmed'], ['on-the-way', 'on_the_way'],
      ['start', 'in_progress'], ['complete', 'completed']]) {
      const res = await put(PAT, id, action);
      expect(res.statusCode).toBe(200);
      expect(res.body.data.status).toBe(status);
    }
    const { body: { data } } = await request(app).get(`/api/bookings/${id}`).set(auth(MAYA));
    expect(data.timeline.map((e) => e.status))
      .toEqual(['pending', 'confirmed', 'on_the_way', 'in_progress', 'completed']);
    expect(data.on_the_way_at).not.toBeNull();
    expect(data.started_at).not.toBeNull();
    // The timeline is in order.
    const times = data.timeline.map((e) => new Date(e.at).getTime());
    expect([...times].sort((a, b) => a - b)).toEqual(times);
  });

  it('lets the provider skip "on the way"', async () => {
    const id = await newBooking('10:00');
    await put(PAT, id, 'accept');
    expect((await put(PAT, id, 'start')).body.data.status).toBe('in_progress');
  });

  it('refuses steps out of order, with a readable message', async () => {
    const id = await newBooking('11:00');
    const early = await put(PAT, id, 'on-the-way');
    expect(early.statusCode).toBe(409);
    expect(early.body.error).toBe("A booking that's pending can't be changed to on the way.");

    await put(PAT, id, 'accept');
    await put(PAT, id, 'start');
    // Work has started: it can only be completed now.
    expect((await put(MAYA, id, 'cancel')).statusCode).toBe(409);
    expect((await put(PAT, id, 'on-the-way')).statusCode).toBe(409);
    expect((await put(PAT, id, 'start')).body.error).toBe('This booking is already in progress.');
  });

  it('still lets either side cancel while the provider is on the way', async () => {
    const id = await newBooking('13:00');
    await put(PAT, id, 'accept');
    await put(PAT, id, 'on-the-way');
    const res = await put(MAYA, id, 'cancel', { reason: 'Fixed it myself' });
    expect(res.statusCode).toBe(200);
    expect(res.body.data.status).toBe('cancelled');
  });

  it('only lets the booking\'s provider move it along', async () => {
    const id = await newBooking('14:00');
    await put(PAT, id, 'accept');
    expect((await put(MAYA, id, 'on-the-way')).statusCode).toBe(403);   // customers can't
    expect((await put(MAYA, id, 'start')).statusCode).toBe(403);
  });

  it('keeps the time slot taken while the job is on the way or in progress', async () => {
    const id = await newBooking('15:00');
    await put(PAT, id, 'accept');
    await put(PAT, id, 'start');

    // Same slot, another customer: still taken.
    expect((await book('15:00', OMAR)).statusCode).toBe(409);

    // And the free-slot search agrees.
    const { rows } = await query(
      `SELECT count(*)::int AS n FROM bookings b
        WHERE b.id = $1 AND booking_holds_slot(b.status)`, [id],
    );
    expect(rows[0].n).toBe(1);
  });

  it('shows on-the-way and in-progress jobs as upcoming on the customer dashboard', async () => {
    const res = await request(app).get('/api/dashboard/customer?status=upcoming').set(auth(MAYA));
    const statuses = res.body.bookings.map((b) => b.status);
    expect(statuses.every((s) => s === 'upcoming')).toBe(true);
    const { rows } = await query(
      "SELECT count(*)::int AS n FROM bookings WHERE customer_id = $1 AND status = 'in_progress'", [MAYA.id],
    );
    expect(res.body.bookings.length).toBeGreaterThanOrEqual(rows[0].n);
  });

  it('answers 503 for the live stream when Redis is not available', async () => {
    if (REDIS) return;   // covered by the Redis tests below
    const res = await request(app).get('/api/events').set(auth(MAYA));
    expect(res.statusCode).toBe(503);
  });
});

// ── Live stream ───────────────────────────────────────────────────────────
describeIfDbAndRedis('live updates (real database + Redis)', () => {
  let server;
  let base;

  beforeAll(async () => {
    for (const u of [PAT, MAYA, OMAR]) tokens[u.id] = await signAccessToken(u);
    getRedis();
    const deadline = Date.now() + 3_000;
    while (!isRedisReady()) {
      if (Date.now() > deadline) throw new Error('Redis not reachable');
      await new Promise((r) => setTimeout(r, 50));
    }
    // A real server: supertest waits for the whole response, and a stream
    // never ends.
    server = app.listen(0);
    base = `http://127.0.0.1:${server.address().port}`;
  });

  afterAll(async () => {
    await closeAllStreams();
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  });

  /** Open a stream as `user`; returns a reader of parsed events. */
  async function openStream(user) {
    const ctrl = new AbortController();
    const res = await fetch(`${base}/api/events`, { headers: auth(user), signal: ctrl.signal });
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    const events = [];
    const pump = (async () => {
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) return;
          buffer += value;
          let end;
          while ((end = buffer.indexOf('\n\n')) !== -1) {
            const block = buffer.slice(0, end);
            buffer = buffer.slice(end + 2);
            const type = block.match(/^event: (.*)$/m)?.[1];
            const data = block.match(/^data: (.*)$/m)?.[1];
            if (type) events.push({ type, data: data ? JSON.parse(data) : null });
          }
        }
      } catch { /* aborted */ }
    })();
    const waitFor = async (pred, ms = 3_000) => {
      const deadline = Date.now() + ms;
      while (Date.now() < deadline) {
        const hit = events.find(pred);
        if (hit) return hit;
        await new Promise((r) => setTimeout(r, 20));
      }
      return null;
    };
    const close = async () => { ctrl.abort(); await pump; };
    return { res, events, waitFor, close };
  }

  it('opens an event stream that compression and proxies leave alone', async () => {
    const s = await openStream(MAYA);
    expect(s.res.status).toBe(200);
    expect(s.res.headers.get('content-type')).toMatch(/^text\/event-stream/);
    expect(s.res.headers.get('cache-control')).toBe('no-cache, no-transform');
    expect(s.res.headers.get('content-encoding')).toBeNull();
    expect(await s.waitFor((e) => e.type === 'ready')).not.toBeNull();
    await s.close();
  });

  it('needs a login', async () => {
    const res = await fetch(`${base}/api/events`);
    expect(res.status).toBe(401);
  });

  it('delivers a user\'s events to that user only', async () => {
    const maya = await openStream(MAYA);
    const omar = await openStream(OMAR);
    await maya.waitFor((e) => e.type === 'ready');
    await omar.waitFor((e) => e.type === 'ready');

    await publishToUsers([MAYA.id], { type: 'booking', booking_id: 'b-1', status: 'on_the_way' });

    expect(await maya.waitFor((e) => e.type === 'booking')).toEqual({
      type: 'booking', data: { type: 'booking', booking_id: 'b-1', status: 'on_the_way' },
    });
    expect(await omar.waitFor((e) => e.type === 'booking', 300)).toBeNull();
    await maya.close();
    await omar.close();
  });

  it('pushes a status change to both sides when the worker handles it', async () => {
    const id = await newBooking('16:00');
    const maya = await openStream(MAYA);
    const pat = await openStream(PAT);
    await maya.waitFor((e) => e.type === 'ready');
    await pat.waitFor((e) => e.type === 'ready');

    await put(PAT, id, 'accept');
    // What the worker does with the queued event (no worker in tests).
    const { rows: [msg] } = await query(
      `SELECT topic, payload FROM outbox
        WHERE topic = 'booking.status_changed' AND payload->>'booking_id' = $1
          AND payload->>'to_status' = 'confirmed'`, [id],
    );
    await dispatch(msg);

    const isThis = (e) => e.type === 'booking' && e.data.booking_id === id && e.data.status === 'confirmed';
    expect(await maya.waitFor(isThis)).not.toBeNull();
    expect(await pat.waitFor(isThis)).not.toBeNull();
    // Only the customer got a notification (Pat made the change).
    expect(await maya.waitFor((e) => e.type === 'notification')).not.toBeNull();
    expect(await pat.waitFor((e) => e.type === 'notification', 300)).toBeNull();

    await maya.close();
    await pat.close();
  });

  it('forgets a stream when the browser closes it', async () => {
    // The server notices a closed connection a moment later.
    const settle = async (n) => {
      const deadline = Date.now() + 2_000;
      while (openStreamCount() !== n && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
      return openStreamCount();
    };
    expect(await settle(0)).toBe(0);   // earlier tests' streams are gone too
    const s = await openStream(OMAR);
    await s.waitFor((e) => e.type === 'ready');
    expect(openStreamCount()).toBe(1);
    await s.close();
    expect(await settle(0)).toBe(0);
  });
});

jest.setTimeout(20_000);
