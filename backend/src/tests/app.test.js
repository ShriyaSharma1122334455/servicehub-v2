import { jest } from '@jest/globals';

let mockFromResult = { data: [], error: null }; 
function createChainProxy() {
  const handler = {
    get(target, prop) {
      // When awaited, JS calls .then()
      if (prop === 'then') {
        return (resolve) => resolve(mockFromResult);
      }
      // Any chained method returns the proxy itself
      return jest.fn().mockReturnValue(new Proxy({}, handler));
    },
  };
  return new Proxy({}, handler);
}

const mockFrom = jest.fn(() => createChainProxy());

// ✅ FIX: use signUp (not admin.createUser) — matches what authController calls
const mockSignUp = jest.fn();
const mockSignIn = jest.fn();

const mockSupabaseClient = {
  from: mockFrom,
  auth: {
    signUp: mockSignUp,
    signInWithPassword: mockSignIn,
  },
};

jest.unstable_mockModule('../config/supabase.js', () => ({
  default: mockSupabaseClient,
  checkSupabaseConnection: jest.fn(),
}));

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
  mockFromResult = { data: [], error: null };
  mockFrom.mockImplementation(() => createChainProxy());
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
  it('GET / returns provider list', async () => {
    mockFromResult = { data: [], error: null };

    const res = await request(app).get('/api/providers');
    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body).toHaveProperty('pagination');
  });

  it('GET /:id returns 404 for non-existent provider', async () => {
    mockFromResult = { data: null, error: { message: 'not found' } };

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
    { method: 'get', path: '/api/users/profile' },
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