/**
 * @fileoverview PUT /api/users/me against a real PostgreSQL database.
 *
 * Needs the Docker database with the dev seed (`npm run db:reset`). Skipped
 * when DATABASE_URL isn't set. Edits a seeded customer and provider, and puts
 * their original values back afterwards.
 */

import dotenv from 'dotenv';
dotenv.config();

process.env.PORT = '0';

const describeIfDb = process.env.DATABASE_URL ? describe : describe.skip;

const { default: app } = process.env.DATABASE_URL ? await import('../server.js') : { default: null };
const { query, closePool } = await import('../config/database.js');
const { signAccessToken } = await import('../auth/tokens.js');
const { default: request } = await import('supertest');

const PAT  = { id: '01900000-0000-7000-8000-00000000b001', email: 'pat.rivera@example.com',  role: 'provider' };
const OMAR = { id: '01900000-0000-7000-8000-00000000c002', email: 'omar.hassan@example.com', role: 'customer' };

const tokens = {};
const put = (user, body) => request(app).put('/api/users/me').set('Authorization', `Bearer ${tokens[user.id]}`).send(body);

let original;

describeIfDb('PUT /api/users/me (real database)', () => {
  beforeAll(async () => {
    for (const u of [PAT, OMAR]) tokens[u.id] = await signAccessToken(u);
    const { rows: users } = await query(
      'SELECT id, full_name, phone, dob FROM users WHERE id = ANY($1::uuid[])', [[PAT.id, OMAR.id]],
    );
    const { rows: prov } = await query(
      'SELECT business_name, description, years_experience FROM providers WHERE user_id = $1', [PAT.id],
    );
    original = { users, provider: prov[0] };
  });

  afterAll(async () => {
    for (const u of original.users) {
      await query('UPDATE users SET full_name = $2, phone = $3, dob = $4 WHERE id = $1',
        [u.id, u.full_name, u.phone, u.dob]);
    }
    const p = original.provider;
    await query('UPDATE providers SET business_name = $2, description = $3, years_experience = $4 WHERE user_id = $1',
      [PAT.id, p.business_name, p.description, p.years_experience]);
    await closePool();
  });

  it('a customer updates name, phone and birthday; the answer is the fresh profile', async () => {
    const res = await put(OMAR, { full_name: 'Omar H. Hassan', phone: '(973) 555-0188', dob: '1988-03-14' });
    expect(res.statusCode).toBe(200);
    expect(res.body.data).toMatchObject({
      type: 'user', full_name: 'Omar H. Hassan', phone: '+19735550188', dob: '1988-03-14',
    });
    const me = await request(app).get('/api/users/me').set('Authorization', `Bearer ${tokens[OMAR.id]}`);
    expect(me.body.data.full_name).toBe('Omar H. Hassan');
  });

  it('an empty string clears an optional field', async () => {
    const res = await put(OMAR, { phone: '' });
    expect(res.statusCode).toBe(200);
    expect(res.body.data.phone).toBeNull();
  });

  it('only changes the fields sent', async () => {
    const res = await put(OMAR, { dob: '1985-07-02' });
    expect(res.body.data).toMatchObject({ full_name: 'Omar H. Hassan', dob: '1985-07-02' });
  });

  it('answers 400 with an error per field', async () => {
    const res = await put(OMAR, { full_name: 'O', phone: '12', dob: '2015-01-01' });
    expect(res.statusCode).toBe(400);
    expect(Object.keys(res.body.errors).sort()).toEqual(['dob', 'full_name', 'phone']);
  });

  it("won't change email or role", async () => {
    const res = await put(OMAR, { role: 'admin' });
    expect(res.statusCode).toBe(400);
    const { rows } = await query('SELECT role FROM users WHERE id = $1', [OMAR.id]);
    expect(rows[0].role).toBe('customer');
  });

  it('a customer has no business details to edit', async () => {
    const res = await put(OMAR, { business_name: 'Omar Co' });
    expect(res.statusCode).toBe(403);
  });

  it('an empty body is 400', async () => {
    expect((await put(OMAR, {})).statusCode).toBe(400);
  });

  it('needs a login', async () => {
    expect((await request(app).put('/api/users/me').send({ full_name: 'X Y' })).statusCode).toBe(401);
  });

  it('a provider updates their name and business details together', async () => {
    const res = await put(PAT, {
      full_name: 'Pat Rivera',
      business_name: 'Rivera Plumbing & Heating',
      description: 'Family-run plumbers serving Essex County since 2009.',
      years_experience: 17,
    });
    expect(res.statusCode).toBe(200);
    expect(res.body.data).toMatchObject({
      type: 'provider',
      business_name: 'Rivera Plumbing & Heating',
      description: 'Family-run plumbers serving Essex County since 2009.',
      years_experience: 17,
    });
    // The public provider profile shows the new business name.
    const pub = await request(app).get(`/api/providers/${PAT.id}`);
    expect(JSON.stringify(pub.body)).toContain('Rivera Plumbing & Heating');
  });

  it('a bad provider field changes nothing, not even the valid ones', async () => {
    const res = await put(PAT, { full_name: 'Patricia Rivera', years_experience: 200 });
    expect(res.statusCode).toBe(400);
    const { rows } = await query('SELECT full_name FROM users WHERE id = $1', [PAT.id]);
    expect(rows[0].full_name).toBe('Pat Rivera');
  });
});
