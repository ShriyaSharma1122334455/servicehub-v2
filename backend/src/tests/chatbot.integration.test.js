/**
 * @fileoverview The chat assistant and complaint filing, against a real
 * PostgreSQL database with a scripted fake model (no calls to Google).
 *
 * The fake model's replies are queued per test: a text answer, or a
 * functionCall that makes the server run a tool. What the server sends back
 * to the model (the tool results) is checked too.
 *
 * Needs the Docker database with the dev seed. Skipped without DATABASE_URL.
 */
import { jest } from '@jest/globals';
import dotenv from 'dotenv';
dotenv.config();

process.env.PORT = '0';

const describeIfDb = process.env.DATABASE_URL ? describe : describe.skip;

// ── Fake model ──────────────────────────────────────────────────────────────
class LlmError extends Error {
  constructor(message, { retryable = false } = {}) { super(message); this.retryable = retryable; }
}
const generate = jest.fn();
jest.unstable_mockModule('../services/llmService.js', () => ({
  generate,
  isLlmConfigured: () => true,
  LlmError,
  DEFAULT_CHAT_MODEL: 'fake',
}));

const say = (text) => ({ parts: [{ text }] });
const call = (name, args = {}) => ({ parts: [{ functionCall: { name, args } }] });
// What the server sent back for tool calls in request n (0-based).
const toolResults = (n) => generate.mock.calls[n][0].contents.at(-1).parts.map((p) => p.functionResponse);

const { default: app } = process.env.DATABASE_URL ? await import('../server.js') : { default: null };
const { query, closePool } = await import('../config/database.js');
const { signAccessToken } = await import('../auth/tokens.js');
const { default: request } = await import('supertest');

const PAT  = { id: '01900000-0000-7000-8000-00000000b001', email: 'pat.rivera@example.com',  role: 'provider' };
const MAYA = { id: '01900000-0000-7000-8000-00000000c001', email: 'maya.chen@example.com',   role: 'customer' };
const OMAR = { id: '01900000-0000-7000-8000-00000000c002', email: 'omar.hassan@example.com', role: 'customer' };
const MARK = 'jest-chat-test';

const tokens = {};
const chat = (user, messages) => request(app).post('/api/chatbot/message')
  .set('Authorization', `Bearer ${tokens[user.id]}`).send({ messages });
const ask = (user, text) => chat(user, [{ role: 'user', text }]);
const file = (user, body) => request(app).post('/api/complaints')
  .set('Authorization', `Bearer ${tokens[user.id]}`).send(body);

let mayaBooking;
let omarBooking;

describeIfDb('chat assistant + complaints (real database, fake model)', () => {
  beforeAll(async () => {
    for (const u of [PAT, MAYA, OMAR]) tokens[u.id] = await signAccessToken(u);
    const pick = async (id) => (await query(
      'SELECT id FROM bookings WHERE customer_id = $1 ORDER BY lower(scheduled_period) LIMIT 1', [id],
    )).rows[0].id;
    mayaBooking = await pick(MAYA.id);
    omarBooking = await pick(OMAR.id);
  });

  beforeEach(() => generate.mockReset());

  afterAll(async () => {
    await query('DELETE FROM complaints WHERE description LIKE $1', [`%${MARK}%`]);
    await closePool();
  });

  // ── Chat ────────────────────────────────────────────────────────────────
  it('answers in text when no tool is needed', async () => {
    generate.mockResolvedValueOnce(say('Hi! How can I help?'));
    const res = await ask(MAYA, 'hello');
    expect(res.statusCode).toBe(200);
    expect(res.body.data).toEqual({ reply: 'Hi! How can I help?', draft: null, tools_used: [] });
    // The system prompt knows who is asking; customers get all five tools.
    const req = generate.mock.calls[0][0];
    expect(req.system).toMatch(/Maya/);
    expect(req.tools.map((t) => t.name)).toContain('draft_complaint');
  });

  it('runs a tool for the signed-in user only and sends the result back', async () => {
    generate
      .mockResolvedValueOnce(call('list_my_bookings'))
      .mockResolvedValueOnce(say('You have bookings.'));
    const res = await ask(MAYA, 'my bookings?');
    expect(res.body.data.tools_used).toEqual(['list_my_bookings']);

    const [result] = toolResults(1);
    expect(result.name).toBe('list_my_bookings');
    const ids = result.response.bookings.map((b) => b.id);
    expect(ids).toContain(mayaBooking);
    expect(ids).not.toContain(omarBooking);
    // The model's own turn went back unchanged before the result.
    expect(generate.mock.calls[1][0].contents.at(-2)).toEqual({ role: 'model', parts: call('list_my_bookings').parts });
  });

  it("won't show another customer's booking even if the model asks for it", async () => {
    generate
      .mockResolvedValueOnce(call('get_booking_details', { booking_id: omarBooking }))
      .mockResolvedValueOnce(say('Not found.'));
    await ask(MAYA, 'show me that booking');
    expect(toolResults(1)[0].response).toEqual({ error: 'No such booking for this user.' });
  });

  it('finds services with their price range', async () => {
    generate
      .mockResolvedValueOnce(call('find_services', { query: 'drain' }))
      .mockResolvedValueOnce(say('Drain cleaning starts at …'));
    await ask(MAYA, 'how much to unclog a drain');
    const { services } = toolResults(1)[0].response;
    expect(services[0]).toMatchObject({ name: 'Drain cleaning', category: 'Plumbing' });
    expect(services[0].price_range).toMatch(/^\$\d+/);
  });

  // ── Complaints: drafted by the assistant, filed by the customer ──────────
  it('drafts a complaint for the customer to confirm, and saves nothing', async () => {
    generate
      .mockResolvedValueOnce(call('draft_complaint', {
        booking_id: mayaBooking, category: 'quality',
        subject: 'Sink still slow', description: `Still draining slowly after the visit. ${MARK}`,
      }))
      .mockResolvedValueOnce(say('Please check the card and press File complaint.'));
    const before = (await query('SELECT count(*)::int AS n FROM complaints')).rows[0].n;

    const res = await ask(MAYA, 'my sink is still slow, please report it');
    expect(res.body.data.draft).toMatchObject({ booking_id: mayaBooking, category: 'quality' });
    expect(res.body.data.draft.booking_label).toMatch(/·/);
    expect((await query('SELECT count(*)::int AS n FROM complaints')).rows[0].n).toBe(before);
  });

  it("won't draft a complaint about someone else's booking", async () => {
    generate
      .mockResolvedValueOnce(call('draft_complaint', {
        booking_id: omarBooking, category: 'no_show', subject: 'No one came', description: `Nobody showed up. ${MARK}`,
      }))
      .mockResolvedValueOnce(say('I could not find that booking.'));
    const res = await ask(MAYA, 'report it');
    expect(res.body.data.draft).toBeNull();
    expect(toolResults(1)[0].response.error).toMatch(/No booking/);
  });

  it('providers have no complaint tool, even if the model tries one', async () => {
    generate
      .mockResolvedValueOnce(call('draft_complaint', { booking_id: mayaBooking }))
      .mockResolvedValueOnce(say('I can help with your bookings.'));
    const res = await ask(PAT, 'file a complaint');
    expect(generate.mock.calls[0][0].tools.map((t) => t.name)).not.toContain('draft_complaint');
    expect(toolResults(1)[0].response).toEqual({ error: 'No tool called draft_complaint.' });
    expect(res.body.data.draft).toBeNull();
  });

  it('stops after a few tool rounds if the model keeps calling tools', async () => {
    generate.mockResolvedValue(call('list_my_complaints'));
    const res = await ask(MAYA, 'loop forever');
    expect(res.statusCode).toBe(200);
    expect(generate).toHaveBeenCalledTimes(5);   // 4 tool rounds + the last turn
    expect(res.body.data.reply).toMatch(/could not work that out/);
  });

  it('a filed complaint gets a CMP reference; the assistant then lists it', async () => {
    const res = await file(MAYA, {
      booking_id: mayaBooking, category: 'damage',
      subject: 'Water on the kitchen floor', description: `Left water everywhere. ${MARK}`,
    });
    expect(res.statusCode).toBe(201);
    expect(res.body.data.reference).toMatch(/^CMP-\d{6,}$/);
    expect(res.body.data.status).toBe('open');

    const { rows } = await query('SELECT type, priority, subject FROM complaints WHERE id = $1', [res.body.data.id]);
    expect(rows[0]).toEqual({ type: 'incident', priority: 'high', subject: '[Damage to my home] Water on the kitchen floor' });

    generate
      .mockResolvedValueOnce(call('list_my_complaints'))
      .mockResolvedValueOnce(say('Here are your complaints.'));
    await ask(MAYA, 'status of my complaint?');
    const refs = toolResults(1)[0].response.complaints.map((c) => c.reference);
    expect(refs).toContain(res.body.data.reference);
  });

  it("filing is checked again: not someone else's booking, not a provider, valid fields", async () => {
    const body = { booking_id: omarBooking, category: 'other', subject: 'Hello there', description: `Testing it. ${MARK}` };
    expect((await file(MAYA, body)).statusCode).toBe(400);
    expect((await file(PAT, { ...body, booking_id: mayaBooking })).statusCode).toBe(403);
    expect((await file(MAYA, { ...body, booking_id: mayaBooking, category: 'angry' })).statusCode).toBe(400);
    expect((await file(MAYA, { ...body, booking_id: mayaBooking, description: 'short' })).statusCode).toBe(400);
  });

  // ── Input and errors ─────────────────────────────────────────────────────
  it('checks the request', async () => {
    expect((await chat(MAYA, [{ role: 'assistant', text: 'hi' }])).statusCode).toBe(400);
    expect((await ask(MAYA, 'x'.repeat(1001))).statusCode).toBe(400);
    expect((await chat(MAYA, [])).statusCode).toBe(400);
    expect((await request(app).post('/api/chatbot/message').send({ messages: [{ role: 'user', text: 'hi' }] })).statusCode).toBe(401);
    expect(generate).not.toHaveBeenCalled();
  });

  it('sends only the last 12 messages to the model', async () => {
    generate.mockResolvedValueOnce(say('ok'));
    const messages = Array.from({ length: 21 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: `m${i}` }));
    await chat(MAYA, messages);
    const sent = generate.mock.calls[0][0].contents;
    expect(sent).toHaveLength(12);
    expect(sent.at(-1).parts[0].text).toBe('m20');
  });

  it('a busy model gives a friendly 503', async () => {
    generate.mockRejectedValueOnce(new LlmError('429', { retryable: true }));
    const res = await ask(MAYA, 'hi');
    expect(res.statusCode).toBe(503);
    expect(res.body.error).toMatch(/busy/);
  });
});
