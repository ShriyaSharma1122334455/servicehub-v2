/**
 * @fileoverview The admin support queue against a real database: who can see
 * it, filters and order, and working a complaint from open to resolved (and
 * the customer's notifications along the way).
 *
 * Needs the Docker database with the dev seed. Skipped without DATABASE_URL.
 * Complaints made here have subjects starting "admin-test" and are removed after.
 */
import dotenv from 'dotenv';
dotenv.config();

process.env.PORT = '0';

const describeIfDb = process.env.DATABASE_URL ? describe : describe.skip;

const { default: app } = process.env.DATABASE_URL ? await import('../server.js') : { default: null };
const { query, closePool } = await import('../config/database.js');
const { signAccessToken } = await import('../auth/tokens.js');
const { default: request } = await import('supertest');

const ADMIN = { id: '01900000-0000-7000-8000-00000000a001', email: 'admin@example.com', role: 'admin' };
const MAYA  = { id: '01900000-0000-7000-8000-00000000c001', email: 'maya.chen@example.com', role: 'customer' };
const PAT   = { id: '01900000-0000-7000-8000-00000000b001', email: 'pat.rivera@example.com', role: 'provider' };
const MAYA_BOOKING = '01900000-0000-7000-8000-00000000e001';   // her past drain cleaning

let adminToken;
let mayaToken;
let patToken;
const as = (token) => ({ Authorization: `Bearer ${token}` });
const list = (qs = {}) => request(app).get('/api/admin/complaints').query(qs).set(as(adminToken));
const patch = (id, body, token = adminToken) =>
  request(app).patch(`/api/admin/complaints/${id}`).set(as(token)).send(body);

async function cleanUp() {
  const { rows } = await query("SELECT reference FROM complaints WHERE subject LIKE 'admin-test%'");
  for (const { reference } of rows) {
    await query('DELETE FROM notifications WHERE title LIKE $1', [`%${reference}%`]);
  }
  await query("DELETE FROM complaints WHERE subject LIKE 'admin-test%'");
}

async function file(subject, { priority = 'medium', type = 'complaint', booking = null } = {}) {
  const { rows } = await query(
    `INSERT INTO complaints (user_id, booking_id, type, subject, description, priority)
     VALUES ($1, $2, $3, $4, 'Filed by the admin complaints test.', $5)
     RETURNING id, reference`,
    [MAYA.id, booking, type, subject, priority],
  );
  return rows[0];
}

const notificationsFor = async (reference) => (await query(
  'SELECT kind, title, body, booking_id FROM notifications WHERE user_id = $1 AND title LIKE $2 ORDER BY created_at',
  [MAYA.id, `%${reference}%`],
)).rows;

describeIfDb('admin complaints (real database)', () => {
  let late;     // medium, about a booking
  let unsafe;   // urgent

  beforeAll(async () => {
    await cleanUp();
    adminToken = await signAccessToken(ADMIN);
    mayaToken = await signAccessToken(MAYA);
    patToken = await signAccessToken(PAT);
    late = await file('admin-test plumber was late', { booking: MAYA_BOOKING });
    unsafe = await file('admin-test exposed wires left', { priority: 'urgent', type: 'incident' });
  });

  afterAll(async () => {
    await cleanUp();
    await closePool();
  });

  it('only admins can see or change the queue', async () => {
    expect((await request(app).get('/api/admin/complaints')).statusCode).toBe(401);
    expect((await request(app).get('/api/admin/complaints').set(as(mayaToken))).statusCode).toBe(403);
    expect((await request(app).get('/api/admin/complaints').set(as(patToken))).statusCode).toBe(403);
    expect((await patch(late.id, { status: 'closed', resolution_note: 'nope' }, mayaToken)).statusCode).toBe(403);
  });

  it('shows waiting work by default, most urgent first, with who filed it and the booking', async () => {
    const res = await list();
    expect(res.statusCode).toBe(200);
    const refs = res.body.data.complaints.map((c) => c.reference);
    expect(refs.indexOf(unsafe.reference)).toBeLessThan(refs.indexOf(late.reference));
    expect(res.body.data.complaints.every((c) => ['open', 'in_progress'].includes(c.status))).toBe(true);

    const row = res.body.data.complaints.find((c) => c.id === late.id);
    expect(row.filed_by).toMatchObject({ name: 'Maya Chen', role: 'customer' });
    expect(row.booking).toMatchObject({ id: MAYA_BOOKING, service: expect.any(String), provider: expect.any(String) });
    expect(row.assigned_to).toBeNull();
    expect(res.body.data.counts.open).toBeGreaterThanOrEqual(2);
  });

  it('filters by status, type and text; the text is matched literally', async () => {
    const resolved = await list({ status: 'resolved' });
    expect(resolved.body.data.complaints.every((c) => c.status === 'resolved')).toBe(true);

    const incidents = await list({ type: 'incident' });
    expect(incidents.body.data.complaints.map((c) => c.id)).toContain(unsafe.id);
    expect(incidents.body.data.complaints.map((c) => c.id)).not.toContain(late.id);

    expect((await list({ q: late.reference })).body.data.complaints.map((c) => c.id)).toEqual([late.id]);
    expect((await list({ q: 'maya.chen' })).body.data.complaints.map((c) => c.id)).toEqual(expect.arrayContaining([late.id, unsafe.id]));
    expect((await list({ q: '%' })).body.data.complaints).toHaveLength(0);
    expect((await list({ status: 'pending' })).statusCode).toBe(400);
  });

  it('checks the update: unknown fields, empty body, bad ids', async () => {
    expect((await patch(late.id, {})).statusCode).toBe(400);
    expect((await patch(late.id, { status: 'done' })).statusCode).toBe(400);
    expect((await patch(late.id, { refund_cents: 500 })).statusCode).toBe(400);
    expect((await patch('not-a-uuid', { status: 'in_progress' })).statusCode).toBe(404);
    expect((await patch('01900000-0000-7000-8000-0000000fffff', { status: 'in_progress' })).statusCode).toBe(404);
  });

  it('starting work assigns it to that admin and tells the customer', async () => {
    const res = await patch(late.id, { status: 'in_progress', priority: 'high' });
    expect(res.statusCode).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'in_progress', priority: 'high', assigned_to: { name: 'Alex Admin' } });

    const notes = await notificationsFor(late.reference);
    expect(notes).toEqual([expect.objectContaining({
      kind: 'complaint_in_progress', booking_id: MAYA_BOOKING, title: `Your complaint ${late.reference} is being looked at`,
    })]);
  });

  it('changing only the priority sends no notification', async () => {
    expect((await patch(late.id, { priority: 'urgent' })).statusCode).toBe(200);
    expect(await notificationsFor(late.reference)).toHaveLength(1);
  });

  it('resolving needs a note for the customer', async () => {
    const res = await patch(late.id, { status: 'resolved' });
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toMatch(/resolution note/);
    expect((await patch(late.id, { status: 'resolved', resolution_note: '   ' })).statusCode).toBe(400);
  });

  it('resolving saves the note, stamps the time and sends the note to the customer', async () => {
    const note = 'We refunded the call-out fee and spoke to the provider about timing.';
    const res = await patch(late.id, { status: 'resolved', resolution_note: note });
    expect(res.statusCode).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'resolved', resolution_note: note });
    expect(res.body.data.resolved_at).not.toBeNull();

    const notes = await notificationsFor(late.reference);
    expect(notes.at(-1)).toMatchObject({ kind: 'complaint_resolved', body: note });
  });

  it('reopening clears the resolved time; the note stays for the next attempt', async () => {
    const res = await patch(late.id, { status: 'open' });
    expect(res.statusCode).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'open', resolved_at: null });
    expect((await notificationsFor(late.reference)).at(-1).kind).toBe('complaint_open');
  });

  it('an admin can take a complaint and hand it back', async () => {
    expect((await patch(unsafe.id, { assigned_to_me: true })).body.data.assigned_to).toMatchObject({ id: ADMIN.id });
    expect((await patch(unsafe.id, { assigned_to_me: false })).body.data.assigned_to).toBeNull();
    // Neither changed the status, so the customer wasn't told anything.
    expect(await notificationsFor(unsafe.reference)).toHaveLength(0);
  });

  it('closing works without a booking too, and leaves the waiting list', async () => {
    const res = await patch(unsafe.id, { status: 'closed', resolution_note: 'Electrician made it safe the same day.' });
    expect(res.statusCode).toBe(200);
    expect((await notificationsFor(unsafe.reference))[0]).toMatchObject({ kind: 'complaint_closed', booking_id: null });
    expect((await list()).body.data.complaints.map((c) => c.id)).not.toContain(unsafe.id);
  });
});
