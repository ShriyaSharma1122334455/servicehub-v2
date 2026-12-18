/**
 * @fileoverview The booking → outbox → queue → notifications pipeline.
 *
 * Needs the Docker database with the dev seed (`npm run db:reset`); skipped
 * without DATABASE_URL. Stop the dev worker first (`docker compose stop
 * worker`), or it races these tests for the same outbox rows.
 *
 * The SQS tests also need a queue server: set TEST_SQS_ENDPOINT, e.g.
 * http://localhost:9324 (ElasticMQ from `docker compose up -d sqs`).
 */
import dotenv from 'dotenv';
dotenv.config();

process.env.PORT = '0';

import {
  SQSClient, CreateQueueCommand, DeleteQueueCommand, GetQueueAttributesCommand,
} from '@aws-sdk/client-sqs';

const describeIfDb  = process.env.DATABASE_URL ? describe : describe.skip;
const describeIfSqs = process.env.DATABASE_URL && process.env.TEST_SQS_ENDPOINT ? describe : describe.skip;

const { default: app } = process.env.DATABASE_URL ? await import('../server.js') : { default: null };
const { query, getPool, closePool } = await import('../config/database.js');
const { signAccessToken } = await import('../auth/tokens.js');
const { relayBatch, backoffSeconds, MAX_ATTEMPTS } = await import('../queue/relay.js');
const { dispatch, notificationsFor, formatWhen } = await import('../queue/handlers.js');
const { sendBatch, receive, remove } = await import('../queue/sqs.js');
const { default: request } = await import('supertest');

const PAT  = { id: '01900000-0000-7000-8000-00000000b001', email: 'pat.rivera@example.com', role: 'provider' };
const MAYA = { id: '01900000-0000-7000-8000-00000000c001', email: 'maya.chen@example.com',  role: 'customer' };
const DRAIN_CLEANING = 102;
const NOTE  = 'queue-test';
const PROBE = 'test.queue_probe';   // outbox topic used only by these tests

const tokens = {};
const auth = (user) => ({ Authorization: `Bearer ${tokens[user.id]}` });

// Every message the relay picks up goes straight to its handler.
const publishInline = async (messages) => {
  const sent = [];
  const failed = [];
  for (const m of messages) {
    try { await dispatch(m); sent.push(m.id); } catch (err) { failed.push({ id: m.id, error: err.message }); }
  }
  return { sent, failed };
};
// Relay until nothing is due (leftovers from the seed or earlier runs).
const drain = async () => { while (await relayBatch({ publish: publishInline }) > 0) { /* keep going */ } };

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
    await client.query('DELETE FROM outbox WHERE topic = $1', [PROBE]);
    await client.query('COMMIT');
  } finally {
    client.release();
  }
}

// ── Pure logic: who is told what ──────────────────────────────────────────
describe('notificationsFor (who hears about a booking change)', () => {
  const b = {
    customer_id: 'c', provider_id: 'p', customer_name: 'Maya Chen', business_name: 'Rivera Plumbing',
    service_name: 'Drain cleaning', starts_at: '2026-12-21T14:00:00Z', time_zone: 'America/New_York',
  };
  const who = (event) => notificationsFor(event, b).map((n) => `${n.user_id}:${n.kind}`);

  it('formats the time in the provider\'s time zone', () => {
    expect(formatWhen(b.starts_at, b.time_zone)).toBe('Mon, Dec 21, 9:00 AM');
  });
  it('new request → provider only', () => {
    expect(who({ to_status: 'pending', actor_user_id: 'c' })).toEqual(['p:booking_requested']);
  });
  it('accepted, declined, completed → customer only', () => {
    expect(who({ to_status: 'confirmed', actor_user_id: 'p' })).toEqual(['c:booking_confirmed']);
    expect(who({ to_status: 'declined',  actor_user_id: 'p' })).toEqual(['c:booking_declined']);
    expect(who({ to_status: 'completed', actor_user_id: 'p' })).toEqual(['c:booking_completed']);
  });
  it('cancelled → the other side only; by the system → both', () => {
    expect(who({ to_status: 'cancelled', actor_user_id: 'c' })).toEqual(['p:booking_cancelled']);
    expect(who({ to_status: 'cancelled', actor_user_id: 'p' })).toEqual(['c:booking_cancelled']);
    expect(who({ to_status: 'cancelled', actor_user_id: null })).toEqual(['c:booking_cancelled', 'p:booking_cancelled']);
  });
  it('backs off 2, 4, 8 … seconds, capped at 5 minutes', () => {
    expect([1, 2, 3, 10].map(backoffSeconds)).toEqual([2, 4, 8, 300]);
  });
});

// ── Against the real database ─────────────────────────────────────────────
describeIfDb('booking events → outbox → notifications (real database)', () => {
  let bookingId;

  beforeAll(async () => {
    for (const u of [PAT, MAYA]) tokens[u.id] = await signAccessToken(u);
    await cleanUp();
    await drain();

    // 3 PM on a weekday 7–11 days out, in Pat's time zone.
    const { rows } = await query(
      `SELECT (d::date + time '15:00') AT TIME ZONE 'America/New_York' AS ts
         FROM generate_series((now() AT TIME ZONE 'America/New_York')::date + 7,
                              (now() AT TIME ZONE 'America/New_York')::date + 11, interval '1 day') d
        WHERE extract(isodow FROM d) <= 5 LIMIT 1`,
    );
    const res = await request(app).post('/api/bookings').set(auth(MAYA)).send({
      provider_id: PAT.id, service_id: DRAIN_CLEANING, scheduled_at: rows[0].ts.toISOString(), notes: NOTE,
    });
    expect(res.statusCode).toBe(201);
    bookingId = res.body.data.id;
  });

  afterAll(async () => {
    await cleanUp();
    await closePool();
  });

  const outboxFor = (id) => query(
    `SELECT payload->>'to_status' AS to_status, status FROM outbox
      WHERE topic = 'booking.status_changed' AND payload->>'booking_id' = $1 ORDER BY id`,
    [id],
  );

  it('queues one message per booking change, in the same transaction as the change', async () => {
    expect((await outboxFor(bookingId)).rows).toEqual([{ to_status: 'pending', status: 'pending' }]);

    const accept = await request(app).put(`/api/bookings/${bookingId}/accept`).set(auth(PAT));
    expect(accept.statusCode).toBe(200);
    expect((await outboxFor(bookingId)).rows.map((r) => r.to_status)).toEqual(['pending', 'confirmed']);
  });

  it('relays them, and the handler notifies the right person', async () => {
    await drain();
    expect((await outboxFor(bookingId)).rows.every((r) => r.status === 'sent')).toBe(true);

    const { rows } = await query(
      'SELECT user_id::text, kind FROM notifications WHERE booking_id = $1 ORDER BY created_at',
      [bookingId],
    );
    expect(rows).toEqual([
      { user_id: PAT.id,  kind: 'booking_requested' },
      { user_id: MAYA.id, kind: 'booking_confirmed' },
    ]);
  });

  it('ignores a duplicate delivery (queues deliver at least once)', async () => {
    const { rows: [msg] } = await query(
      `SELECT id, topic, payload FROM outbox
        WHERE payload->>'booking_id' = $1 AND payload->>'to_status' = 'confirmed'`,
      [bookingId],
    );
    await dispatch(msg);
    await dispatch(msg);
    const { rows } = await query('SELECT count(*) AS n FROM notifications WHERE booking_id = $1', [bookingId]);
    expect(rows[0].n).toBe(2);   // still one per person
  });

  it('rejects a message with an unknown topic', async () => {
    await expect(dispatch({ id: 1, topic: 'nobody.listens', payload: {} })).rejects.toThrow(/No handler/);
  });

  it('retries a failed publish with backoff, then gives up after MAX_ATTEMPTS', async () => {
    const { rows: [probe] } = await query(
      "INSERT INTO outbox (topic, payload) VALUES ($1, '{}') RETURNING id", [PROBE],
    );
    const failAll = async (ms) => ({ sent: [], failed: ms.map((m) => ({ id: m.id, error: 'SQS is down' })) });

    expect(await relayBatch({ publish: failAll })).toBe(1);
    let { rows: [row] } = await query(
      `SELECT status, attempts, last_error, available_at > now() + interval '1 second' AS later
         FROM outbox WHERE id = $1`, [probe.id],
    );
    expect(row).toEqual({ status: 'pending', attempts: 1, last_error: 'SQS is down', later: true });
    // Not due yet, so the relay leaves it alone.
    expect(await relayBatch({ publish: failAll })).toBe(0);

    // One attempt left: make it due and fail once more.
    await query('UPDATE outbox SET attempts = $2, available_at = now() WHERE id = $1', [probe.id, MAX_ATTEMPTS - 1]);
    await relayBatch({ publish: failAll });
    ({ rows: [row] } = await query('SELECT status, attempts FROM outbox WHERE id = $1', [probe.id]));
    expect(row).toEqual({ status: 'failed', attempts: MAX_ATTEMPTS });
  });

  it('marks each message of a batch on its own when only some fail', async () => {
    const { rows } = await query(
      "INSERT INTO outbox (topic, payload) VALUES ($1, '{}'), ($1, '{}') RETURNING id", [PROBE],
    );
    const [ok, bad] = rows.map((r) => r.id);
    await relayBatch({ publish: async () => ({ sent: [ok], failed: [{ id: bad, error: 'throttled' }] }) });

    const { rows: after } = await query('SELECT id, status FROM outbox WHERE id = ANY($1) ORDER BY id', [[ok, bad]]);
    expect(after).toEqual([{ id: ok, status: 'sent' }, { id: bad, status: 'pending' }]);
  });

  it('GET /api/notifications shows only your own, newest first, with an unread count', async () => {
    const res = await request(app).get('/api/notifications').set(auth(MAYA));
    expect(res.statusCode).toBe(200);
    const mine = res.body.data.find((n) => n.booking_id === bookingId);
    expect(mine).toMatchObject({ kind: 'booking_confirmed', title: 'Rivera Plumbing accepted your booking', read_at: null });
    expect(res.body.unread_count).toBeGreaterThanOrEqual(1);

    const pat = await request(app).get('/api/notifications').set(auth(PAT));
    expect(pat.body.data.some((n) => n.id === mine.id)).toBe(false);

    expect((await request(app).get('/api/notifications')).statusCode).toBe(401);
  });

  it('POST /api/notifications/read marks them all read', async () => {
    const res = await request(app).post('/api/notifications/read').set(auth(MAYA));
    expect(res.statusCode).toBe(200);
    const after = await request(app).get('/api/notifications').set(auth(MAYA));
    expect(after.body.unread_count).toBe(0);
    expect(after.body.data.every((n) => n.read_at !== null)).toBe(true);
  });
});

// ── Against a real SQS-compatible server ──────────────────────────────────
describeIfSqs('SQS round trip and dead-letter queue (ElasticMQ)', () => {
  const client = new SQSClient({
    region: 'us-east-1',
    endpoint: process.env.TEST_SQS_ENDPOINT,
    credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
  });
  const suffix = Date.now();
  let mainUrl;
  let dlqUrl;

  beforeAll(async () => {
    dlqUrl = (await client.send(new CreateQueueCommand({ QueueName: `test-dlq-${suffix}` }))).QueueUrl;
    const { Attributes } = await client.send(new GetQueueAttributesCommand({
      QueueUrl: dlqUrl, AttributeNames: ['QueueArn'],
    }));
    mainUrl = (await client.send(new CreateQueueCommand({
      QueueName: `test-main-${suffix}`,
      Attributes: {
        VisibilityTimeout: '1',
        // After 2 failed receives, SQS moves the message to the DLQ.
        RedrivePolicy: JSON.stringify({ deadLetterTargetArn: Attributes.QueueArn, maxReceiveCount: 2 }),
      },
    }))).QueueUrl;
  });

  afterAll(async () => {
    for (const url of [mainUrl, dlqUrl]) {
      if (url) await client.send(new DeleteQueueCommand({ QueueUrl: url })).catch(() => {});
    }
    client.destroy();
    await closePool();
  });

  it('sends a batch and receives the same message back', async () => {
    const msg = { id: 41, topic: 'booking.status_changed', payload: { booking_id: 'x' }, created_at: 'now' };
    const result = await sendBatch([msg], { client, url: mainUrl });
    expect(result).toEqual({ sent: [41], failed: [] });

    const [got] = await receive({ client, url: mainUrl, waitSeconds: 2 });
    expect(JSON.parse(got.Body)).toEqual(msg);
    expect(got.MessageAttributes).toBeUndefined();   // not requested; topic is in the body too
    await remove(got.ReceiptHandle, { client, url: mainUrl });
  });

  it('moves a message that keeps failing to the dead-letter queue', async () => {
    await sendBatch([{ id: 42, topic: 'nobody.listens', payload: {} }], { client, url: mainUrl });

    // Receive it twice without deleting it (as if the handler failed twice).
    for (let i = 0; i < 2; i += 1) {
      const msgs = await receive({ client, url: mainUrl, waitSeconds: 2 });
      expect(msgs).toHaveLength(1);
      await new Promise((r) => { setTimeout(r, 1200); });   // let the 1 s visibility timeout pass
    }
    // A third receive finds nothing: SQS moved it to the DLQ instead.
    expect(await receive({ client, url: mainUrl, waitSeconds: 1 })).toHaveLength(0);
    const [dead] = await receive({ client, url: dlqUrl, waitSeconds: 2 });
    expect(JSON.parse(dead.Body).id).toBe(42);
  });
});
