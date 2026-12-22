import { fileTypeFromBuffer } from 'file-type';
import { matchAssessmentToCatalog } from '../services/catalogMatchmaking.js';
import { normalizeVdaError } from '../utils/vdaErrorNormalizer.js';
import { buildNegotiationQuote } from '../utils/quoteEstimator.js';
import { retryWithBackoff } from '../utils/retryWithBackoff.js';
import { validateAndSanitizeVdaResponse } from '../utils/vdaResponseValidator.js';
import { sanitizeTaskInput } from '../utils/promptSanitizer.js';
import { decodeHtmlEntities } from '../utils/htmlEntities.js';

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const TASK_MAX_LENGTH = 500;
const DEFAULT_TASK = 'I want an expert visual assessment for my goal.';

/** What's wrong with an uploaded photo, in words for the user, or null if it's fine. */
export async function photoProblem(file) {
  if (!file?.buffer) return 'Image file is required (field name: image).';
  if (file.size > MAX_IMAGE_BYTES) return 'Image exceeds maximum size (10MB).';
  if (file.mimetype !== 'image/jpeg' && file.mimetype !== 'image/png') {
    return 'Only JPEG and PNG images are allowed.';
  }

  // Look at the first bytes too: the declared type is whatever the sender says.
  let detected;
  try {
    detected = await fileTypeFromBuffer(file.buffer);
  } catch (err) {
    console.error('Failed to detect file type:', err);
    return 'Unable to verify file type. Please upload a valid image.';
  }
  if (!detected || !['image/jpeg', 'image/png'].includes(detected.mime)) {
    return 'File content does not match declared type. Expected JPEG or PNG.';
  }
  return null;
}

/**
 * POST /api/assessments/visual  signed-in customers
 * POST /api/assessments/guest   anyone, with tight limits (guestPhotoLimits.js)
 * Multipart: field "image" (file), optional "task" (string).
 * Proxies to VDA, then runs catalog matchmaking (stateless).
 */
export const assessVisualDamage = async (req, res) => {
  try {
    const baseUrl = process.env.VDA_SERVICE_URL?.replace(/\/$/, '');
    const serviceToken = process.env.VDA_SERVICE_API_KEY?.trim();
    if (!baseUrl) {
      return res.status(503).json({
        success: false,
        error: 'Visual assessment service is not configured (VDA_SERVICE_URL).',
      });
    }
    if (!serviceToken) {
      return res.status(503).json({
        success: false,
        error: 'Visual assessment service is not configured securely (VDA_SERVICE_API_KEY).',
      });
    }

    const problem = await photoProblem(req.file);
    if (problem) {
      return res.status(400).json({ success: false, error: problem });
    }
    const mime = req.file.mimetype;

    const rawTask =
      typeof req.body?.task === 'string' && req.body.task.trim()
        ? req.body.task.trim()
        : DEFAULT_TASK;

    if (rawTask.length > TASK_MAX_LENGTH) {
      return res.status(400).json({
        success: false,
        error: `Task description too long. Maximum ${TASK_MAX_LENGTH} characters allowed.`,
      });
    }

    const task = sanitizeTaskInput(rawTask, TASK_MAX_LENGTH) || DEFAULT_TASK;

    const ext = mime === 'image/png' ? 'png' : 'jpg';
    const filename = `upload.${ext}`;

    const form = new FormData();
    form.append(
      'image',
      new Blob([req.file.buffer], { type: mime }),
      filename,
    );
    form.append('task', task);

    const vdaUrl = `${baseUrl}/assess`;
    let vdaRes;
    try {
      // Retry logic with exponential backoff (3 attempts, 1s/2s delays)
      vdaRes = await retryWithBackoff(
        async () => {
          const vdaController = new AbortController();
          const vdaTimeout = setTimeout(() => vdaController.abort(), 90_000);

          try {
            const response = await fetch(vdaUrl, {
              method: 'POST',
              headers: {
                'X-Service-Token': serviceToken,
              },
              body: form,
              signal: vdaController.signal,
            });
            clearTimeout(vdaTimeout);
            return response;
          } catch (fetchErr) {
            clearTimeout(vdaTimeout);
            throw fetchErr;
          }
        },
        {
          maxAttempts: 3,
          delays: [1000, 2000],
          onRetry: (error, attempt, delayMs) => {
            console.warn(`VDA service attempt ${attempt} failed, retrying in ${delayMs}ms:`, error.message);
          },
        },
      );
    } catch (fetchErr) {
      if (fetchErr?.name === 'AbortError') {
        return res.status(504).json({
          success: false,
          error: 'Visual assessment service timed out. Please try again.',
        });
      }
      throw fetchErr;
    }

    const vdaText = await vdaRes.text();
    let vdaJson;
    try {
      vdaJson = JSON.parse(vdaText);
    } catch {
      return res.status(502).json({
        success: false,
        error: 'Invalid response from visual assessment service.',
      });
    }

    if (!vdaRes.ok) {
      // Normalize error message to prevent information leakage
      const { userMessage, logDetails } = normalizeVdaError(vdaJson, vdaRes.status);

      // Log full error details server-side only
      console.error('VDA service error:', logDetails);

      // Return only sanitized message to client
      const outStatus =
        vdaRes.status >= 400 && vdaRes.status < 600 ? vdaRes.status : 502;
      res.status(outStatus);
      const retryAfter =
        typeof vdaRes.headers?.get === 'function'
          ? vdaRes.headers.get('Retry-After')
          : null;
      if (retryAfter) {
        res.setHeader('Retry-After', retryAfter);
      }
      return res.json({
        success: false,
        error: userMessage,
      });
    }

    // Validate and sanitize VDA response
    let validatedVda;
    try {
      validatedVda = validateAndSanitizeVdaResponse(vdaJson);
    } catch (validationErr) {
      console.error('VDA response validation failed:', validationErr.message);
      if (validationErr.validationErrors) {
        console.error('Validation errors:', validationErr.validationErrors);
      }
      return res.status(validationErr.statusCode || 502).json({
        success: false,
        error: 'Invalid response from visual assessment service.',
      });
    }

    const {
      title,
      assessment: sanitizedAssessment,
      recommendation: sanitizedRecommendation,
      estimated_cost_usd,
      confidence_score,
    } = validatedVda;

    // The validator HTML-escapes free-text fields for safe downstream handling.
    // Decode before returning to clients so users see natural punctuation.
    const assessment = decodeHtmlEntities(sanitizedAssessment);
    const recommendation = decodeHtmlEntities(sanitizedRecommendation);

    const { recommended_services } = await matchAssessmentToCatalog(
      { assessment: sanitizedAssessment, recommendation: sanitizedRecommendation },
      task,
    );

    const quote = buildNegotiationQuote({ estimated_cost_usd, confidence_score });

    const job_description = [
      jobSection('Summary', assessment),
      jobSection('Recommendation', recommendation),
      jobSection('Indicative cost (not a quote)', estimated_cost_usd),
      jobSection(
        'Negotiation price guidance',
        [
          `Suggested offer: $${quote.recommended_usd}`,
          `Fair range: $${quote.fair_min_usd}-$${quote.ceiling_usd}`,
          quote.negotiation_guidance,
        ].join('\n'),
      ),
      task && jobSection('Customer goal', task),
    ]
      .filter(Boolean)
      .join('\n\n');

    return res.json({
      success: true,
      data: {
        vda: {
          title: decodeHtmlEntities(title),
          assessment,
          recommendation,
          estimated_cost_usd,
          confidence_score,
        },
        quote,
        recommended_services,
        job_description,
      },
    });
  } catch (err) {
    console.error('assessVisualDamage error:', err);
    return res.status(500).json({
      success: false,
      error: 'Failed to run visual assessment.',
    });
  }
};

function jobSection(title, body) {
  if (!body || String(body).trim() === '') return '';
  return `${title}:\n${String(body).trim()}`;
}

export default { assessVisualDamage };
