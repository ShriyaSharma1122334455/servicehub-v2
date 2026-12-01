/**
 * @fileoverview Sprint A bug-fix regression tests
 *
 * Covers every Sprint A fix in one file so the entire sprint can be verified
 * with a single `npm test -- --testPathPattern=sprintA` command.
 *
 * Fixes verified:
 *  A-01 (moved — bookings are now tested against the real database in bookings.integration.test.js)
 *  A-02  CRIT-02 — updateService / deleteService ownership check (UT-SVC-03)
 *  A-03  CRIT-03 — admin guard on listUsers / getUser (SEC-06)
 *  A-04 (moved — bookings are now tested against the real database in bookings.integration.test.js)
 *  A-05 (moved — bookings are now tested against the real database in bookings.integration.test.js)
 *  A-06  CRIT-06 — Supabase auth metadata sync on role upgrade (INT-AUTH-05)
 *  A-07  HIGH-03 — req.body whitelist in updateService (SEC-11)
 *  A-08 (moved — bookings are now tested against the real database in bookings.integration.test.js)
 *  A-09  HIGH-04 — POST /auth/register rate-limited (SEC-24)
 *  A-10  (removed — tested the Supabase auth client, replaced by our own JWT auth)
 *  A-11 (moved — bookings are now tested against the real database in bookings.integration.test.js)
 */

// ── Environment MUST be set before any import ─────────────────────────────
import { jest, describe, it, expect, beforeEach, afterEach, afterAll } from '@jest/globals';

process.env.SUPABASE_URL              = 'https://test.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
process.env.NODE_ENV                  = 'test';
process.env.VDA_SERVICE_URL           = 'https://vda.test';
process.env.VDA_SERVICE_API_KEY       = 'vda-test-key';

// ── Mock file-type BEFORE server.js is imported ───────────────────────────
// assessmentController.js imports file-type at module level. Without this
// mock the suite crashes with "Cannot find module 'file-type'" when Jest
// tries to resolve it as a native ESM package.
await jest.unstable_mockModule('file-type', () => ({
  fileTypeFromBuffer: jest.fn().mockResolvedValue({ mime: 'image/jpeg' }),
}));

// ── Mock every module assessmentController pulls in ───────────────────────
await jest.unstable_mockModule('../services/catalogMatchmaking.js', () => ({
  matchAssessmentToCatalog: jest.fn().mockResolvedValue({ recommended_services: [] }),
  default: { matchAssessmentToCatalog: jest.fn() },
}));
await jest.unstable_mockModule('../utils/vdaErrorNormalizer.js', () => ({
  normalizeVdaError: jest.fn().mockReturnValue({ userMessage: 'error', logDetails: 'details' }),
}));
await jest.unstable_mockModule('../utils/quoteEstimator.js', () => ({
  buildNegotiationQuote: jest.fn().mockReturnValue({
    recommended_usd: 100, fair_min_usd: 80, ceiling_usd: 150, negotiation_guidance: 'ok',
  }),
}));
await jest.unstable_mockModule('../utils/retryWithBackoff.js', () => ({
  retryWithBackoff: jest.fn().mockImplementation((fn) => fn()),
}));
await jest.unstable_mockModule('../utils/vdaResponseValidator.js', () => ({
  validateAndSanitizeVdaResponse: jest.fn().mockImplementation((x) => x),
}));

// ── Mock vdaServiceConfig so startup validators never throw ─────────────
const mockValidateVdaServiceConfig = jest.fn();
const mockValidateVdaAuthConfig    = jest.fn();
await jest.unstable_mockModule('../config/vdaServiceConfig.js', () => ({
  validateVdaServiceConfig: mockValidateVdaServiceConfig,
  validateVdaAuthConfig:    mockValidateVdaAuthConfig,
  default: {
    validateVdaServiceConfig: mockValidateVdaServiceConfig,
    validateVdaAuthConfig:    mockValidateVdaAuthConfig,
  },
}));

// ── Supabase queue mock ───────────────────────────────────────────────────
let supabaseQueue = [];

function makeChainProxy() {
  const handler = {
    get(_, prop) {
      if (prop === 'then') {
        return (resolve) => {
          const next = supabaseQueue.shift();
          resolve(
            next !== undefined
              ? next
              : { data: null, error: { message: 'test: unexpected supabase call' } },
          );
        };
      }
      return jest.fn().mockReturnValue(new Proxy({}, handler));
    },
  };
  return new Proxy({}, handler);
}

const mockSignUp          = jest.fn();
const mockSignIn          = jest.fn();
const mockAdminUpdateUser = jest.fn().mockResolvedValue({ data: {}, error: null });
let   mockFrom            = jest.fn(() => makeChainProxy());

const mockSupabaseModule = {
  default: {
    get from() { return (...args) => mockFrom(...args); },
    auth: {
      signUp:             mockSignUp,
      signInWithPassword: mockSignIn,
      admin: { updateUserById: mockAdminUpdateUser },
    },
  },
  checkSupabaseConnection: jest.fn(),
};

await jest.unstable_mockModule('../config/supabase.js', () => mockSupabaseModule);

// ── Import app and helpers AFTER all mocks are registered ─────────────────
const { default: app }                           = await import('../server.js');
const { setSupabaseClient, resetSupabaseClient } = await import('./helpers/legacyAuth.js');
const request                                    = (await import('supertest')).default;

// ── Auth helpers ──────────────────────────────────────────────────────────
function mockAs(role) {
  setSupabaseClient({
    auth: {
      getUser: jest.fn().mockResolvedValue({
        data: {
          user: {
            id:            `auth-${role}-1`,
            email:         `${role}@test.com`,
            user_metadata: { role },
          },
        },
        error: null,
      }),
      admin: { updateUserById: mockAdminUpdateUser },
    },
  });
}

function queue(...items) { supabaseQueue.push(...items); }

// ── Fixtures ──────────────────────────────────────────────────────────────
const INTERNAL_PROVIDER  = { id: 'user-prov-1', role: 'provider' };

// ── Global cleanup ────────────────────────────────────────────────────────
beforeEach(() => {
  jest.clearAllMocks();
  supabaseQueue = [];
  mockAdminUpdateUser.mockResolvedValue({ data: {}, error: null });
  mockFrom = jest.fn(() => makeChainProxy());
});

afterEach(() => { resetSupabaseClient(); });
afterAll(()  => { resetSupabaseClient(); });

// ═════════════════════════════════════════════════════════════════════════════
// A-02 · CRIT-02 — updateService / deleteService ownership
// ═════════════════════════════════════════════════════════════════════════════
describe('A-02 · updateService — ownership check', () => {
  it('returns 403 when provider updates another provider\'s service', async () => {
    mockAs('provider');
    queue(
      { data: INTERNAL_PROVIDER, error: null },
      { data: { id: 'prov-1' }, error: null },
      { data: null, error: null },               // update → 0 rows
      { data: { id: 'svc-2' }, error: null },    // exists → belongs to another
    );
    const res = await request(app)
      .put('/api/services/svc-2').set('Authorization', 'Bearer tok').send({ name: 'Hack' });
    expect(res.statusCode).toBe(403);
    expect(res.body.error).toMatch(/forbidden/i);
  });

  it('returns 200 when provider updates their own service', async () => {
    mockAs('provider');
    queue(
      { data: INTERNAL_PROVIDER, error: null },
      { data: { id: 'prov-1' }, error: null },
      { data: { id: 'svc-1', name: 'Updated', provider_id: 'prov-1' }, error: null },
    );
    const res = await request(app)
      .put('/api/services/svc-1').set('Authorization', 'Bearer tok').send({ name: 'Updated' });
    expect(res.statusCode).toBe(200);
    expect(res.body.data.name).toBe('Updated');
  });
});

describe('A-02 · deleteService — ownership check', () => {
  it('returns 403 when provider deletes another provider\'s service', async () => {
    mockAs('provider');
    queue(
      { data: INTERNAL_PROVIDER, error: null },
      { data: { id: 'prov-1' }, error: null },
      { data: [], error: null },                       // delete → 0 rows
      { data: { id: 'svc-other' }, error: null },      // exists → belongs to another
    );
    const res = await request(app).delete('/api/services/svc-other').set('Authorization', 'Bearer tok');
    expect(res.statusCode).toBe(403);
  });

  it('returns 200 when provider deletes their own service', async () => {
    mockAs('provider');
    queue(
      { data: INTERNAL_PROVIDER, error: null },
      { data: { id: 'prov-1' }, error: null },
      { data: [{ id: 'svc-1' }], error: null },
    );
    const res = await request(app).delete('/api/services/svc-1').set('Authorization', 'Bearer tok');
    expect(res.statusCode).toBe(200);
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// A-03 · CRIT-03 — Admin guard on listUsers / getUser
// ═════════════════════════════════════════════════════════════════════════════
describe('A-03 · listUsers — admin guard', () => {
  it('returns 403 for customer JWT', async () => {
    mockAs('customer');
    const res = await request(app).get('/api/users').set('Authorization', 'Bearer tok');
    expect(res.statusCode).toBe(403);
  });

  it('returns 403 for provider JWT', async () => {
    mockAs('provider');
    const res = await request(app).get('/api/users').set('Authorization', 'Bearer tok');
    expect(res.statusCode).toBe(403);
  });

  it('returns 200 for admin JWT', async () => {
    mockAs('admin');
    queue({ data: [], error: null });
    const res = await request(app).get('/api/users').set('Authorization', 'Bearer tok');
    expect(res.statusCode).toBe(200);
  });
});

describe('A-03 · getUser — admin guard', () => {
  it('returns 403 for customer JWT', async () => {
    mockAs('customer');
    const res = await request(app).get('/api/users/some-id').set('Authorization', 'Bearer tok');
    expect(res.statusCode).toBe(403);
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// A-06 · CRIT-06 — Supabase auth metadata sync on role upgrade
// ═════════════════════════════════════════════════════════════════════════════
describe('A-06 · updateUserRole — auth metadata sync', () => {
  it('calls auth.admin.updateUserById and returns requiresReauth: true', async () => {
    mockAs('customer');
    queue(
      { data: { id: 'user-cust-1', role: 'customer' }, error: null },
      { data: { id: 'user-cust-1', role: 'provider', full_name: 'Test', email: 'c@test.com', avatar_url: null }, error: null },
      { data: { id: 'prov-new', business_name: 'Test', description: '', rating_avg: 0, rating_count: 0 }, error: null },
    );
    const res = await request(app)
      .put('/api/users/me/role').set('Authorization', 'Bearer tok').send({ role: 'provider' });
    expect(res.statusCode).toBe(200);
    expect(res.body.requiresReauth).toBe(true);
    expect(mockAdminUpdateUser).toHaveBeenCalledWith(
      'auth-customer-1',
      { user_metadata: { role: 'provider' } },
    );
  });

  it('returns 400 when a provider tries to re-upgrade', async () => {
    mockAs('customer');
    queue({ data: { id: 'user-prov-1', role: 'provider' }, error: null });
    const res = await request(app)
      .put('/api/users/me/role').set('Authorization', 'Bearer tok').send({ role: 'provider' });
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toMatch(/only customers/i);
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// A-07 · HIGH-03 — req.body whitelist (mass-assignment prevention)
// ═════════════════════════════════════════════════════════════════════════════
describe('A-07 · updateService — provider_id cannot be injected', () => {
  it('strips provider_id from the DB update payload', async () => {
    mockAs('provider');

    const updatePayloads = [];
    mockFrom = jest.fn((table) => {
      const handler = {
        get(_, prop) {
          if (prop === 'update' && table === 'services') {
            return (payload) => { updatePayloads.push(payload); return new Proxy({}, handler); };
          }
          if (prop === 'then') {
            return (resolve) => { resolve(supabaseQueue.shift() ?? { data: null, error: null }); };
          }
          return jest.fn().mockReturnValue(new Proxy({}, handler));
        },
      };
      return new Proxy({}, handler);
    });

    queue(
      { data: INTERNAL_PROVIDER, error: null },
      { data: { id: 'prov-1' }, error: null },
      { data: { id: 'svc-1', name: 'Legit', provider_id: 'prov-1' }, error: null },
    );

    await request(app)
      .put('/api/services/svc-1').set('Authorization', 'Bearer tok')
      .send({ name: 'Legit', provider_id: 'evil-uuid' });

    mockFrom = jest.fn(() => makeChainProxy());   // restore

    expect(updatePayloads[0]).toBeDefined();
    expect(updatePayloads[0].provider_id).toBeUndefined();
    expect(updatePayloads[0].name).toBe('Legit');
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// A-09 · HIGH-04 — POST /auth/register rate limiter present
// ═════════════════════════════════════════════════════════════════════════════
describe('A-09 · /auth/register — rate limiter applied', () => {
  it('response includes RateLimit headers', async () => {
    mockSignUp.mockResolvedValue({
      data: { user: { id: 'u1', email: 'x@test.com', user_metadata: { role: 'customer' } }, session: null },
      error: null,
    });
    const res = await request(app)
      .post('/api/auth/register')
      .send({ email: 'x@test.com', password: 'Password1!', fullName: 'Test' });
    const limitHeader = res.headers['ratelimit-limit'] ?? res.headers['x-ratelimit-limit'];
    expect(limitHeader).toBeDefined();
  });
});
