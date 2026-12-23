import { query } from '../config/database.js';
import { parsePagination } from '../utils/pagination.js';
import { cached } from '../cache/cache.js';
import { COVERS, zipSchema, findZip, toMiles, badZip, unknownZip } from '../services/zipMatching.js';

// Provider lists include ratings, which change when a review is posted, so
// they're kept for a shorter time than the rest of the catalog.
const PROVIDERS_TTL_SECONDS = 30;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// GET /api/providers/:id
// Public provider profile: business info, rating, the services they offer and
// when each is next available.
// The rating comes from the counters the reviews trigger maintains, so it is
// one row read, not an AVG over every review. Cached; a new review clears it.
export const getProvider = async (req, res) => {
  try {
    const { id } = req.params;
    if (!UUID_RE.test(id)) {
      return res.status(404).json({ success: false, error: 'Provider not found' });
    }

    const { value: provider, cache } = await cached(`catalog:provider:${id}`, PROVIDERS_TTL_SECONDS, async () => (await query(
      `SELECT p.user_id AS id,
              p.business_name,
              p.description,
              p.years_experience,
              p.is_demo,
              p.service_radius_km,
              p.rating_count,
              CASE WHEN p.rating_count > 0
                   THEN round(p.rating_sum::numeric / p.rating_count, 2)::float8
              END                                     AS rating_avg,
              (u.verification_status = 'verified')    AS is_fully_verified,
              u.verification_status                   AS "verificationStatus",
              u.full_name,
              u.avatar_url                            AS "avatarUrl",
              'provider'                              AS role,
              p.created_at                            AS member_since,
              coalesce((
                SELECT json_agg(json_build_object(
                         'id',               ps.id,
                         'service_id',       s.id,
                         'name',             s.name,
                         'description',      coalesce(ps.description, s.description),
                         'sub_category',     c.name,
                         'base_price',       ps.price_cents / 100.0,
                         'duration_minutes', ps.duration_minutes,
                         -- per service: a 2-hour job may fit later than a 1-hour one
                         'next_available',   next_available_slot(p.user_id, ps.duration_minutes)
                       ) ORDER BY c.name, s.sort_order, s.name)
                  FROM provider_services ps
                  JOIN services s   ON s.id = ps.service_id
                  JOIN categories c ON c.id = s.category_id
                 WHERE ps.provider_id = p.user_id AND ps.is_active
              ), '[]')                                AS services
         FROM providers p
         JOIN users u ON u.id = p.user_id AND u.deleted_at IS NULL
        WHERE p.user_id = $1 AND p.is_active`,
      [id],
    )).rows[0] ?? null);

    res.set('X-Cache', cache);
    if (!provider) {
      return res.status(404).json({ success: false, error: 'Provider not found' });
    }
    // Earliest opening across their services (ISO strings sort by time).
    const openings = provider.services.map((s) => s.next_available).filter(Boolean).sort();
    return res.json({ success: true, data: { ...provider, next_available: openings[0] ?? null } });

  } catch (err) {
    console.error('getProvider error:', err);
    return res.status(500).json({ success: false, error: 'Failed to fetch provider' });
  }
};

// The providers for one service. `near` adds the ZIP rule and the distance;
// both versions are fixed text, and values only ever go in as $1…$5.
// The inner query picks the page; "next available" is then worked out only
// for those rows, not for every provider offering the service.
const providersSql = (near) => `
  SELECT page.*,
         next_available_slot(page.id, page.duration_minutes) AS next_available
    FROM (
  SELECT p.user_id AS id,
         p.business_name,
         p.is_demo,
         p.rating_count,
         CASE WHEN p.rating_count > 0
              THEN round(p.rating_sum::numeric / p.rating_count, 2)::float8
         END                                     AS rating_avg,
         (u.verification_status = 'verified')    AS is_fully_verified,
         u.full_name,
         u.avatar_url,
         ps.id                                   AS offer_id,
         ps.price_cents,
         ps.price_cents / 100.0::float8          AS custom_price,
         ps.duration_minutes,
         ps.description                          AS custom_description
         ${near ? `, distance_km(p.home_latitude, p.home_longitude, $4, $5) AS distance_km,
         count(*) OVER ()                        AS total` : ''}
    FROM provider_services ps
    JOIN providers p ON p.user_id = ps.provider_id AND p.is_active
    JOIN users u     ON u.id = p.user_id AND u.deleted_at IS NULL
   WHERE ps.service_id = $1 AND ps.is_active
     ${near ? `AND ${COVERS('$4', '$5')}` : ''}
   ORDER BY ps.price_cents, p.rating_count DESC, p.user_id
   LIMIT $2 OFFSET $3
    ) page
   ORDER BY page.price_cents, page.rating_count DESC, page.id`;

const PROVIDERS_SQL      = providersSql(false);
const PROVIDERS_NEAR_SQL = providersSql(true);

// Nobody travels to this ZIP: the home ZIP of the closest provider who does
// this job, so the page can offer one that works.
const NEAREST_ZIP_SQL = `
  SELECT p.home_zip
    FROM provider_services ps
    JOIN providers p ON p.user_id = ps.provider_id AND p.is_active AND p.home_zip IS NOT NULL
    JOIN users u     ON u.id = p.user_id AND u.deleted_at IS NULL
   WHERE ps.service_id = $1 AND ps.is_active
   ORDER BY distance_km(p.home_latitude, p.home_longitude, $2, $3)
   LIMIT 1`;

async function loadProvidersNear(zip, serviceId, limit, offset) {
  const place = await findZip(zip);
  if (!place) return { unknown: true };
  const { rows } = await query(PROVIDERS_NEAR_SQL, [serviceId, limit, offset, place.latitude, place.longitude]);
  const providers = rows.map(({ distance_km: km, total: _total, ...row }) => ({ ...row, distance_miles: toMiles(km) }));
  if (rows.length || offset) return { providers, total: rows[0]?.total ?? 0 };
  const { rows: [nearest] } = await query(NEAREST_ZIP_SQL, [serviceId, place.latitude, place.longitude]);
  return { providers, total: 0, try_zip: nearest?.home_zip ?? null };
}

// GET /api/providers/by-service/:serviceId?zip=&page=&limit=
// Active providers offering a catalog service, cheapest first.
//   without zip  everyone. The ORDER BY matches the provider_services
//                (service_id, price_cents) index, so offers are read sorted.
//   with zip     only those who travel there, with distance_miles, `total`,
//                and `try_zip` (a ZIP that works) when there is nobody.
export const getProvidersByService = async (req, res) => {
  try {
    const serviceId = Number(req.params.serviceId);
    if (!Number.isInteger(serviceId) || serviceId < 1 || serviceId > 32767) {
      return res.status(400).json({ success: false, error: 'serviceId must be a catalog service ID' });
    }
    const { page, limit, offset } = parsePagination(req.query);

    if (req.query.zip !== undefined) {
      const zip = zipSchema.safeParse(req.query.zip);
      if (!zip.success) return badZip(res);
      // The ZIP is part of the key, so each ZIP has its own cached answer.
      const { value, cache } = await cached(
        `catalog:providers:${serviceId}:${zip.data}:${limit}:${offset}`, PROVIDERS_TTL_SECONDS,
        () => loadProvidersNear(zip.data, serviceId, limit, offset),
      );
      if (value.unknown) return unknownZip(res);
      const { providers, ...rest } = value;
      res.set('X-Cache', cache);
      return res.json({ success: true, zip: zip.data, count: providers.length, page, limit, ...rest, data: providers });
    }

    const { value: rows, cache } = await cached(
      `catalog:providers:${serviceId}:${limit}:${offset}`, PROVIDERS_TTL_SECONDS,
      async () => (await query(PROVIDERS_SQL, [serviceId, limit, offset])).rows,
    );
    res.set('X-Cache', cache);
    return res.json({ success: true, count: rows.length, page, limit, data: rows });

  } catch (err) {
    console.error('getProvidersByService error:', err);
    res.status(500).json({ success: false, error: 'Failed to fetch providers for service' });
  }
};

export default { getProvider, getProvidersByService };
