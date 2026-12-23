import { z } from 'zod';
import { query, withTransaction } from '../config/database.js';
import { checkSlotBookable } from '../services/availability.js';
import { parsePagination } from '../utils/pagination.js';
import { parseQuestions, estimateJob } from '../services/jobEstimate.js';
import { readKey, hashBody, claimKey, saveResponse, invalidKeyBody, mismatchBody } from '../services/idempotency.js';

const BOOKING_STATUSES = ['pending', 'confirmed', 'on_the_way', 'in_progress', 'completed', 'cancelled', 'declined'];
// For messages people read ("already on the way", not "already on_the_way").
const LABEL = { on_the_way: 'on the way', in_progress: 'in progress' };
const label = (status) => LABEL[status] ?? status;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ── Response shape ────────────────────────────────────────────────────────
// One SELECT used by every endpoint, so a booking always looks the same.
// total_price (dollars) and notes are kept for the existing frontend pages.
const BOOKING_SELECT = `
  SELECT b.id, b.status,
         lower(b.scheduled_period)                  AS scheduled_at,
         upper(b.scheduled_period)                  AS ends_at,
         b.price_cents, b.price_unit,
         -- the estimate from the job details; older bookings only have the base price
         coalesce(b.estimate_cents, b.price_cents) / 100.0::float8 AS total_price,
         b.estimate_cents, b.job_details,
         b.customer_notes, b.customer_notes         AS notes,
         b.cancellation_reason,
         json_build_object(
           'line1', b.address_line1, 'line2', b.address_line2, 'city', b.address_city,
           'state', b.address_state, 'postal_code', b.address_postal_code
         )                                          AS address,
         b.created_at, b.confirmed_at, b.on_the_way_at, b.arrives_at, b.started_at, b.completed_at, b.cancelled_at,
         -- every status change, oldest first: the booking's timeline
         (SELECT json_agg(json_build_object('status', e.to_status, 'at', e.created_at) ORDER BY e.id)
            FROM booking_events e WHERE e.booking_id = b.id)                             AS timeline,
         json_build_object('id', s.id, 'name', s.name, 'slug', s.slug,
                           'category_slug', c.slug)                                      AS service,
         json_build_object('id', p.user_id, 'business_name', p.business_name,
                           'full_name', pu.full_name,
                           'time_zone', p.time_zone)                                     AS provider,
         json_build_object('id', cu.id, 'full_name', cu.full_name)                       AS customer,
         -- null until the customer reviews it (one review per booking)
         (SELECT json_build_object('id', r.id, 'rating', r.rating, 'comment', r.comment)
            FROM reviews r WHERE r.booking_id = b.id)                                     AS review,
         -- null unless the customer attached a photo; status pending until
         -- the worker has run the AI assessment
         (SELECT json_build_object(
                   'id', da.id, 'status', da.status, 'summary', da.summary,
                   'recommendation', da.recommendation, 'estimated_cost', da.estimated_cost,
                   'confidence', da.confidence::float8, 'completed_at', da.completed_at,
                   'suggested_services', (SELECT coalesce(json_agg(json_build_object('id', sv.id, 'name', sv.name)
                                                           ORDER BY das.rank), '[]')
                                            FROM damage_assessment_services das
                                            JOIN services sv ON sv.id = das.service_id
                                           WHERE das.assessment_id = da.id))
            FROM damage_assessments da WHERE da.id = b.damage_assessment_id)              AS assessment
    FROM bookings b
    JOIN provider_services ps ON ps.id = b.provider_service_id
    JOIN services s           ON s.id  = ps.service_id
    JOIN categories c         ON c.id  = s.category_id
    JOIN providers p          ON p.user_id = b.provider_id
    JOIN users pu             ON pu.id = p.user_id
    JOIN users cu             ON cu.id = b.customer_id`;

async function fetchBooking(id, db = { query }) {
  const { rows } = await db.query(`${BOOKING_SELECT} WHERE b.id = $1`, [id]);
  return rows[0] ?? null;
}

// The booking's customer, its provider, or an admin may see it. Anyone else
// gets 404, so ids of other people's bookings can't be discovered.
const canSee = (booking, user) =>
  user.role === 'admin' || booking.customer.id === user.id || booking.provider.id === user.id;

// Until a provider accepts, they see the area of the job but not the street
// address, so a request (or one they declined) never reveals where someone lives.
const visibleTo = (user, booking) =>
  booking.provider.id === user.id && !booking.confirmed_at
    ? { ...booking, address: { ...booking.address, line1: null, line2: null } }
    : booking;

const notFound = (res) => res.status(404).json({ success: false, error: 'Booking not found' });

// ── Input validation ──────────────────────────────────────────────────────
const createSchema = z.object({
  provider_id:    z.string().regex(UUID_RE, 'provider_id must be a valid id'),
  service_id:     z.coerce.number().int().min(1).max(32767),
  scheduled_at:   z.iso.datetime({ offset: true }),
  notes:          z.string().trim().max(1000).optional(),
  address_street: z.string().trim().min(1).max(200).optional(),
  address_city:   z.string().trim().min(1).max(100).optional(),
  address_state:  z.string().trim().length(2).transform((s) => s.toUpperCase())
                    .refine((s) => /^[A-Z]{2}$/.test(s), 'State must be a 2-letter code').optional(),
  address_zip:    z.string().trim().regex(/^[0-9]{5}(-[0-9]{4})?$/, 'ZIP must look like 07102').optional(),
  // A saved address of this customer, instead of typing one.
  address_id:     z.string().regex(UUID_RE, 'address_id must be a valid id').optional(),
  // Save the typed address for next time.
  save_address:   z.boolean().optional(),
  address_label:  z.string().trim().min(1).max(50).optional(),
  // Answers to the service's questions; checked against them in jobEstimate.js.
  job_details:    z.record(z.string().max(40), z.union([z.number(), z.string().max(40)])).optional(),
});

const estimateSchema = z.object({
  provider_id: createSchema.shape.provider_id,
  service_id:  createSchema.shape.service_id,
  job_details: createSchema.shape.job_details,
});

// At most this many saved addresses per customer.
const MAX_SAVED_ADDRESSES = 10;

// The provider's active offer for a catalog service, with the service's questions.
async function loadOffer(db, providerId, serviceId) {
  const { rows } = await db.query(
    `SELECT ps.id, ps.price_cents, ps.duration_minutes, s.price_unit, s.job_questions, p.time_zone, p.is_demo
       FROM provider_services ps
       JOIN services s  ON s.id = ps.service_id AND s.is_active
       JOIN providers p ON p.user_id = ps.provider_id AND p.is_active
      WHERE ps.provider_id = $1 AND ps.service_id = $2 AND ps.is_active`,
    [providerId, serviceId],
  );
  if (!rows[0]) return null;
  return { ...rows[0], questions: parseQuestions(rows[0].job_questions) };
}

const NO_OFFER = 'This provider does not offer that service.';

const detailsError = (res, errors) => res.status(400).json({
  success: false, error: 'Please check the job details.', details: errors,
});

// ── POST /api/bookings/estimate ───────────────────────────────────────────
// Body: { provider_id, service_id, job_details? }
// The questions for this service and the price for these answers, so the
// booking form can show the estimate before booking. The same function prices
// the booking itself, so the two always agree.
export const estimateBooking = async (req, res) => {
  const parsed = estimateSchema.safeParse(req.body);
  if (!parsed.success) return validationError(res, parsed.error);
  const input = parsed.data;
  try {
    const offer = await loadOffer({ query }, input.provider_id, input.service_id);
    if (!offer) return res.status(404).json({ success: false, error: NO_OFFER });

    const result = estimateJob(offer, offer.questions, input.job_details);
    if (!result.ok) return detailsError(res, result.errors);

    return res.json({
      success: true,
      data: {
        questions:        offer.questions,
        price_cents:      offer.price_cents,
        price_unit:       offer.price_unit,
        duration_minutes: offer.duration_minutes,
        is_demo:          offer.is_demo,
        base_cents:       result.base_cents,
        estimate_cents:   result.estimate_cents,
        lines:            result.lines,
        details:          result.details,
      },
    });
  } catch (err) {
    console.error('estimateBooking error:', err);
    return res.status(500).json({ success: false, error: 'Failed to work out the estimate' });
  }
};

// Saves the typed address for the customer, or finds the same one already
// saved (the addresses_user_dedupe index, 0011). The first one becomes the
// default. Returns the address id, or null when the customer is at the limit.
// The user row lock makes two bookings at once take turns here, so the count
// and the "is there a default yet" check can't race.
async function saveAddress(client, userId, address, label) {
  await client.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [userId]);
  const { rows: existing } = await client.query(
    `SELECT id FROM addresses
      WHERE user_id = $1 AND lower(btrim(line1)) = lower(btrim($2))
        AND lower(coalesce(btrim(line2), '')) = lower(coalesce(btrim($3), ''))
        AND lower(btrim(city)) = lower(btrim($4)) AND state = $5 AND postal_code = $6`,
    [userId, address.line1, address.line2, address.city, address.state, address.postal_code],
  );
  if (existing[0]) return existing[0].id;

  const { rows: counted } = await client.query(
    'SELECT count(*)::int AS n FROM addresses WHERE user_id = $1', [userId],
  );
  if (counted[0].n >= MAX_SAVED_ADDRESSES) return null;

  const { rows } = await client.query(
    `INSERT INTO addresses (user_id, label, line1, line2, city, state, postal_code, is_default)
     VALUES ($1, $2, $3, $4, $5, $6, $7,
             NOT EXISTS (SELECT 1 FROM addresses WHERE user_id = $1 AND is_default))
     ON CONFLICT (user_id, lower(btrim(line1)), lower(coalesce(btrim(line2), '')),
                  lower(btrim(city)), state, postal_code)
     DO UPDATE SET updated_at = now()
     RETURNING id`,
    [userId, label ?? 'Home', address.line1, address.line2, address.city, address.state, address.postal_code],
  );
  return rows[0].id;
}

const reasonSchema = z.object({ reason: z.string().trim().min(1).max(500).optional() });
// Setting out: how long until they arrive. Optional, they may not know.
const setOutSchema = z.object({ eta_minutes: z.literal([10, 20, 30], 'Choose 10, 20 or 30 minutes').optional() });

const validationError = (res, error) => res.status(400).json({
  success: false,
  error:   'Invalid input',
  details: error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
});

// ── POST /api/bookings ────────────────────────────────────────────────────
// Body: { provider_id, service_id (catalog id), scheduled_at (ISO), notes?,
//         address_street?, address_city?, address_state?, address_zip?,
//         address_id? | save_address?, address_label?, job_details? }
// Without an address_id or a full address, the customer's default address is used.
export const createBooking = async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return validationError(res, parsed.error);
  const input = parsed.data;
  const idem = readKey(req);
  if (idem?.invalid) return res.status(400).json(invalidKeyBody);

  try {
    // The booking itself. Runs inside the transaction below.
    const book = async (client) => {
      // 1. The provider's active offer for this catalog service, and the
      //    estimate from the customer's answers (worked out here, never sent
      //    by the client).
      const offer = await loadOffer(client, input.provider_id, input.service_id);
      if (!offer) return { status: 404, error: NO_OFFER };
      const job = estimateJob(offer, offer.questions, input.job_details);
      if (!job.ok) return { status: 400, error: 'Please check the job details.', details: job.errors };

      // 2. Inside working hours, not during time off, far enough ahead.
      //    FOR SHARE on the provider: bookings don't block each other, but
      //    adding time off (FOR UPDATE, providerSetupController) waits for
      //    them, so time off can't be added over a booking being made now.
      await client.query('SELECT 1 FROM providers WHERE user_id = $1 FOR SHARE', [input.provider_id]);
      const slot = await checkSlotBookable(client, {
        providerId: input.provider_id,
        startsAt: input.scheduled_at,
        durationMinutes: offer.duration_minutes,
        timeZone: offer.time_zone,
      });
      if (!slot.ok) return { status: 409, error: slot.reason, code: 'SLOT_UNAVAILABLE' };

      // 3. Where the job happens: a saved address, the typed one (saved too
      //    if asked), or the customer's default address.
      let address;
      let addressSaved = false;
      const ADDRESS_COLUMNS = 'id, line1, line2, city, state, postal_code, latitude, longitude';
      if (input.address_id) {
        const { rows } = await client.query(
          `SELECT ${ADDRESS_COLUMNS} FROM addresses WHERE id = $1 AND user_id = $2`,
          [input.address_id, req.user.id],
        );
        address = rows[0];
        // Someone else's address id looks the same as a missing one.
        if (!address) return { status: 400, error: 'That saved address was not found.' };
      } else if (input.address_street && input.address_city && input.address_state && input.address_zip) {
        address = {
          id: null, line1: input.address_street, line2: null, city: input.address_city,
          state: input.address_state, postal_code: input.address_zip, latitude: null, longitude: null,
        };
        if (input.save_address) {
          address.id = await saveAddress(client, req.user.id, address, input.address_label);
          addressSaved = address.id !== null;
        }
      } else {
        const { rows } = await client.query(
          `SELECT ${ADDRESS_COLUMNS} FROM addresses WHERE user_id = $1 AND is_default`,
          [req.user.id],
        );
        address = rows[0];
        if (!address) return { status: 400, error: 'Please enter the address where the job will happen.' };
      }

      // 4. Does this provider travel there? An unknown ZIP or a provider who
      //    hasn't set their area gives no row or NULL, and is let through.
      const { rows: [trip] } = await client.query(
        `SELECT p.business_name,
                distance_km(p.home_latitude, p.home_longitude, z.latitude, z.longitude) > p.service_radius_km AS too_far
           FROM providers p JOIN zip_locations z ON z.zip = left($2, 5)
          WHERE p.user_id = $1`,
        [input.provider_id, address.postal_code],
      );
      if (trip?.too_far) {
        return {
          status: 409, code: 'OUT_OF_AREA',
          error: `${trip.business_name} doesn’t travel to ${address.postal_code}. Use another address or pick another pro.`,
        };
      }

      // 5. Create it. Price and address are copied in, so later edits to the
      //    offer or the saved address never change this booking.
      const { rows: created } = await client.query(
        `INSERT INTO bookings (customer_id, provider_id, provider_service_id, scheduled_period,
                               price_cents, price_unit,
                               address_line1, address_line2, address_city, address_state,
                               address_postal_code, address_latitude, address_longitude, address_id,
                               customer_notes, job_details, estimate_cents)
         VALUES ($1, $2, $3,
                 tstzrange($4::timestamptz, $4::timestamptz + make_interval(mins => $5), '[)'),
                 $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
         RETURNING id`,
        [req.user.id, input.provider_id, offer.id, input.scheduled_at, offer.duration_minutes,
         offer.price_cents, offer.price_unit,
         address.line1, address.line2, address.city, address.state, address.postal_code,
         address.latitude, address.longitude, address.id, input.notes ?? null,
         JSON.stringify(job.details), job.estimate_cents],
      );
      const bookingId = created[0].id;
      // No outbox insert here: database triggers record the booking event and
      // queue 'booking.status_changed' in this same transaction (0003, 0007).

      return { status: 201, booking: await fetchBooking(bookingId, client), addressSaved };
    };

    // With an Idempotency-Key, a retried request gets the first answer back
    // instead of making a second booking (src/services/idempotency.js).
    const reply = await withTransaction(async (client) => {
      const claim = idem && await claimKey(client, {
        userId: req.user.id, key: idem.key, endpoint: 'POST /api/bookings', hash: hashBody(input),
      });
      if (claim?.mismatch) return { status: 422, body: mismatchBody };
      if (claim?.replay) return { ...claim.replay, replayed: true };

      const result = await book(client);
      const answer = result.error
        ? { status: result.status, body: { success: false, error: result.error, code: result.code, details: result.details } }
        : { status: 201, body: { success: true, data: result.booking, address_saved: result.addressSaved } };
      if (idem) await saveResponse(client, { userId: req.user.id, key: idem.key }, answer.status, answer.body);
      return answer;
    }, { actorId: req.user.id });

    if (reply.replayed) res.set('Idempotent-Replayed', 'true');
    return res.status(reply.status).json(reply.body);
  } catch (err) {
    // The no-double-booking exclusion constraint: another booking won the race.
    if (err.code === '23P01') {
      return res.status(409).json({
        success: false,
        error:   'This time slot is no longer available. Please choose another time.',
        code:    'SLOT_UNAVAILABLE',
      });
    }
    if (err.code === '23514' && /bookings_not_self/.test(err.constraint ?? err.message)) {
      return res.status(400).json({ success: false, error: 'You cannot book yourself.' });
    }
    console.error('createBooking error:', err);
    return res.status(500).json({ success: false, error: 'Failed to create booking' });
  }
};

// ── GET /api/bookings?status=&page=&limit= ────────────────────────────────
// Customers see bookings they made; providers see bookings made with them.
export const listBookings = async (req, res) => {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const status = BOOKING_STATUSES.includes(req.query.status)
      ? req.query.status
      : null;
    const column = req.user.role === 'provider' ? 'b.provider_id' : 'b.customer_id';

    const { rows } = await query(
      `${BOOKING_SELECT}
        WHERE ${column} = $1
          AND ($2::booking_status IS NULL OR b.status = $2)
        ORDER BY lower(b.scheduled_period) DESC
        LIMIT $3 OFFSET $4`,
      [req.user.id, status, limit, offset],
    );
    return res.json({
      success: true, count: rows.length, page, limit, data: rows.map((b) => visibleTo(req.user, b)),
    });
  } catch (err) {
    console.error('listBookings error:', err);
    return res.status(500).json({ success: false, error: 'Failed to list bookings' });
  }
};

// ── GET /api/bookings/:id ─────────────────────────────────────────────────
export const getBooking = async (req, res) => {
  try {
    if (!UUID_RE.test(req.params.id)) return notFound(res);
    const booking = await fetchBooking(req.params.id);
    if (!booking || !canSee(booking, req.user)) return notFound(res);
    return res.json({ success: true, data: visibleTo(req.user, booking) });
  } catch (err) {
    console.error('getBooking error:', err);
    return res.status(500).json({ success: false, error: 'Failed to fetch booking' });
  }
};

// ── Status changes ────────────────────────────────────────────────────────
// The database trigger enforces which changes are allowed (migration 0010:
// pending → confirmed → on_the_way → in_progress → completed, plus declining
// and cancelling), fills in the timestamps, and logs each change with who made
// it. That log (booking_events) feeds notifications and live updates.
function statusChange({ to, who, needsReason = false, schema = reasonSchema }) {
  return async (req, res) => {
    const parsed = schema.safeParse(req.body ?? {});
    if (!parsed.success) return validationError(res, parsed.error);
    if (!UUID_RE.test(req.params.id)) return notFound(res);

    try {
      const result = await withTransaction(async (client) => {
        const { rows } = await client.query(
          'SELECT id, status, customer_id, provider_id FROM bookings WHERE id = $1 FOR UPDATE',
          [req.params.id],
        );
        const booking = rows[0];
        const isProvider = booking?.provider_id === req.user.id;
        const isCustomer = booking?.customer_id === req.user.id;
        const allowed = booking && ((who.includes('provider') && isProvider) || (who.includes('customer') && isCustomer));
        if (!allowed) return { status: 404, error: 'Booking not found' };
        if (booking.status === to) return { status: 409, error: `This booking is already ${label(to)}.` };

        const reason = parsed.data.reason
          ?? (needsReason ? (isProvider ? 'Declined by provider' : 'Cancelled by customer') : null);
        try {
          await client.query(
            `UPDATE bookings
                SET status = $2,
                    cancellation_reason = COALESCE($3, cancellation_reason),
                    arrives_at = COALESCE(now() + make_interval(mins => $4), arrives_at)
              WHERE id = $1`,
            [booking.id, to, reason, parsed.data.eta_minutes ?? null],
          );
        } catch (err) {
          if (err.code === '23514') {
            return { status: 409, error: `A booking that's ${label(booking.status)} can't be changed to ${label(to)}.` };
          }
          throw err;
        }
        return { status: 200, booking: visibleTo(req.user, await fetchBooking(booking.id, client)) };
      }, { actorId: req.user.id });

      if (result.error) return res.status(result.status).json({ success: false, error: result.error });
      return res.json({ success: true, data: result.booking });
    } catch (err) {
      console.error(`booking ${to} error:`, err);
      return res.status(500).json({ success: false, error: 'Failed to update booking' });
    }
  };
}

// PUT /api/bookings/:id/accept    provider: pending → confirmed
export const acceptBooking   = statusChange({ to: 'confirmed', who: ['provider'] });
// PUT /api/bookings/:id/reject    provider: pending → declined
export const rejectBooking   = statusChange({ to: 'declined',  who: ['provider'], needsReason: true });
// PUT /api/bookings/:id/complete  provider: confirmed → completed
export const completeBooking = statusChange({ to: 'completed', who: ['provider'] });
// PUT /api/bookings/:id/on-the-way  provider: confirmed → on_the_way, body { eta_minutes? }
export const onTheWayBooking = statusChange({ to: 'on_the_way', who: ['provider'], schema: setOutSchema });
// PUT /api/bookings/:id/start       provider: confirmed/on_the_way → in_progress
export const startBooking    = statusChange({ to: 'in_progress', who: ['provider'] });
// PUT /api/bookings/:id/cancel    customer or provider: pending/confirmed → cancelled
export const cancelBooking   = statusChange({ to: 'cancelled', who: ['customer', 'provider'], needsReason: true });

export default {
  createBooking, listBookings, getBooking, acceptBooking, rejectBooking, completeBooking, cancelBooking,
  onTheWayBooking, startBooking,
};
