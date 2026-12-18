/**
 * Tests for catalogMatchmaking.js
 *
 * Mocks: the database query, global.fetch (Gemini API).
 * No real network or database calls are made.
 */

import { jest, describe, it, expect, beforeEach } from '@jest/globals';

process.env.NODE_ENV = 'test';

// ── Mock the database before the service module is imported ──────────────
const mockQuery = jest.fn();

await jest.unstable_mockModule('../config/database.js', () => ({
  query: mockQuery,
}));

const { matchAssessmentToCatalog, MAX_RECOMMENDED_SERVICES } =
  await import('../services/catalogMatchmaking.js');

// ── Sample catalog rows ────────────────────────────────────────────────────
const ROWS = [
  {
    id: '1',
    name: 'Pipe Repair',
    description: 'Fix leaking pipes and drains',
    base_price: 150,
    duration_minutes: 90,
    category: { slug: 'plumbing', name: 'Plumbing' },
  },
  {
    id: '2',
    name: 'Interior Painting',
    description: 'Wall and ceiling painting service',
    base_price: 300,
    duration_minutes: 240,
    category: { slug: 'painting', name: 'Painting' },
  },
  {
    id: '3',
    name: 'Electrical Panel Repair',
    description: 'Breaker and wiring repairs',
    base_price: 250,
    duration_minutes: 120,
    category: { slug: 'electrical', name: 'Electrical' },
  },
];

beforeEach(() => {
  jest.clearAllMocks();
  global.fetch = jest.fn();
  delete process.env.GEMINI_API_KEY;
  delete process.env.GOOGLE_API_KEY;
});

// ═════════════════════════════════════════════════════════════════════════
// 1. Database error handling
// ═════════════════════════════════════════════════════════════════════════
describe('matchAssessmentToCatalog — database failures', () => {
  it('returns empty list when the catalog query fails', async () => {
    mockQuery.mockRejectedValue(new Error('DB connection refused'));
    const result = await matchAssessmentToCatalog({ assessment: 'leak', recommendation: 'fix' });
    expect(result.recommended_services).toEqual([]);
  });

  it('returns empty list when catalog has no active services', async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    const result = await matchAssessmentToCatalog({ assessment: 'damage' });
    expect(result.recommended_services).toEqual([]);
  });
});

// ═════════════════════════════════════════════════════════════════════════
// 2. Heuristic path (no GEMINI_API_KEY / GOOGLE_API_KEY)
// ═════════════════════════════════════════════════════════════════════════
describe('matchAssessmentToCatalog — heuristic ranking', () => {
  beforeEach(() => {
    mockQuery.mockResolvedValue({ rows: ROWS });
  });

  it('returns at most MAX_RECOMMENDED_SERVICES results', async () => {
    const result = await matchAssessmentToCatalog({ assessment: 'general damage' });
    expect(result.recommended_services.length).toBeLessThanOrEqual(MAX_RECOMMENDED_SERVICES);
  });

  it('returns plumbing service for a leak/drain assessment', async () => {
    const result = await matchAssessmentToCatalog(
      { assessment: 'pipe is leaking under the sink', recommendation: 'fix the drain' },
      'plumbing problem',
    );
    const names = result.recommended_services.map((s) => s.name);
    expect(names).toContain('Pipe Repair');
  });

  it('returns electrical service for a wiring/breaker assessment', async () => {
    const result = await matchAssessmentToCatalog(
      { assessment: 'electrical wiring is damaged', recommendation: 'check the breaker' },
    );
    const names = result.recommended_services.map((s) => s.name);
    expect(names).toContain('Electrical Panel Repair');
  });

  it('returned services have the expected shape', async () => {
    const result = await matchAssessmentToCatalog({ assessment: 'crack in wall' });
    const svc = result.recommended_services[0];
    expect(svc).toHaveProperty('id');
    expect(svc).toHaveProperty('name');
    expect(typeof svc.base_price).toBe('number');
    expect(typeof svc.duration_minutes).toBe('number');
  });

  it('does not call global.fetch when Gemini key is absent', async () => {
    await matchAssessmentToCatalog({ assessment: 'any damage' });
    expect(global.fetch).not.toHaveBeenCalled();
  });
});

// ═════════════════════════════════════════════════════════════════════════
// 3. AI ranking path (Gemini key set)
// ═════════════════════════════════════════════════════════════════════════
describe('matchAssessmentToCatalog — AI ranking', () => {
  beforeEach(() => {
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    mockQuery.mockResolvedValue({ rows: ROWS });
  });

  it('uses AI-ranked IDs when the model returns a valid response', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: jest.fn().mockResolvedValue({
        candidates: [{ content: { parts: [{ text: '{"service_ids":["1"]}' }] } }],
      }),
      text: jest.fn().mockResolvedValue(''),
    });

    const result = await matchAssessmentToCatalog(
      { assessment: 'pipe is leaking', recommendation: 'repair pipes' },
      'plumbing',
    );

    expect(result.recommended_services[0].id).toBe('1');
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('ranks with Gemini Flash-Lite by default, with a time limit', async () => {
    delete process.env.SERVICE_MATCH_MODEL;
    delete process.env.GEMMA_SERVICE_MATCH_MODEL;
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: jest.fn().mockResolvedValue({
        candidates: [{ content: { parts: [{ text: '{"service_ids":["1"]}' }] } }],
      }),
    });
    await matchAssessmentToCatalog({ assessment: 'leak' }, 'plumbing');

    const [url, init] = global.fetch.mock.calls[0];
    expect(url).toContain('/gemini-3.5-flash-lite:generateContent');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('falls back to keyword ranking when the model is too slow', async () => {
    const timeout = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
    global.fetch = jest.fn().mockRejectedValue(timeout);

    const result = await matchAssessmentToCatalog(
      { assessment: 'pipe is leaking', recommendation: 'repair pipes' },
      'plumbing',
    );
    expect(result.recommended_services[0].name).toBe('Pipe Repair');
  });

  it('sends the API key in a header, never in the URL (URLs get logged)', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: jest.fn().mockResolvedValue({
        candidates: [{ content: { parts: [{ text: '{"service_ids":["1"]}' }] } }],
      }),
    });
    await matchAssessmentToCatalog({ assessment: 'leak' }, 'plumbing');

    const [url, init] = global.fetch.mock.calls[0];
    expect(url).not.toContain('test-gemini-key');
    expect(init.headers['x-goog-api-key']).toBe('test-gemini-key');
  });

  it('falls back to heuristics when the model fetch throws a network error', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('ECONNREFUSED'));

    const result = await matchAssessmentToCatalog(
      { assessment: 'pipe is leaking', recommendation: 'repair' },
      'plumbing',
    );

    expect(result.recommended_services.length).toBeGreaterThan(0);
  });

  it('falls back to heuristics when the model returns an HTTP error (429)', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 429,
      text: jest.fn().mockResolvedValue('Rate limit exceeded'),
    });

    const result = await matchAssessmentToCatalog({ assessment: 'leaking pipe' });
    expect(result.recommended_services.length).toBeGreaterThan(0);
  });

  it('falls back to heuristics when the model response JSON is unparseable', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: jest.fn().mockResolvedValue({
        candidates: [{ content: { parts: [{ text: 'not valid json' }] } }],
      }),
      text: jest.fn().mockResolvedValue(''),
    });

    const result = await matchAssessmentToCatalog({ assessment: 'leaking pipe' });
    expect(result.recommended_services.length).toBeGreaterThan(0);
  });

  it('falls back to heuristics when the model returns empty service_ids', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: jest.fn().mockResolvedValue({
        candidates: [{ content: { parts: [{ text: '{"service_ids":[]}' }] } }],
      }),
      text: jest.fn().mockResolvedValue(''),
    });

    const result = await matchAssessmentToCatalog(
      { assessment: 'pipe leak', recommendation: 'fix' },
      'plumbing',
    );
    expect(result.recommended_services.length).toBeGreaterThan(0);
  });

  it('strips markdown fences from the model response before parsing', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: jest.fn().mockResolvedValue({
        candidates: [{ content: { parts: [{ text: '```json\n{"service_ids":["3"]}\n```' }] } }],
      }),
      text: jest.fn().mockResolvedValue(''),
    });

    const result = await matchAssessmentToCatalog(
      { assessment: 'electrical damage', recommendation: 'rewire' },
    );
    expect(result.recommended_services[0].id).toBe('3');
  });
});
