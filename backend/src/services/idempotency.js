// Idempotency keys: retrying a "create" request never creates two things.
//
// The client makes up a random key per action (e.g. per "Confirm booking"
// click) and sends it as `Idempotency-Key`. If the answer gets lost (network
// drop, timeout, double click), it sends the same request with the same key,
// and the server answers with what it answered the first time.
//
// How it works, inside the request's own transaction:
//   1. INSERT the key. If another request with the same key is running right
//      now, this INSERT waits for it (the primary key's lock) and then finds
//      its row: no two requests with one key ever both do the work.
//   2. Key already there → replay the saved answer (or 422 if the body differs).
//   3. Otherwise do the work and save the answer with the key. Both commit
//      together; if the work fails and rolls back, the key goes too, so a retry
//      runs again from scratch.
import { createHash } from 'node:crypto';

const KEY_RE = /^[A-Za-z0-9_-]{8,100}$/;
export const KEY_TTL_HOURS = 24;

/** The header value, or null if none was sent. Throws-free: an invalid one returns { invalid: true }. */
export function readKey(req) {
  const key = req.get('Idempotency-Key');
  if (key === undefined) return null;
  return KEY_RE.test(key) ? { key } : { invalid: true };
}

export const hashBody = (body) => createHash('sha256').update(JSON.stringify(body ?? null)).digest('hex');

/**
 * Claims the key for this request.
 * @returns {Promise<{ fresh: true } | { replay: { status, body } } | { mismatch: true }>}
 */
export async function claimKey(client, { userId, key, endpoint, hash }) {
  // Old keys of this user go first, so the table stays small without a cron job.
  await client.query(
    `DELETE FROM idempotency_keys
      WHERE user_id = $1 AND created_at < now() - make_interval(hours => $2)`,
    [userId, KEY_TTL_HOURS],
  );
  const { rowCount } = await client.query(
    `INSERT INTO idempotency_keys (user_id, key, endpoint, request_hash)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (user_id, key) DO NOTHING`,
    [userId, key, endpoint, hash],
  );
  if (rowCount === 1) return { fresh: true };

  const { rows: [saved] } = await client.query(
    `SELECT endpoint, request_hash, response_status, response_body
       FROM idempotency_keys WHERE user_id = $1 AND key = $2`,
    [userId, key],
  );
  if (saved.endpoint !== endpoint || saved.request_hash !== hash) return { mismatch: true };
  return { replay: { status: saved.response_status, body: saved.response_body } };
}

/** Saves the answer with the key (same transaction as the work). */
export async function saveResponse(client, { userId, key }, status, body) {
  await client.query(
    `UPDATE idempotency_keys SET response_status = $3, response_body = $4
      WHERE user_id = $1 AND key = $2`,
    [userId, key, status, JSON.stringify(body)],
  );
}

export const invalidKeyBody = {
  success: false,
  error: 'Idempotency-Key must be 8-100 letters, digits, "-" or "_".',
};
export const mismatchBody = {
  success: false,
  error: 'This Idempotency-Key was already used for a different request.',
  code: 'IDEMPOTENCY_KEY_REUSED',
};
