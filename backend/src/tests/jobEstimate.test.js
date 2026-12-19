/**
 * @fileoverview The price estimate rules (src/services/jobEstimate.js). Pure
 * functions, so no database needed.
 */
import { estimateJob, basePriceCents, parseQuestions } from '../services/jobEstimate.js';

const FIXED = { price_cents: 12500, price_unit: 'fixed', duration_minutes: 60 };
const QUESTIONS = parseQuestions([
  { key: 'drains', label: 'Drains', type: 'count', min: 1, max: 6, default: 1, included: 1, per_extra_pct: 40 },
  { key: 'blockage', label: 'How blocked?', type: 'choice', default: 'slow', options: [
    { value: 'slow', label: 'Slow', pct: 0 },
    { value: 'full', label: 'Fully blocked', pct: 20 },
  ] },
]);

describe('basePriceCents', () => {
  it('uses a fixed price as is', () => {
    expect(basePriceCents(FIXED)).toBe(12500);
  });
  it('multiplies an hourly rate by the duration', () => {
    expect(basePriceCents({ price_cents: 6000, price_unit: 'hourly', duration_minutes: 150 })).toBe(15000);
  });
});

describe('estimateJob', () => {
  it('with no answers uses the defaults and the base price', () => {
    const r = estimateJob(FIXED, QUESTIONS, {});
    expect(r.ok).toBe(true);
    expect(r.estimate_cents).toBe(12500);
    expect(r.lines).toEqual([]);
    expect(r.details).toEqual([
      { key: 'drains', label: 'Drains', value: 1, display: '1' },
      { key: 'blockage', label: 'How blocked?', value: 'slow', display: 'Slow' },
    ]);
  });

  it('adds a percentage per extra unit and per chosen option', () => {
    const r = estimateJob(FIXED, QUESTIONS, { drains: 3, blockage: 'full' });
    // 125 + 2 × 40 % + 20 % = 125 × 2.0
    expect(r.estimate_cents).toBe(25000);
    expect(r.lines).toEqual([
      { label: 'Drains: 2 extra', cents: 10000 },
      { label: 'How blocked: Fully blocked', cents: 2500 },
    ]);
  });

  it('accepts a count sent as a string of digits', () => {
    expect(estimateJob(FIXED, QUESTIONS, { drains: '2' }).estimate_cents).toBe(17500);
  });

  it('rounds to whole dollars', () => {
    const odd = { price_cents: 9999, price_unit: 'fixed', duration_minutes: 60 };
    expect(estimateJob(odd, QUESTIONS, { blockage: 'full' }).estimate_cents).toBe(12000);   // 119.99
  });

  it('rejects unknown questions, out-of-range counts and unknown options', () => {
    const r = estimateJob(FIXED, QUESTIONS, { drains: 9, blockage: 'gone', price: 1 });
    expect(r.ok).toBe(false);
    expect(r.errors.map((e) => e.field).sort()).toEqual(['blockage', 'drains', 'price']);
  });

  it('rejects a fractional count', () => {
    expect(estimateJob(FIXED, QUESTIONS, { drains: 1.5 }).ok).toBe(false);
  });

  it('caps the total adjustment at +400 %', () => {
    const qs = parseQuestions([
      { key: 'rooms', label: 'Rooms', type: 'count', min: 0, max: 100, default: 0, included: 0, per_extra_pct: 300 },
    ]);
    expect(estimateJob(FIXED, qs, { rooms: 100 }).estimate_cents).toBe(62500);   // 125 × 5
  });

  it('a service with no questions is priced at the base', () => {
    const r = estimateJob(FIXED, [], {});
    expect(r).toMatchObject({ ok: true, estimate_cents: 12500, details: [] });
  });
});

describe('parseQuestions', () => {
  it('rejects a default outside min and max', () => {
    expect(() => parseQuestions([
      { key: 'a', label: 'A', type: 'count', min: 1, max: 3, default: 5, included: 1, per_extra_pct: 10 },
    ])).toThrow();
  });
  it('rejects duplicate keys', () => {
    const q = { key: 'a', label: 'A', type: 'count', min: 1, max: 3, default: 1, included: 1, per_extra_pct: 10 };
    expect(() => parseQuestions([q, q])).toThrow();
  });
  it('rejects a choice whose default is not an option', () => {
    expect(() => parseQuestions([{ key: 'a', label: 'A', type: 'choice', default: 'x', options: [
      { value: 'y', label: 'Y', pct: 0 }, { value: 'z', label: 'Z', pct: 0 },
    ] }])).toThrow();
  });
});
