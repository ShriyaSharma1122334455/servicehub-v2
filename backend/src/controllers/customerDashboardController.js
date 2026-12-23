import { query } from '../config/database.js';
import { escapeLike } from '../utils/pagination.js';

// The dashboard groups booking statuses the way a customer thinks about them:
//   upcoming  = pending or confirmed and not over yet, or the provider is on
//               the way / working right now (even if it runs past the end)
//   completed = completed
//   cancelled = cancelled by either side, or declined by the provider
const UPCOMING  = `((b.status IN ('pending', 'confirmed') AND upper(b.scheduled_period) > now())
                    OR b.status IN ('on_the_way', 'in_progress'))`;
const CANCELLED = "b.status IN ('cancelled', 'declined')";

const LIST_FILTERS = {
  upcoming:  { where: UPCOMING,                  order: 'lower(b.scheduled_period) ASC' },
  completed: { where: "b.status = 'completed'",  order: 'lower(b.scheduled_period) DESC' },
  cancelled: { where: CANCELLED,                 order: 'lower(b.scheduled_period) DESC' },
  all:       { where: 'true',                    order: 'lower(b.scheduled_period) DESC' },
};

const LIST_LIMIT = 20;

/** Maps a database status to one of the three labels the dashboard shows. */
function toApiStatus(status) {
  if (['pending', 'confirmed', 'on_the_way', 'in_progress'].includes(status)) return 'upcoming';
  return status === 'declined' ? 'cancelled' : status;
}

/**
 * GET /api/dashboard/customer?status=upcoming|completed|cancelled|all&search=
 * Booking stats and a short list for the logged-in customer.
 * search = case-insensitive match on the provider's business name.
 */
export const getCustomerDashboard = async (req, res) => {
  try {
    const rawStatus = String(req.query.status ?? '').trim().toLowerCase();
    const filter = LIST_FILTERS[rawStatus] ?? LIST_FILTERS.all;
    const search = String(req.query.search ?? '').trim();

    const [statsResult, listResult] = await Promise.all([
      query(
        `SELECT count(*)                                                        AS total,
                count(*) FILTER (WHERE ${UPCOMING})                             AS upcoming,
                count(*) FILTER (WHERE ${UPCOMING} AND b.status = 'pending')    AS pending,
                count(*) FILTER (WHERE b.status = 'completed')                  AS completed,
                count(*) FILTER (WHERE ${CANCELLED})                            AS cancelled,
                coalesce(sum(coalesce(b.estimate_cents, b.price_cents)) FILTER (WHERE ${UPCOMING}), 0) AS scheduled_spend_cents
           FROM bookings b
          WHERE b.customer_id = $1`,
        [req.user.id],
      ),
      query(
        `SELECT b.id, b.status, lower(b.scheduled_period) AS date, b.arrives_at,
                s.name AS service_name, s.slug AS service_slug, c.slug AS category_slug,
                p.business_name AS provider_name, u.full_name AS provider_person,
                b.provider_id,
                coalesce(b.estimate_cents, b.price_cents) / 100.0::float8 AS price,
                concat_ws(', ', b.address_line1, b.address_city) AS address,
                EXISTS (SELECT 1 FROM reviews r WHERE r.booking_id = b.id) AS reviewed
           FROM bookings b
           JOIN provider_services ps ON ps.id = b.provider_service_id
           JOIN services s           ON s.id = ps.service_id
           JOIN categories c         ON c.id = s.category_id
           JOIN providers p          ON p.user_id = b.provider_id
           JOIN users u              ON u.id = b.provider_id
          WHERE b.customer_id = $1
            AND ${filter.where}
            AND ($2::text IS NULL OR p.business_name ILIKE $2)
          ORDER BY ${filter.order}
          LIMIT ${LIST_LIMIT}`,
        [req.user.id, search ? `%${escapeLike(search)}%` : null],
      ),
    ]);

    const s = statsResult.rows[0];
    return res.json({
      success: true,
      stats: {
        total:          s.total,
        upcoming:       s.upcoming,
        pending:        s.pending,
        completed:      s.completed,
        cancelled:      s.cancelled,
        scheduledSpend: s.scheduled_spend_cents / 100,
      },
      bookings: listResult.rows.map((b) => ({
        id:           b.id,
        serviceName:  b.service_name,
        providerName: b.provider_name,
        providerId:   b.provider_id,
        reviewed:     b.reviewed,
        date:         b.date,
        arrivesAt:    b.arrives_at,   // when the pro, on the way, said they'd be there
        status:       toApiStatus(b.status),
        state:        b.status,   // the exact step: pending, confirmed, on_the_way, …
        serviceSlug:  b.service_slug,
        categorySlug: b.category_slug,
        providerPerson: b.provider_person,
        price:        b.price,
        address:      b.address,
      })),
    });
  } catch (err) {
    console.error('getCustomerDashboard error:', err);
    return res.status(500).json({ success: false, error: 'Failed to fetch dashboard data' });
  }
};

export default { getCustomerDashboard };
