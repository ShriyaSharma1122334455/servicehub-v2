import { z } from 'zod';
import { query, withTransaction } from '../config/database.js';
import { checkSlotBookable } from '../services/availability.js';
import { parsePagination } from '../utils/pagination.js';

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
         b.price_cents / 100.0::float8              AS total_price,
         b.customer_notes, b.customer_notes         AS notes,
         b.cancellation_reason,
         json_build_object(
           'line1', b.address_line1, 'line2', b.address_line2, 'city', b.address_city,
           'state', b.address_state, 'postal_code', b.address_postal_code
         )                                          AS address,
         b.created_at, b.confirmed_at, b.on_the_way_at, b.started_at, b.completed_at, b.cancelled_at,
         -- every status change, oldest first: the booking's timeline
         (SELECT json_agg(json_build_object('status', e.to_status, 'at', e.created_at) ORDER BY e.id)
            FROM booking_events e WHERE e.booking_id = b.id)                             AS timeline,
         json_build_object('id', s.id, 'name', s.name, 'slug', s.slug)                   AS service,
         json_build_object('id', p.user_id, 'business_name', p.business_name,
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
    JOIN providers p          ON p.user_id = b.provider_id
    JOIN users cu             ON cu.id = b.customer_id`;

async function fetchBooking(id, db = { query }) {
  const { rows } = await db.query(`${BOOKING_SELECT} WHERE b.id = $1`, [id]);
  return rows[0] ?? null;
}

// The booking's customer, its provider, or an admin may see it. Anyone else
// gets 404, so ids of other people's bookings can't be discovered.
const canSee = (booking, user) =>
  user.role === 'admin' || booking.customer.id === user.id || booking.provider.id === user.id;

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
});

const reasonSchema = z.object({ reason: z.string().trim().min(1).max(500).optional() });

const validationError = (res, error) => res.status(400).json({
  success: false,
  error:   'Invalid input',
  details: error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
});

// ── POST /api/bookings ────────────────────────────────────────────────────
// Body: { provider_id, service_id (catalog id), scheduled_at (ISO), notes?,
//         address_street?, address_city?, address_state?, address_zip? }
// Without a full address in the body, the customer's default address is used.
export const createBooking = async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return validationError(res, parsed.error);
  const input = parsed.data;

  try {
    const result = await withTransaction(async (client) => {
      // 1. The provider's active offer for this catalog service.
      const { rows: offers } = await client.query(
        `SELECT ps.id, ps.price_cents, ps.duration_minutes, s.price_unit, p.time_zone
           FROM provider_services ps
           JOIN services s  ON s.id = ps.service_id AND s.is_active
           JOIN providers p ON p.user_id = ps.provider_id AND p.is_active
          WHERE ps.provider_id = $1 AND ps.service_id = $2 AND ps.is_active`,
        [input.provider_id, input.service_id],
      );
      const offer = offers[0];
      if (!offer) return { status: 404, error: 'This provider does not offer that service.' };

      // 2. Inside working hours, not during time off, far enough ahead.
      const slot = await checkSlotBookable(client, {
        providerId: input.provider_id,
        startsAt: input.scheduled_at,
        durationMinutes: offer.duration_minutes,
        timeZone: offer.time_zone,
      });
      if (!slot.ok) return { status: 409, error: slot.reason, code: 'SLOT_UNAVAILABLE' };

      // 3. Where the job happens: the address in the request, or the default one.
      let address;
      if (input.address_street && input.address_city && input.address_state && input.address_zip) {
        address = {
          id: null, line1: input.address_street, line2: null, city: input.address_city,
          state: input.address_state, postal_code: input.address_zip, latitude: null, longitude: null,
        };
      } else {
        const { rows } = await client.query(
          `SELECT id, line1, line2, city, state, postal_code, latitude, longitude
             FROM addresses WHERE user_id = $1 AND is_default`,
          [req.user.id],
        );
        address = rows[0];
        if (!address) return { status: 400, error: 'Please enter the address where the job will happen.' };
      }

      // 4. Create it. Price and address are copied in, so later edits to the
      //    offer or the saved address never change this booking.
      const { rows: created } = await client.query(
        `INSERT INTO bookings (customer_id, provider_id, provider_service_id, scheduled_period,
                               price_cents, price_unit,
                               address_line1, address_line2, address_city, address_state,
                               address_postal_code, address_latitude, address_longitude, address_id,
                               customer_notes)
         VALUES ($1, $2, $3,
                 tstzrange($4::timestamptz, $4::timestamptz + make_interval(mins => $5), '[)'),
                 $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
         RETURNING id`,
        [req.user.id, input.provider_id, offer.id, input.scheduled_at, offer.duration_minutes,
         offer.price_cents, offer.price_unit,
         address.line1, address.line2, address.city, address.state, address.postal_code,
         address.latitude, address.longitude, address.id, input.notes ?? null],
      );
      const bookingId = created[0].id;
      // No outbox insert here: database triggers record the booking event and
      // queue 'booking.status_changed' in this same transaction (0003, 0007).

      return { status: 201, booking: await fetchBooking(bookingId, client) };
    }, { actorId: req.user.id });

    if (result.error) {
      return res.status(result.status).json({ success: false, error: result.error, code: result.code });
    }
    return res.status(201).json({ success: true, data: result.booking });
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
    return res.json({ success: true, count: rows.length, page, limit, data: rows });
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
    return res.json({ success: true, data: booking });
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
function statusChange({ to, who, needsReason = false }) {
  return async (req, res) => {
    const parsed = reasonSchema.safeParse(req.body ?? {});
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
                    cancellation_reason = COALESCE($3, cancellation_reason)
              WHERE id = $1`,
            [booking.id, to, reason],
          );
        } catch (err) {
          if (err.code === '23514') {
            return { status: 409, error: `A booking that's ${label(booking.status)} can't be changed to ${label(to)}.` };
          }
          throw err;
        }
        return { status: 200, booking: await fetchBooking(booking.id, client) };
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
// PUT /api/bookings/:id/on-the-way  provider: confirmed → on_the_way
export const onTheWayBooking = statusChange({ to: 'on_the_way', who: ['provider'] });
// PUT /api/bookings/:id/start       provider: confirmed/on_the_way → in_progress
export const startBooking    = statusChange({ to: 'in_progress', who: ['provider'] });
// PUT /api/bookings/:id/cancel    customer or provider: pending/confirmed → cancelled
export const cancelBooking   = statusChange({ to: 'cancelled', who: ['customer', 'provider'], needsReason: true });

export default {
  createBooking, listBookings, getBooking, acceptBooking, rejectBooking, completeBooking, cancelBooking,
  onTheWayBooking, startBooking,
};
