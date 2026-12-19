// ── 'assessment.requested': analyze a booking photo ───────────────────────
// Sent when a customer attaches a photo to a booking (bookingPhotoController).
// Runs the photo through VDA, saves the result, suggests matching services,
// and tells the provider. Safe to receive twice (queues deliver at least once).
import { query, withTransaction } from '../config/database.js';
import { loadPhoto } from '../services/photoStore.js';
import { assessPhoto, parseConfidence } from '../services/vdaClient.js';
import { matchAssessmentToCatalog } from '../services/catalogMatchmaking.js';
import { sanitizeTaskInput } from '../utils/promptSanitizer.js';
import { publishToUsers } from '../live/publish.js';

// A worker that started longer ago than this probably crashed: let another
// one take over. (VDA itself gives up after ~100 s.)
const CLAIM_LEASE = '3 minutes';

/** Thrown when another worker is on it right now: the queue retries later. */
export class InProgressElsewhere extends Error {
  constructor() { super('Assessment is being processed by another worker'); this.name = 'InProgressElsewhere'; }
}

const firstSentence = (text, max = 160) => {
  const s = (text.match(/^.*?[.!?](\s|$)/)?.[0] ?? text).trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

export async function assessmentRequested(payload) {
  const id = payload.assessment_id;

  // 1. Claim it. Only one worker gets the row back; a duplicate delivery
  //    finds it done (nothing to do) or in progress (try again later).
  const { rows: [claimed] } = await query(
    `UPDATE damage_assessments SET processing_started_at = now()
      WHERE id = $1 AND status = 'pending'
        AND (processing_started_at IS NULL OR processing_started_at < now() - interval '${CLAIM_LEASE}')
      RETURNING id`,
    [id],
  );
  if (!claimed) {
    const { rows: [row] } = await query('SELECT status FROM damage_assessments WHERE id = $1', [id]);
    if (!row || row.status !== 'pending') return { skipped: row ? `already ${row.status}` : 'assessment deleted' };
    throw new InProgressElsewhere();
  }
  const release = () => query('UPDATE damage_assessments SET processing_started_at = NULL WHERE id = $1', [id]);

  // 2. What we need: the photo, and the booking for context.
  const { rows: [booking] } = await query(
    `SELECT b.id, b.provider_id, b.customer_notes, s.name AS service_name, u.full_name AS customer_name
       FROM bookings b
       JOIN provider_services ps ON ps.id = b.provider_service_id
       JOIN services s           ON s.id = ps.service_id
       JOIN users u              ON u.id = b.customer_id
      WHERE b.damage_assessment_id = $1`,
    [id],
  );
  const photo = await loadPhoto({ query }, id);
  if (!booking || !photo) {
    await markFailed(id, 'Booking or photo no longer exists.');
    return { failed: 'booking or photo missing' };
  }

  const task = sanitizeTaskInput(booking.customer_notes || '', 500)
    || `Assess the problem in this photo for a ${booking.service_name} job.`;

  // 3. Ask the AI. Busy or unreachable → release the claim and let the queue
  //    retry. A result that will never work (bad image) → failed, no retry.
  let result;
  try {
    result = await assessPhoto({ bytes: photo.bytes, contentType: photo.contentType, task });
  } catch (err) {
    if (err.retryable !== false) {
      await release();
      throw err;
    }
    await markFailed(id, err.message);
    return { failed: err.message };
  }

  const { recommended_services: services } = await matchAssessmentToCatalog(
    { assessment: result.assessment, recommendation: result.recommendation }, task,
  );

  // 4. Save everything and tell the provider, all or nothing.
  const outcome = await withTransaction(async (client) => {
    const { rowCount } = await client.query(
      `UPDATE damage_assessments
          SET status = 'completed', completed_at = now(), processing_started_at = NULL,
              summary = left($2, 2000), recommendation = left($3, 2000), estimated_cost = left($4, 100),
              confidence = $5, latency_ms = $6, raw_result = $7,
              detected_category_id = (SELECT category_id FROM services WHERE id = $8)
        WHERE id = $1 AND status = 'pending'`,
      [id, result.assessment, result.recommendation, result.estimated_cost_usd,
        parseConfidence(result.confidence_score), result.latencyMs,
        JSON.stringify({ ...result, latencyMs: undefined }), services[0]?.id ?? null],
    );
    if (rowCount === 0) return { skipped: 'completed by another worker' };

    // Suggested services, best first (rank 1, 2, 3), in one statement.
    await client.query(
      `INSERT INTO damage_assessment_services (assessment_id, service_id, rank)
       SELECT $1, sid, ord FROM unnest($2::smallint[]) WITH ORDINALITY AS t(sid, ord)
       ON CONFLICT DO NOTHING`,
      [id, services.map((svc) => Number(svc.id))],
    );
    await client.query(
      `INSERT INTO notifications (user_id, booking_id, kind, title, body)
       VALUES ($1, $2, 'assessment_ready', 'Photo assessment ready', $3)`,
      [booking.provider_id, booking.id,
        `${booking.customer_name}'s photo (${booking.service_name}): ${firstSentence(result.assessment)} `
        + `Estimate ${result.estimated_cost_usd}.`],
    );
    return { completed: id, services: services.length };
  });

  // 5. Live: the provider's open bookings page shows the result right away.
  //    (After the commit, so a page that reloads finds it saved.)
  if (outcome.completed) {
    await publishToUsers([booking.provider_id], { type: 'booking', booking_id: booking.id });
    await publishToUsers([booking.provider_id], { type: 'notification' });
  }
  return outcome;
}

async function markFailed(id, message) {
  await query(
    `UPDATE damage_assessments
        SET status = 'failed', error_message = left($2, 1000), processing_started_at = NULL
      WHERE id = $1 AND status = 'pending'`,
    [id, message],
  );
}
