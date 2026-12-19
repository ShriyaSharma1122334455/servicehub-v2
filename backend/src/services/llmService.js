// A small Gemini API client for the chat assistant (src/chat/assistant.js).
//
// Plain fetch to the REST API, like catalogMatchmaking.js: one HTTP call, no
// SDK. The key goes in a header, never the URL (URLs end up in logs).
// Tests replace this module, so they never call Google.

const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

/** Fast and cheap; the same model the photo assessment uses. */
export const DEFAULT_CHAT_MODEL = 'gemini-3.5-flash-lite';

const TIMEOUT_MS = 20_000;

export class LlmError extends Error {
  /** @param {string} message @param {{ status?: number, retryable?: boolean }} [info] */
  constructor(message, { status, retryable = false } = {}) {
    super(message);
    this.name = 'LlmError';
    this.status = status;
    this.retryable = retryable;
  }
}

export const isLlmConfigured = () => !!process.env.GEMINI_API_KEY?.trim();

/**
 * One generateContent call.
 *
 * @param {object} req
 * @param {string} req.system      system instruction
 * @param {object[]} req.contents  [{ role: 'user' | 'model', parts: [...] }]
 * @param {object[]} [req.tools]   function declarations
 * @returns {Promise<{ parts: object[] }>} the model's turn, parts unchanged
 *   (function calls carry a signature that must be sent back exactly as is)
 */
export async function generate({ system, contents, tools }) {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new LlmError('GEMINI_API_KEY is not set');
  const model = process.env.CHAT_MODEL?.trim() || DEFAULT_CHAT_MODEL;

  let res;
  try {
    res = await fetch(`${API_BASE}/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents,
        ...(tools?.length ? { tools: [{ functionDeclarations: tools }] } : {}),
        generationConfig: { temperature: 0.3, maxOutputTokens: 800 },
      }),
    });
  } catch (err) {
    throw new LlmError(`Gemini request failed: ${err?.message ?? err}`, { retryable: true });
  }

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    // 429 (quota) and 5xx are worth retrying later; 4xx means our request is wrong.
    throw new LlmError(`Gemini HTTP ${res.status}: ${body.slice(0, 300)}`, {
      status: res.status, retryable: res.status === 429 || res.status >= 500,
    });
  }

  const data = await res.json().catch(() => null);
  const content = data?.candidates?.[0]?.content;
  if (!content?.parts?.length) {
    throw new LlmError(`Gemini returned no content (${data?.candidates?.[0]?.finishReason ?? 'unknown'})`);
  }
  return { parts: content.parts };
}
