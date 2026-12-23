import { query } from '../config/database.js';

const BREAKDOWN_LIMIT = 20;
const CALENDAR_ALLOWED_STATUSES = new Set([
  'pending', 'confirmed', 'on_the_way', 'in_progress', 'completed', 'cancelled', 'declined',
]);
// "Confirmed" on the dashboard = accepted and not finished: includes jobs the
// provider is on the way to or working on.
const ACTIVE = "('confirmed', 'on_the_way', 'in_progress')";
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function safeTimezone(timezone) {
  if (!timezone) return null;
  try {
    Intl.DateTimeFormat('en-US', { timeZone: timezone }).format(new Date());
    return timezone;
  } catch {
    return null;
  }
}

function normalizeStatuses(input) {
  if (!input) return ['confirmed'];
  const statuses = String(input)
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s) => CALENDAR_ALLOWED_STATUSES.has(s));
  return statuses.length > 0 ? statuses : ['confirmed'];
}

// One booking row as the dashboard shows it. Date and time are in the
// dashboard's time zone ($2), so "Mon 09:00" means 9 AM where the provider is.
// The street address is there only once the provider has accepted.
const ROW_SELECT = `
  SELECT b.id, b.status,
         lower(b.scheduled_period)                                         AS scheduled_at,
         (extract(epoch FROM upper(b.scheduled_period) - lower(b.scheduled_period)) / 60)::int AS duration_minutes,
         to_char(lower(b.scheduled_period) AT TIME ZONE $2, 'YYYY-MM-DD')  AS scheduled_date,
         to_char(lower(b.scheduled_period) AT TIME ZONE $2, 'HH24:MI')     AS scheduled_time,
         coalesce(b.estimate_cents, b.price_cents) / 100.0::float8         AS total_price,
         s.name                                                            AS service_name,
         s.slug                                                            AS service_slug,
         c.slug                                                            AS category_slug,
         b.address_city || ', ' || b.address_state || ' ' || b.address_postal_code AS area,
         CASE WHEN b.confirmed_at IS NOT NULL
              THEN concat_ws(', ', b.address_line1, b.address_line2, b.address_city,
                             b.address_state || ' ' || b.address_postal_code) END AS address,
         -- Between the two ZIP codes, not to the door, so it gives nothing away.
         round(distance_km(pr.home_latitude, pr.home_longitude, z.latitude, z.longitude) / 1.609344)::int AS distance_miles,
         b.customer_notes                                                  AS notes,
         b.damage_assessment_id IS NOT NULL                                AS has_photo,
         cu.full_name                                                      AS customer_name
    FROM bookings b
    JOIN provider_services ps ON ps.id = b.provider_service_id
    JOIN services s           ON s.id = ps.service_id
    JOIN categories c         ON c.id = s.category_id
    JOIN users cu             ON cu.id = b.customer_id
    JOIN providers pr         ON pr.user_id = b.provider_id
    LEFT JOIN zip_locations z ON z.zip = left(b.address_postal_code, 5)
   WHERE b.provider_id = $1`;

/**
 * GET /api/dashboard/provider
 *   ?start_date=YYYY-MM-DD&end_date=YYYY-MM-DD   calendar range (optional)
 *   ?statuses=confirmed,pending                  calendar statuses (default: confirmed)
 *   ?timezone=America/New_York                   default: the provider's own time zone
 *
 * Stats, the pending/confirmed lists and a day-by-day calendar for the
 * logged-in provider.
 */
export const getProviderDashboard = async (req, res) => {
  try {
    const startDate = DATE_RE.test(req.query.start_date ?? '') ? String(req.query.start_date) : null;
    const endDate   = DATE_RE.test(req.query.end_date ?? '')   ? String(req.query.end_date)   : null;
    const calendarStatuses = normalizeStatuses(req.query.statuses);

    const { rows: providerRows } = await query(
      `SELECT user_id AS id, business_name, time_zone, rating_count,
              CASE WHEN rating_count > 0 THEN round(rating_sum::numeric / rating_count, 2)::float8 END AS rating_avg
         FROM providers WHERE user_id = $1`,
      [req.user.id],
    );
    const provider = providerRows[0];
    if (!provider) {
      return res.status(404).json({
        success: false,
        error: 'Provider profile not found. Complete your provider profile setup first',
      });
    }

    const timezone = safeTimezone(req.query.timezone) ?? provider.time_zone;
    const hasCalendarRange = Boolean(startDate && endDate);

    const [statsResult, pendingResult, confirmedResult, calendarResult] = await Promise.all([
      query(
        `SELECT count(*)                                                         AS total_bookings,
                count(*) FILTER (WHERE status = 'pending')                       AS pending,
                count(*) FILTER (WHERE status IN ${ACTIVE})                      AS confirmed,
                count(*) FILTER (WHERE status = 'completed')                     AS completed,
                count(*) FILTER (WHERE status IN ('cancelled', 'declined'))      AS cancelled,
                coalesce(sum(coalesce(estimate_cents, price_cents)) FILTER (WHERE status = 'completed'), 0) AS earnings_cents,
                -- finished since Monday 00:00 in the dashboard's time zone
                coalesce(sum(coalesce(estimate_cents, price_cents)) FILTER (
                  WHERE status = 'completed'
                    AND completed_at >= date_trunc('week', now() AT TIME ZONE $2) AT TIME ZONE $2), 0) AS week_cents
           FROM bookings WHERE provider_id = $1`,
        [req.user.id, timezone],
      ),
      query(`${ROW_SELECT} AND b.status = 'pending'
             ORDER BY lower(b.scheduled_period) LIMIT ${BREAKDOWN_LIMIT}`, [req.user.id, timezone]),
      query(`${ROW_SELECT} AND b.status IN ${ACTIVE}
             ORDER BY lower(b.scheduled_period) LIMIT ${BREAKDOWN_LIMIT}`, [req.user.id, timezone]),
      query(
        `${ROW_SELECT}
           AND b.status = ANY($3::booking_status[])
           AND ($4::date IS NULL OR (lower(b.scheduled_period) AT TIME ZONE $2)::date >= $4)
           AND ($5::date IS NULL OR (lower(b.scheduled_period) AT TIME ZONE $2)::date <= $5)
         ORDER BY lower(b.scheduled_period)`,
        [req.user.id, timezone, calendarStatuses,
         hasCalendarRange ? startDate : null, hasCalendarRange ? endDate : null],
      ),
    ]);

    // Group the calendar rows by local date.
    const dayMap = new Map();
    for (const row of calendarResult.rows) {
      if (!dayMap.has(row.scheduled_date)) dayMap.set(row.scheduled_date, []);
      dayMap.get(row.scheduled_date).push(row);
    }
    const calendar = [...dayMap.entries()].map(([date, items]) => ({ date, items }));

    const s = statsResult.rows[0];
    return res.json({
      success: true,
      data: {
        provider: {
          id:            provider.id,
          business_name: provider.business_name,
          rating_avg:    provider.rating_avg,
          rating_count:  provider.rating_count,
        },
        stats: {
          total_bookings: s.total_bookings,
          pending:        s.pending,
          confirmed:      s.confirmed,
          completed:      s.completed,
          cancelled:      s.cancelled,
          total_earnings: s.earnings_cents / 100,
          week_earnings:  s.week_cents / 100,
        },
        breakdown: {
          pending:   pendingResult.rows,
          confirmed: confirmedResult.rows,
        },
        calendar,
        calendar_meta: {
          start_date:        startDate,
          end_date:          endDate,
          statuses:          calendarStatuses,
          provider_timezone: timezone,
          last_refreshed_at: new Date().toISOString(),
        },
      },
    });
  } catch (err) {
    console.error('getProviderDashboard error:', err);
    return res.status(500).json({ success: false, error: 'Failed to load provider dashboard' });
  }
};

export default { getProviderDashboard };
