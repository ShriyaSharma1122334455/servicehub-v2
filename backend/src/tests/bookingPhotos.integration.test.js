/**
 * @fileoverview A photo on a booking → background AI assessment → provider.
 *
 * Needs the Docker database with the dev seed (`npm run db:reset`); skipped
 * without DATABASE_URL. Stop the dev worker first (`docker compose stop
 * worker`), or it picks up the queued messages these tests handle themselves.
 * VDA is not called: global.fetch is replaced with a fake VDA per test.
 */
import { jest } from '@jest/globals';
import dotenv from 'dotenv';
dotenv.config();

process.env.PORT = '0';
process.env.VDA_SERVICE_URL = 'http://vda.test:8000';
process.env.VDA_SERVICE_API_KEY = 'test-service-token-123';
delete process.env.GEMINI_API_KEY;   // service ranking: keyword matching only
delete process.env.GOOGLE_API_KEY;

const describeIfDb = process.env.DATABASE_URL ? describe : describe.skip;

const { default: app } = process.env.DATABASE_URL ? await import('../server.js') : { default: null };
const { query, getPool, closePool } = await import('../config/database.js');
const { signAccessToken } = await import('../auth/tokens.js');
const { dispatch } = await import('../queue/handlers.js');
const { InProgressElsewhere } = await import('../queue/assessmentHandler.js');
const { parseConfidence } = await import('../services/vdaClient.js');
const { default: request } = await import('supertest');

const PAT  = { id: '01900000-0000-7000-8000-00000000b001', email: 'pat.rivera@example.com',  role: 'provider' };
const MAYA = { id: '01900000-0000-7000-8000-00000000c001', email: 'maya.chen@example.com',   role: 'customer' };
const OMAR = { id: '01900000-0000-7000-8000-00000000c002', email: 'omar.hassan@example.com', role: 'customer' };
const LEAK_REPAIR = 101;
const NOTE = 'photo-test: the pipe under the sink is dripping';

// Smallest valid JPEG and PNG (the server checks the file's real type).
const JPEG = Buffer.from(
  'ffd8ffe000104a46494600010100000100010000ffdb004300080606070605080707070909080a0c140d0c0b0b0c1912130f141d1a1f1e1d1a1c1c20242e2720222c231c1c2837292c30313434341f27393d38323c2e333432ffc0000b080001000101011100ffc4001f0000010501010101010100000000000000000102030405060708090a0bffc400b5100002010303020403050504040000017d01020300041105122131410613516107227114328191a1082342b1c11552d1f02433627282090a161718191a25262728292a3435363738393a434445464748494a535455565758595a636465666768696a737475767778797a838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae1e2e3e4e5e6e7e8e9eaf1f2f3f4f5f6f7f8f9faffda0008010100003f00fbd3ffd9',
  'hex',
);

const tokens = {};
const auth = (user) => ({ Authorization: `Bearer ${tokens[user.id]}` });

const GOOD_VDA = {
  assessment: 'Water is leaking from a pipe joint and has stained the wall. A puddle has formed.',
  recommendation: 'Hire a plumber to fix the leaking pipe, then repair the drywall.',
  estimated_cost_usd: '$250-$600',
  confidence_score: '85%',
};
/** Replace fetch with a fake VDA answering `status` and `body`; returns the mock. */
const fakeVda = (status, body) => {
  const mock = jest.fn().mockResolvedValue(new Response(JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json' },
  }));
  global.fetch = mock;
  return mock;
};
const realFetch = global.fetch;

async function cleanUp() {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL session_replication_role = replica');
    const { rows } = await client.query(
      'SELECT id::text, damage_assessment_id::text AS aid FROM bookings WHERE customer_notes = $1', [NOTE],
    );
    const ids = rows.map((r) => r.id);
    const aids = rows.map((r) => r.aid).filter(Boolean);
    if (ids.length) {
      await client.query('DELETE FROM notifications WHERE booking_id = ANY($1::uuid[])', [ids]);
      await client.query('DELETE FROM booking_events WHERE booking_id = ANY($1::uuid[])', [ids]);
      await client.query("DELETE FROM outbox WHERE payload->>'booking_id' = ANY($1::text[])", [ids]);
      await client.query('DELETE FROM bookings WHERE id = ANY($1::uuid[])', [ids]);
    }
    if (aids.length) await client.query('DELETE FROM damage_assessments WHERE id = ANY($1::uuid[])', [aids]);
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
async function newBooking(hhmm) {
  const res = await request(app).post('/api/bookings').set(auth(MAYA)).send({
    provider_id: PAT.id, service_id: LEAK_REPAIR, scheduled_at: await slot(hhmm), notes: NOTE,
  });
  expect(res.statusCode).toBe(201);
  return res.body.data.id;
}
const upload = (user, bookingId, bytes = JPEG, name = 'leak.jpg') =>
  request(app).post(`/api/bookings/${bookingId}/photo`).set(auth(user)).attach('photo', bytes, name);

const messageFor = async (bookingId) => {
  const { rows: [m] } = await query(
    "SELECT topic, payload FROM outbox WHERE topic = 'assessment.requested' AND payload->>'booking_id' = $1",
    [bookingId],
  );
  return m;
};
const assessmentOf = async (bookingId) => {
  const { rows: [a] } = await query(
    `SELECT da.* FROM damage_assessments da JOIN bookings b ON b.damage_assessment_id = da.id WHERE b.id = $1`,
    [bookingId],
  );
  return a;
};

describe('parseConfidence', () => {
  it('reads percentages and ratios, rejects nonsense', () => {
    expect(parseConfidence('85%')).toBe(0.85);
    expect(parseConfidence('0.7')).toBe(0.7);
    expect(parseConfidence(90)).toBe(0.9);
    expect(parseConfidence('high')).toBeNull();
    expect(parseConfidence('250%')).toBeNull();
  });
});

describeIfDb('booking photos (real database, fake VDA)', () => {
  let bookingId;

  beforeAll(async () => {
    for (const u of [PAT, MAYA, OMAR]) tokens[u.id] = await signAccessToken(u);
    await cleanUp();
    bookingId = await newBooking('09:00');
  });

  afterEach(() => { global.fetch = realFetch; });

  afterAll(async () => {
    await cleanUp();
    await closePool();
  });

  // ── Upload ──────────────────────────────────────────────────────────────
  it('accepts a photo at once (202) and queues the assessment', async () => {
    const res = await upload(MAYA, bookingId);
    expect(res.statusCode).toBe(202);
    expect(res.body.data.assessment.status).toBe('pending');

    const msg = await messageFor(bookingId);
    expect(msg.payload).toEqual({ assessment_id: res.body.data.assessment.id, booking_id: bookingId });

    const booking = await request(app).get(`/api/bookings/${bookingId}`).set(auth(PAT));
    expect(booking.body.data.assessment).toMatchObject({ status: 'pending', summary: null });
  });

  it('allows one photo per booking (409)', async () => {
    expect((await upload(MAYA, bookingId)).statusCode).toBe(409);
  });

  it('refuses providers (403), other customers (404) and non-images (400)', async () => {
    expect((await upload(PAT, bookingId)).statusCode).toBe(403);
    expect((await upload(OMAR, bookingId)).statusCode).toBe(404);
    const other = await newBooking('14:00');
    expect((await upload(MAYA, other, Buffer.from('<?php echo 1; ?>'), 'leak.jpg')).statusCode).toBe(400);
  });

  it('refuses photos on a booking that is no longer pending (409)', async () => {
    const id = await newBooking('15:00');
    await request(app).put(`/api/bookings/${id}/accept`).set(auth(PAT));
    expect((await upload(MAYA, id)).statusCode).toBe(409);
  });

  it('shows the photo to the customer and the provider only', async () => {
    for (const user of [MAYA, PAT]) {
      const res = await request(app).get(`/api/bookings/${bookingId}/photo`).set(auth(user)).buffer(true);
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toBe('image/jpeg');
      expect(res.headers['cache-control']).toBe('private, max-age=3600');
      expect(Buffer.compare(res.body, JPEG)).toBe(0);
    }
    expect((await request(app).get(`/api/bookings/${bookingId}/photo`).set(auth(OMAR))).statusCode).toBe(404);
  });

  // ── Background job ──────────────────────────────────────────────────────
  it('leaves the assessment pending and retries later when VDA is busy', async () => {
    fakeVda(503, { detail: 'Service temporarily unavailable.' });
    const msg = await messageFor(bookingId);

    await expect(dispatch(msg)).rejects.toMatchObject({ retryable: true });
    const a = await assessmentOf(bookingId);
    expect(a.status).toBe('pending');
    expect(a.processing_started_at).toBeNull();   // claim released for the retry
  });

  it('backs off while another worker is on it', async () => {
    const a = await assessmentOf(bookingId);
    await query('UPDATE damage_assessments SET processing_started_at = now() WHERE id = $1', [a.id]);
    const vda = fakeVda(200, GOOD_VDA);

    await expect(dispatch(await messageFor(bookingId))).rejects.toBeInstanceOf(InProgressElsewhere);
    expect(vda).not.toHaveBeenCalled();   // no second (paid) AI call
    await query('UPDATE damage_assessments SET processing_started_at = NULL WHERE id = $1', [a.id]);
  });

  it('saves the assessment, suggests services and tells the provider', async () => {
    const vda = fakeVda(200, GOOD_VDA);
    await dispatch(await messageFor(bookingId));

    const [url, init] = vda.mock.calls[0];
    expect(url).toBe('http://vda.test:8000/assess');
    expect(init.headers['X-Service-Token']).toBe('test-service-token-123');
    expect(init.body.get('task')).toContain('pipe under the sink');   // the customer's notes

    const res = await request(app).get(`/api/bookings/${bookingId}`).set(auth(PAT));
    expect(res.body.data.assessment).toMatchObject({
      status: 'completed',
      summary: GOOD_VDA.assessment,
      recommendation: GOOD_VDA.recommendation,
      estimated_cost: '$250-$600',
      confidence: 0.85,
    });
    expect(res.body.data.assessment.suggested_services[0]).toEqual({ id: LEAK_REPAIR, name: 'Leak repair' });

    const { rows } = await query(
      "SELECT user_id::text, title FROM notifications WHERE booking_id = $1 AND kind = 'assessment_ready'",
      [bookingId],
    );
    expect(rows).toEqual([{ user_id: PAT.id, title: 'Photo assessment ready' }]);
  });

  it('ignores a duplicate delivery: no second AI call or notification', async () => {
    const vda = fakeVda(200, GOOD_VDA);
    const result = await dispatch(await messageFor(bookingId));

    expect(result).toEqual({ skipped: 'already completed' });
    expect(vda).not.toHaveBeenCalled();
    const { rows } = await query(
      "SELECT count(*)::int AS n FROM notifications WHERE booking_id = $1 AND kind = 'assessment_ready'",
      [bookingId],
    );
    expect(rows[0].n).toBe(1);
  });

  it('marks it failed, without retrying, when VDA rejects the photo', async () => {
    const id = await newBooking('10:30');
    expect((await upload(MAYA, id)).statusCode).toBe(202);
    fakeVda(400, { detail: 'Image failed safety checks.' });

    await expect(dispatch(await messageFor(id))).resolves.toMatchObject({ failed: expect.any(String) });
    const a = await assessmentOf(id);
    expect(a.status).toBe('failed');
    expect(a.error_message).toMatch(/VDA answered 400/);
  });
});
