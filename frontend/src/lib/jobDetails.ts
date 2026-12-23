// Job details: the few questions a service asks ("how many bedrooms?") and the
// price estimate the server works out from the answers. The rules live on the
// server (backend/src/services/jobEstimate.js); this file only has the shapes.

export type CountQuestion = {
  key: string;
  label: string;
  type: "count";
  min: number;
  max: number;
  default: number;
  included: number;
  per_extra_pct: number;
};

export type ChoiceQuestion = {
  key: string;
  label: string;
  type: "choice";
  default: string;
  options: { value: string; label: string; pct: number }[];
};

export type JobQuestion = CountQuestion | ChoiceQuestion;
export type JobAnswers = Record<string, string | number>;

/** One answer as stored on a booking. */
export type JobDetail = { key: string; label: string; value: string | number; display: string };

/** POST /api/bookings/estimate → data */
export type Quote = {
  questions: JobQuestion[];
  price_cents: number;
  price_unit: "fixed" | "hourly";
  duration_minutes: number;
  /** A sample profile, not a real business. */
  is_demo: boolean;
  base_cents: number;
  estimate_cents: number;
  lines: { label: string; cents: number }[];
};

/** $125 or $119.50 */
export function dollars(cents: number): string {
  return `$${(cents / 100).toLocaleString("en-US", {
    minimumFractionDigits: cents % 100 ? 2 : 0,
    maximumFractionDigits: 2,
  })}`;
}

/** A past booking's answers, to fill the form again (Book again). */
export function answersFromDetails(details: JobDetail[] | null | undefined): JobAnswers {
  const out: JobAnswers = {};
  for (const d of details ?? []) out[d.key] = d.value;
  return out;
}

/**
 * Keeps only answers that still fit the service's current questions, so an
 * old booking's answers can't block a new one after the catalog changed.
 */
export function keepValidAnswers(questions: JobQuestion[], answers: JobAnswers): JobAnswers {
  const out: JobAnswers = {};
  for (const q of questions) {
    const v = answers[q.key];
    if (v === undefined) continue;
    if (q.type === "count" && typeof v === "number" && Number.isInteger(v) && v >= q.min && v <= q.max) {
      out[q.key] = v;
    }
    if (q.type === "choice" && q.options.some((o) => o.value === v)) out[q.key] = v;
  }
  return out;
}
