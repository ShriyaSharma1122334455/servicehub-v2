// Job details and the price estimate.
//
// Each catalog service has a few questions (services.job_questions, see
// migration 0011). The customer's answers change the price by percentages of
// the provider's base price. Everything here is a pure function, so the same
// rules give the same estimate in the preview and when the booking is made,
// and the client never sends a price.
import { z } from 'zod';

const KEY = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);
const PCT = z.number().int().min(-50).max(300);

const countQuestion = z.object({
  key: KEY, label: z.string().min(1).max(80), type: z.literal('count'),
  min: z.number().int().min(0), max: z.number().int().max(100),
  default: z.number().int(), included: z.number().int().min(0),
  per_extra_pct: PCT,
}).refine((q) => q.min <= q.default && q.default <= q.max, 'default must be between min and max');

const choiceQuestion = z.object({
  key: KEY, label: z.string().min(1).max(80), type: z.literal('choice'),
  default: z.string(),
  options: z.array(z.object({ value: z.string().min(1).max(40), label: z.string().min(1).max(80), pct: PCT }))
    .min(2).max(8),
}).refine((q) => q.options.some((o) => o.value === q.default), 'default must be one of the options')
  .refine((q) => new Set(q.options.map((o) => o.value)).size === q.options.length, 'option values must be unique');

export const questionsSchema = z.array(z.discriminatedUnion('type', [countQuestion, choiceQuestion]))
  .max(5)
  .refine((qs) => new Set(qs.map((q) => q.key)).size === qs.length, 'question keys must be unique');

// The total adjustment can't take more than half off, or add more than 400 %.
const MIN_TOTAL_PCT = -50;
const MAX_TOTAL_PCT = 400;
const MAX_CENTS = 10_000_000;   // the bookings_estimate_range check

/** Validates a service's stored questions. Throws if the catalog data is broken. */
export function parseQuestions(raw) {
  return questionsSchema.parse(raw ?? []);
}

/**
 * Base price of the job before any answers: a fixed price as is, an hourly
 * rate times the offer's duration.
 */
export function basePriceCents({ price_cents: priceCents, price_unit: unit, duration_minutes: minutes }) {
  return unit === 'hourly' ? Math.round((priceCents * minutes) / 60) : priceCents;
}

/**
 * Checks the customer's answers and works out the estimate.
 *
 * @param offer      { price_cents, price_unit, duration_minutes }
 * @param questions  parsed questions (parseQuestions)
 * @param answers    { [key]: number | string }; a missing answer uses the default
 * @returns { ok: true, details, base_cents, estimate_cents, lines }
 *        | { ok: false, errors: [{ field, message }] }
 *   details  what is stored on the booking: [{ key, label, value, display }]
 *   lines    what changed the price, for the breakdown: [{ label, cents }]
 */
export function estimateJob(offer, questions, answers = {}) {
  const errors = [];
  const known = new Set(questions.map((q) => q.key));
  for (const key of Object.keys(answers)) {
    if (!known.has(key)) errors.push({ field: key, message: 'This service does not ask about that.' });
  }

  const base = basePriceCents(offer);
  const details = [];
  const lines = [];
  let totalPct = 0;

  for (const q of questions) {
    const raw = answers[q.key] ?? q.default;

    if (q.type === 'count') {
      const n = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : raw;
      if (!Number.isInteger(n) || n < q.min || n > q.max) {
        errors.push({ field: q.key, message: `${q.label} must be a whole number from ${q.min} to ${q.max}.` });
        continue;
      }
      details.push({ key: q.key, label: q.label, value: n, display: String(n) });
      const extra = Math.max(0, n - q.included);
      const pct = extra * q.per_extra_pct;
      if (pct !== 0) {
        totalPct += pct;
        lines.push({ label: `${q.label}: ${extra} extra`, pct });
      }
    } else {
      const option = q.options.find((o) => o.value === raw);
      if (!option) {
        errors.push({ field: q.key, message: `Please pick one of the options for "${q.label}".` });
        continue;
      }
      details.push({ key: q.key, label: q.label, value: option.value, display: option.label });
      if (option.pct !== 0) {
        totalPct += option.pct;
        // "How blocked?" + "Fully blocked" → "How blocked: Fully blocked"
        lines.push({ label: `${q.label.replace(/\?$/, '')}: ${option.label}`, pct: option.pct });
      }
    }
  }

  if (errors.length) return { ok: false, errors };

  const clampedPct = Math.min(MAX_TOTAL_PCT, Math.max(MIN_TOTAL_PCT, totalPct));
  // Rounded to whole dollars: it is an estimate, and $187 reads better than $186.88.
  const estimate = Math.min(MAX_CENTS, Math.max(100, Math.round((base * (100 + clampedPct)) / 10000) * 100));

  return {
    ok: true,
    details,
    base_cents: base,
    estimate_cents: estimate,
    lines: lines.map((l) => ({ label: l.label, cents: Math.round((base * l.pct) / 100) })),
  };
}
