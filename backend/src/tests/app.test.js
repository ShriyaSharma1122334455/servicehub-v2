import { jest } from '@jest/globals';

// Health checks hit PostgreSQL; these tests don't need a real database.
const mockCheckDatabaseConnection = jest.fn().mockResolvedValue({ ok: true, version: 'test', latencyMs: 0 });
jest.unstable_mockModule('../config/database.js', () => ({
  checkDatabaseConnection: mockCheckDatabaseConnection,
  closePool: jest.fn(),
  query: jest.fn(),
  withTransaction: jest.fn(),
  getPool: jest.fn(),
}));

// ── NOW import the app (after mocks are in place) ─────────────────────────
const { default: app } = await import('../server.js');
import request from 'supertest';
import { describe, it, expect, beforeEach } from '@jest/globals';

// ── Reset mocks between tests ─────────────────────────────────────────────
beforeEach(() => {
  jest.clearAllMocks();
});

// ─── 1. Health check ──────────────────────────────────────────────────────
describe('Health', () => {
  it('GET /api/health returns 200', async () => {
    const res = await request(app).get('/api/health');
    expect(res.statusCode).toBe(200);
    expect(res.body).toHaveProperty('status', 'healthy');
    expect(res.body).toHaveProperty('database', 'up');
  });

  it('GET /api/health returns 503 when the database is down', async () => {
    mockCheckDatabaseConnection.mockResolvedValueOnce({ ok: false, error: 'connection refused', latencyMs: 5 });
    const res = await request(app).get('/api/health');
    expect(res.statusCode).toBe(503);
    expect(res.body).toHaveProperty('status', 'unhealthy');
    expect(res.body).toHaveProperty('database', 'down');
  });
});

// ─── 2. Auth routes ───────────────────────────────────────────────────────
// Covered in authRoutes.test.js and authFlow.integration.test.js.

// ─── 3. Categories ────────────────────────────────────────────────────────
// Now served from PostgreSQL — covered in catalogRoutes.test.js.

// ─── 4. Providers ─────────────────────────────────────────────────────────
describe('Providers – /api/providers', () => {
  it('GET /:id returns 404 for non-existent provider', async () => {
    const res = await request(app).get('/api/providers/non-existent-uuid');
    expect(res.statusCode).toBe(404);
  });
});

// ─── 5. Dashboards ────────────────────────────────────────────────────────
// Covered in dashboards.integration.test.js (real database).

// ─── 6. Protected routes ──────────────────────────────────────────────────
describe('Protected route guard', () => {
  const protectedRoutes = [
    { method: 'get', path: '/api/bookings' },
    { method: 'post', path: '/api/bookings' },
    { method: 'get', path: '/api/users/me' },
    { method: 'get', path: '/api/dashboard/provider' },
  ];

  protectedRoutes.forEach(({ method, path }) => {
    it(`${method.toUpperCase()} ${path} requires auth`, async () => {
      const res = await request(app)[method](path);
      expect([401, 403]).toContain(res.statusCode);
    });
  });
});

// ─── 7. Input validation ──────────────────────────────────────────────────
describe('Input validation', () => {
  it('POST /api/auth/register rejects missing fields', async () => {
    const res = await request(app).post('/api/auth/register').send({ email: 'x@x.com' });
    expect(res.statusCode).toBe(400);
    expect(res.body).toHaveProperty('error', 'Invalid input');
  });

  it('POST /api/auth/register is rate limited', async () => {
    const res = await request(app).post('/api/auth/register').send({ email: 'x@x.com' });
    expect(res.headers['ratelimit-limit']).toBe('5');
  });

  it('the catalog is read-only: there is no way to add, change or delete a service', async () => {
    const answers = await Promise.all([
      request(app).post('/api/services'), request(app).put('/api/services/101'), request(app).delete('/api/services/101'),
    ]);
    expect(answers.map((r) => r.statusCode)).toEqual([404, 404, 404]);
  });

  it('nobody can list users', async () => {
    expect((await request(app).get('/api/users')).statusCode).toBe(404);
  });

  it('Responses include Content-Type: application/json', async () => {
    const res = await request(app).get('/api/health');
    expect(res.headers['content-type']).toMatch(/json/);
  });
});

// ─── 8. Security headers ──────────────────────────────────────────────────
describe('Security headers (helmet)', () => {
  it('Response includes X-Content-Type-Options', async () => {
    const res = await request(app).get('/api/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('Response includes X-Frame-Options', async () => {
    const res = await request(app).get('/api/health');
    expect(res.headers['x-frame-options']).toBeDefined();
  });
});

// ─── 9. 404 handler ──────────────────────────────────────────────────────
describe('404 handler', () => {
  it('Returns 404 for unknown routes', async () => {
    const res = await request(app).get('/api/nonexistent');
    expect(res.statusCode).toBe(404);
  });
});