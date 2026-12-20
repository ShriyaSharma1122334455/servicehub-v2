// ── Booking photos ────────────────────────────────────────────────────────
// POST /api/bookings/:id/photo  (customer)  attach one photo to a pending booking
// GET  /api/bookings/:id/photo  (customer or provider)  the photo itself
//
// Uploading doesn't wait for the AI: it stores the photo, creates a pending
// assessment and queues 'assessment.requested', all in one transaction. The
// worker fills in the result (queue/handlers.js) and notifies the provider.
import { fileTypeFromBuffer } from 'file-type';
import { query, withTransaction } from '../config/database.js';
import { savePhoto, loadPhoto, MAX_PHOTO_BYTES } from '../services/photoStore.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png']);

const fail = (res, status, error) => res.status(status).json({ success: false, error });
const notFound = (res) => fail(res, 404, 'Booking not found');

export const uploadBookingPhoto = async (req, res) => {
  try {
    if (!UUID_RE.test(req.params.id)) return notFound(res);
    if (!req.file?.buffer?.length) return fail(res, 400, 'Attach a photo (field name: photo).');
    if (req.file.size > MAX_PHOTO_BYTES) return fail(res, 413, 'Photo is too large (max 5 MB).');

    // Trust the file's first bytes, not its name or the browser's label.
    const detected = await fileTypeFromBuffer(req.file.buffer).catch(() => null);
    if (!detected || !ALLOWED_TYPES.has(detected.mime)) {
      return fail(res, 400, 'Only JPEG and PNG photos are allowed.');
    }

    const result = await withTransaction(async (client) => {
      // Lock the booking so two uploads can't both attach a photo.
      const { rows: [booking] } = await client.query(
        `SELECT id, customer_id, status, damage_assessment_id
           FROM bookings WHERE id = $1 FOR UPDATE`,
        [req.params.id],
      );
      if (!booking || booking.customer_id !== req.user.id) return { status: 404 };
      if (booking.status !== 'pending') return { status: 409, error: 'Photos can only be added while the booking is pending.' };
      if (booking.damage_assessment_id) return { status: 409, error: 'This booking already has a photo.' };

      const { rows: [assessment] } = await client.query(
        `INSERT INTO damage_assessments (id, user_id, image_key)
         SELECT x.id, $1, 'pending' FROM (SELECT uuidv7() AS id) x
         RETURNING id, status, created_at`,
        [req.user.id],
      );
      const imageKey = await savePhoto(client, assessment.id, req.file.buffer, detected.mime);
      await client.query('UPDATE damage_assessments SET image_key = $2 WHERE id = $1', [assessment.id, imageKey]);
      await client.query('UPDATE bookings SET damage_assessment_id = $2 WHERE id = $1', [booking.id, assessment.id]);
      await client.query(
        `INSERT INTO outbox (topic, payload)
         VALUES ('assessment.requested', jsonb_build_object('assessment_id', $1::text, 'booking_id', $2::text))`,
        [assessment.id, booking.id],
      );
      return { status: 202, assessment };
    // No retry: the photo file is written inside; a retry would write a second one.
    }, { actorId: req.user.id, retries: 0 });

    if (result.status === 404) return notFound(res);
    if (result.status === 409) return fail(res, 409, result.error);
    // 202 Accepted: stored, the assessment follows in the background.
    return res.status(202).json({ success: true, data: { assessment: result.assessment } });
  } catch (err) {
    console.error('uploadBookingPhoto error:', err);
    return fail(res, 500, 'Failed to save the photo');
  }
};

export const getBookingPhoto = async (req, res) => {
  try {
    if (!UUID_RE.test(req.params.id)) return notFound(res);
    const { rows: [booking] } = await query(
      'SELECT customer_id, provider_id, damage_assessment_id FROM bookings WHERE id = $1',
      [req.params.id],
    );
    const allowed = booking && (req.user.role === 'admin'
      || booking.customer_id === req.user.id || booking.provider_id === req.user.id);
    if (!allowed || !booking.damage_assessment_id) return notFound(res);

    const photo = await loadPhoto({ query }, booking.damage_assessment_id);
    if (!photo) return notFound(res);

    res.set({
      'Content-Type': photo.contentType,
      'Content-Length': String(photo.bytes.length),
      // Private: only this person's browser may keep a copy, for an hour.
      'Cache-Control': 'private, max-age=3600',
    });
    return res.send(photo.bytes);
  } catch (err) {
    console.error('getBookingPhoto error:', err);
    return fail(res, 500, 'Failed to load the photo');
  }
};
