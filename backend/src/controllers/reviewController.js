import { z } from 'zod';
import { query } from '../config/database.js';
import { parsePagination } from '../utils/pagination.js';
import { cached, invalidate } from '../cache/cache.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Service pages show "what customers say". Ratings move slowly, so a minute
// of staleness is fine; a new review clears it anyway (see createReview).
const SERVICE_REVIEWS_TTL_SECONDS = 60;

// Most of the rules live in the database (0004_reviews…sql), not here:
//   • reviews.booking_id is UNIQUE           → one review per booking
//   • FK (booking_id, reviewer_id) → bookings (id, customer_id)
//                                            → only the booking's customer
//   • trigger reviews_require_completed_booking → only completed bookings
//   • trigger reviews_update_provider_rating → keeps providers.rating_count /
//                                              rating_sum in step, atomically
// So the API can't drift from the rules, and two requests racing each other
// can't both get through.

const REVIEW_COLUMNS = `
  r.id, r.booking_id, r.rating, r.comment, r.created_at,
  r.provider_reply, r.provider_replied_at,
  json_build_object('full_name', u.full_name, 'avatar_url', u.avatar_url) AS reviewer,
  s.name AS service_name`;

const REVIEW_JOINS = `
  JOIN users u              ON u.id  = r.reviewer_id
  JOIN bookings b           ON b.id  = r.booking_id
  JOIN provider_services ps ON ps.id = b.provider_service_id
  JOIN services s           ON s.id  = ps.service_id`;

const createSchema = z.object({
  booking_id: z.string().regex(UUID_RE, 'booking_id must be a valid id'),
  rating:     z.coerce.number().int().min(1, 'Rating must be 1–5').max(5, 'Rating must be 1–5'),
  comment:    z.string().trim().max(2000).optional()
                .transform((c) => (c ? c : null)),   // "" → no comment
});

// ── POST /api/reviews ─────────────────────────────────────────────────────
// Body: { booking_id, rating (1–5), comment? }. Customers only.
export const createReview = async (req, res) => {
  const parsed = createSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      error:   'Invalid input',
      details: parsed.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
    });
  }
  const { booking_id, rating, comment } = parsed.data;

  try {
    // INSERT … SELECT: the row is built from the booking itself, filtered to
    // this customer. Someone else's booking matches nothing → 0 rows → 404,
    // so booking ids can't be probed.
    const { rows } = await query(
      `INSERT INTO reviews (booking_id, reviewer_id, provider_id, rating, comment)
       SELECT b.id, b.customer_id, b.provider_id, $3, $4
         FROM bookings b
        WHERE b.id = $1 AND b.customer_id = $2
       RETURNING id, booking_id, provider_id, rating, comment, created_at`,
      [booking_id, req.user.id, rating, comment],
    );

    if (rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Booking not found' });
    }

    // Provider lists, the provider's profile, service pages and search
    // results all show ratings. Clear them so the new review appears
    // straight away.
    await Promise.all([invalidate('catalog:provider'), invalidate('reviews:'), invalidate('search:')]);

    return res.status(201).json({ success: true, data: rows[0] });

  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({
        success: false, code: 'ALREADY_REVIEWED', error: 'You have already reviewed this booking.',
      });
    }
    if (err.code === '23514' && /only completed bookings/.test(err.message)) {
      return res.status(409).json({
        success: false, code: 'NOT_COMPLETED', error: 'You can only review a completed booking.',
      });
    }
    console.error('createReview error:', err);
    return res.status(500).json({ success: false, error: 'Failed to create review' });
  }
};

// ── GET /api/reviews/:providerId?page=1&limit=5 ───────────────────────────
// Public. Visible reviews for a provider, newest first.
export const getProviderReviews = async (req, res) => {
  try {
    const { providerId } = req.params;
    const { page, limit, offset } = parsePagination(req.query, { defaultLimit: 5, maxLimit: 50 });
    if (!UUID_RE.test(providerId)) {
      return res.json({ success: true, data: { reviews: [], count: 0, totalPages: 0, page } });
    }

    // The total comes from the counter the trigger maintains, instead of a
    // COUNT(*) over every review on every page load.
    const [list, counter] = await Promise.all([
      query(
        `SELECT ${REVIEW_COLUMNS}
           FROM reviews r ${REVIEW_JOINS}
          WHERE r.provider_id = $1 AND NOT r.is_hidden
          ORDER BY r.created_at DESC, r.id DESC
          LIMIT $2 OFFSET $3`,
        [providerId, limit, offset],
      ),
      query('SELECT rating_count FROM providers WHERE user_id = $1', [providerId]),
    ]);

    const count = counter.rows[0]?.rating_count ?? 0;
    return res.json({
      success: true,
      data: { reviews: list.rows, count, totalPages: Math.ceil(count / limit), page },
    });

  } catch (err) {
    console.error('getProviderReviews error:', err);
    return res.status(500).json({ success: false, error: 'Failed to fetch reviews' });
  }
};

// ── GET /api/reviews/service/:serviceId?limit=10 ──────────────────────────
// Public. Latest reviews across every provider offering a catalog service,
// plus the average and count over all of them. Cached in Redis.
export const getServiceReviews = async (req, res) => {
  try {
    const serviceId = Number(req.params.serviceId);
    if (!Number.isInteger(serviceId) || serviceId < 1 || serviceId > 32767) {
      return res.status(400).json({ success: false, error: 'serviceId must be a catalog service ID' });
    }
    const { limit } = parsePagination(req.query, { defaultLimit: 10, maxLimit: 50 });

    const { value, cache } = await cached(
      `reviews:service:${serviceId}:${limit}`,
      SERVICE_REVIEWS_TTL_SECONDS,
      async () => {
        const [list, totals] = await Promise.all([
          query(
            `SELECT ${REVIEW_COLUMNS}
               FROM reviews r ${REVIEW_JOINS}
              WHERE ps.service_id = $1 AND NOT r.is_hidden
              ORDER BY r.created_at DESC, r.id DESC
              LIMIT $2`,
            [serviceId, limit],
          ),
          query(
            `SELECT count(*) AS count,
                    coalesce(round(avg(r.rating), 1), 0)::float8 AS avg_rating
               FROM reviews r
               JOIN bookings b           ON b.id  = r.booking_id
               JOIN provider_services ps ON ps.id = b.provider_service_id
              WHERE ps.service_id = $1 AND NOT r.is_hidden`,
            [serviceId],
          ),
        ]);
        return {
          reviews:   list.rows,
          count:     totals.rows[0].count,
          avgRating: totals.rows[0].avg_rating,
        };
      },
    );

    res.set('X-Cache', cache);
    return res.json({ success: true, data: value });

  } catch (err) {
    console.error('getServiceReviews error:', err);
    return res.status(500).json({ success: false, error: 'Failed to fetch service reviews' });
  }
};

export default { createReview, getProviderReviews, getServiceReviews };
