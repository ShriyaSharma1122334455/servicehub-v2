/* eslint-disable no-await-in-loop -- work is done one message at a time, in order, on purpose */
// ── Outbox relay ──────────────────────────────────────────────────────────
// Moves messages from the `outbox` table to the queue.
//
// Why not send to SQS straight from the API? Because "save the booking" and
// "send the message" can't be one atomic step: a crash in between loses the
// message, or announces a booking that rolled back. Instead the API writes
// the message into the outbox in the same transaction as the change (a
// trigger does it), and this relay publishes it afterwards, retrying until
// it gets through.
//
// Delivery is "at least once": if SQS accepted a message but we crash before
// marking it sent, it's sent again later. Consumers must handle duplicates
// (notifications have a unique key for this).
import { withTransaction } from '../config/database.js';

export const BATCH_SIZE   = 10;   // SQS sends at most 10 per request
export const MAX_ATTEMPTS = 10;   // then the row is marked 'failed' for a human to look at

// Wait before retrying: 2, 4, 8 … seconds, at most 5 minutes.
export const backoffSeconds = (attempts) => Math.min(2 ** attempts, 300);

// Publishes one batch of due messages. `publish(messages)` returns
// { sent: [ids], failed: [{ id, error }] }. Returns how many rows it handled.
export function relayBatch({ publish, batchSize = BATCH_SIZE, maxAttempts = MAX_ATTEMPTS }) {
  return withTransaction(async (client) => {
    // SKIP LOCKED: several relays can run at once without taking the same
    // rows; each locks its own batch and skips rows another has locked.
    const { rows } = await client.query(
      `SELECT id, topic, payload, created_at
         FROM outbox
        WHERE status = 'pending' AND available_at <= now()
        ORDER BY available_at, id
        LIMIT $1
          FOR UPDATE SKIP LOCKED`,
      [batchSize],
    );
    if (rows.length === 0) return 0;

    let result;
    try {
      result = await publish(rows);
    } catch (err) {
      result = { sent: [], failed: rows.map((r) => ({ id: r.id, error: err.message })) };
    }

    if (result.sent.length) {
      await client.query(
        `UPDATE outbox
            SET status = 'sent', sent_at = now(), attempts = attempts + 1, last_error = NULL
          WHERE id = ANY($1::bigint[])`,
        [result.sent],
      );
    }
    for (const { id, error } of result.failed) {
      await client.query(
        `UPDATE outbox
            SET attempts     = attempts + 1,
                last_error   = left($2, 2000),
                available_at = now() + make_interval(secs => least(power(2, attempts + 1), 300)),
                status       = CASE WHEN attempts + 1 >= $3 THEN 'failed'::outbox_status
                                    ELSE 'pending'::outbox_status END
          WHERE id = $1`,
        [id, error, maxAttempts],
      );
    }
    return rows.length;
    // No retry: the messages were already published; a retry would send them again.
  }, { retries: 0 });
}
