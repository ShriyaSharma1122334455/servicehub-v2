// ── VDA client for background jobs ────────────────────────────────────────
// Sends one photo to the Visual Damage Assessment service and returns a clean
// result, or throws a VdaError that says whether trying again later could help.
// (The interactive /api/assessments/visual endpoint has its own copy of this
// call with request-specific error messages.)
import { validateAndSanitizeVdaResponse } from '../utils/vdaResponseValidator.js';
import { normalizeVdaError } from '../utils/vdaErrorNormalizer.js';
import { decodeHtmlEntities } from '../utils/htmlEntities.js';

// VDA's own limit is 45 s per model plus one backup model.
const VDA_TIMEOUT_MS = 100_000;

export class VdaError extends Error {
  /** @param {string} message  @param {{ retryable: boolean, status?: number }} info */
  constructor(message, { retryable, status }) {
    super(message);
    this.name = 'VdaError';
    this.retryable = retryable;
    this.status = status;
  }
}

/** "85%" or "0.85" → 0.85; anything else → null. */
export function parseConfidence(value) {
  const n = Number.parseFloat(String(value ?? '').replace('%', ''));
  if (!Number.isFinite(n)) return null;
  const ratio = String(value).includes('%') || n > 1 ? n / 100 : n;
  return ratio >= 0 && ratio <= 1 ? Math.round(ratio * 1000) / 1000 : null;
}

/**
 * @param {{ bytes: Buffer, contentType: string, task: string }} input
 * @returns {Promise<{ assessment: string, recommendation: string, estimated_cost_usd: string,
 *                     confidence_score: string, latencyMs: number }>}
 */
export async function assessPhoto({ bytes, contentType, task }) {
  const baseUrl = process.env.VDA_SERVICE_URL?.trim().replace(/\/$/, '');
  const token = process.env.VDA_SERVICE_API_KEY?.trim();
  if (!baseUrl || !token) {
    // Configuration, not a passing problem, but retrying lets a fixed config
    // pick the message up later instead of losing it.
    throw new VdaError('VDA is not configured (VDA_SERVICE_URL / VDA_SERVICE_API_KEY)', { retryable: true });
  }

  const form = new FormData();
  form.append('image', new Blob([bytes], { type: contentType }), contentType === 'image/png' ? 'photo.png' : 'photo.jpg');
  form.append('task', task);

  const started = Date.now();
  let res;
  try {
    res = await fetch(`${baseUrl}/assess`, {
      method: 'POST',
      headers: { 'X-Service-Token': token },
      body: form,
      signal: AbortSignal.timeout(VDA_TIMEOUT_MS),
    });
  } catch (err) {
    // Network error or timeout: VDA restarting, or the model was slow.
    throw new VdaError(`VDA unreachable: ${err.message}`, { retryable: true });
  }

  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const { logDetails } = normalizeVdaError(body ?? {}, res.status);
    // 5xx = VDA or the AI provider is busy/down; 429 = rate limited. Worth
    // another try. Other 4xx (bad image, bad token) will fail the same again.
    const retryable = res.status >= 500 || res.status === 429;
    throw new VdaError(`VDA answered ${res.status}: ${JSON.stringify(logDetails).slice(0, 300)}`,
      { retryable, status: res.status });
  }

  let clean;
  try {
    clean = validateAndSanitizeVdaResponse(body);
  } catch (err) {
    throw new VdaError(`VDA returned an invalid result: ${err.message}`, { retryable: false, status: 502 });
  }

  return {
    assessment: decodeHtmlEntities(clean.assessment),
    recommendation: decodeHtmlEntities(clean.recommendation),
    estimated_cost_usd: clean.estimated_cost_usd,
    confidence_score: clean.confidence_score,
    latencyMs: Date.now() - started,
  };
}
