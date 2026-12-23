import { query } from '../config/database.js';
import { parsePagination, escapeLike } from '../utils/pagination.js';
import { cached } from '../cache/cache.js';

// The catalog plus each service's price range and provider count. A new or
// changed offer can take up to this long to show up (see src/cache/cache.js).
const SERVICES_TTL_SECONDS = 60;

// ── Catalog reads (PostgreSQL) ────────────────────────────────────────────
// Each catalog service is returned with its category and a summary of the
// active offers for it: how many providers offer it, their price range, and
// the average of the visible reviews for it (null when there are none).
// Prices are integer cents; starting_price is the same value in dollars.
const SERVICE_SELECT = `
  SELECT s.id, s.slug, s.name, s.description, s.default_duration_minutes, s.price_unit,
         json_build_object('id', c.id, 'slug', c.slug, 'name', c.name) AS category,
         coalesce(o.provider_count, 0)  AS provider_count,
         o.min_price_cents,
         o.max_price_cents,
         o.min_price_cents / 100.0::float8 AS starting_price,
         r.rating_avg,
         r.rating_count
    FROM services s
    JOIN categories c ON c.id = s.category_id
    LEFT JOIN LATERAL (
      SELECT count(*)            AS provider_count,
             min(ps.price_cents) AS min_price_cents,
             max(ps.price_cents) AS max_price_cents
        FROM provider_services ps
        JOIN providers p ON p.user_id = ps.provider_id AND p.is_active
       WHERE ps.service_id = s.id AND ps.is_active
    ) o ON true
    LEFT JOIN LATERAL (
      SELECT round(avg(rv.rating), 1)::float8 AS rating_avg,
             count(*)                         AS rating_count
        FROM provider_services ps
        JOIN bookings b ON b.provider_service_id = ps.id
        JOIN reviews rv ON rv.booking_id = b.id AND NOT rv.is_hidden
       WHERE ps.service_id = s.id
    ) r ON true`;

const dollarsToCents = (value) => {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
};

// GET /api/services?category=&search=&minPrice=&maxPrice=&page=&limit=
//   category: category ID (1) or slug (plumbing); prices in dollars.
export const listServices = async (req, res) => {
  try {
    const { category, search, minPrice, maxPrice } = req.query;
    const { page, limit, offset } = parsePagination(req.query);

    const categoryId   = /^\d+$/.test(category ?? '') ? Number(category) : null;
    const categorySlug = category && categoryId === null ? String(category) : null;
    const searchText   = search ? `%${escapeLike(String(search).trim())}%` : null;
    const params = [categoryId, categorySlug, searchText,
                    dollarsToCents(minPrice), dollarsToCents(maxPrice), limit, offset];

    // Free-text searches are too varied to be worth caching; browsing by
    // category is the hot path. The key holds every parameter, so different
    // filters never share an entry.
    const load = async () => (await query(
      `${SERVICE_SELECT}
        WHERE s.is_active
          AND ($1::smallint IS NULL OR s.category_id = $1)
          AND ($2::text     IS NULL OR c.slug = $2)
          AND ($3::text     IS NULL OR s.name ILIKE $3)
          AND ($4::int      IS NULL OR o.min_price_cents >= $4)
          AND ($5::int      IS NULL OR o.min_price_cents <= $5)
        ORDER BY c.id, s.sort_order, s.name
        LIMIT $6 OFFSET $7`,
      params,
    )).rows;

    let rows;
    if (searchText) {
      rows = await load();
      res.set('X-Cache', 'BYPASS');
    } else {
      const result = await cached(`catalog:services:${JSON.stringify(params)}`, SERVICES_TTL_SECONDS, load);
      rows = result.value;
      res.set('X-Cache', result.cache);
    }

    return res.json({ success: true, count: rows.length, page, limit, data: rows });
  } catch (err) {
    console.error('listServices error:', err);
    res.status(500).json({ success: false, error: 'Failed to list services' });
  }
};

// GET /api/services/:id   (catalog IDs are small integers, e.g. 102)
export const getService = async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1 || id > 32767) {
      return res.status(404).json({ success: false, error: 'Service not found' });
    }

    // Unknown IDs are cached too (as null), so repeated requests for a
    // missing service don't each reach the database.
    const { value: service, cache } = await cached(`catalog:service:${id}`, SERVICES_TTL_SECONDS, async () =>
      (await query(`${SERVICE_SELECT} WHERE s.id = $1`, [id])).rows[0] ?? null);
    res.set('X-Cache', cache);
    if (!service) {
      return res.status(404).json({ success: false, error: 'Service not found' });
    }

    res.json({ success: true, data: service });
  } catch (err) {
    console.error('getService error:', err);
    res.status(500).json({ success: false, error: 'Failed to fetch service' });
  }
};

export default { listServices, getService };
