import { z } from 'zod';
import { withTransaction } from '../config/database.js';
import { parsePagination } from '../utils/pagination.js';
import { cached } from '../cache/cache.js';
import { COVERS, zipSchema, findZip, toMiles, unknownZip } from '../services/zipMatching.js';

// Results include "next available", which moves as bookings come in. Half a
// minute of staleness is fine: booking re-checks the slot anyway.
const SEARCH_TTL_SECONDS = 30;

// How alike two strings must be (0–1) to count as a fuzzy match. Picked by
// trying real typos against the catalog: "plumbr" → Plumbing scores 0.71,
// "clening" → Cleaning 0.55, "eletrician" → Electrical 0.36. Lower lets
// in unrelated words.
const FUZZY_THRESHOLD = 0.35;

const SORTS = ['relevance', 'price', 'rating'];

const dollars = z.coerce.number().min(0).max(100000).transform((d) => Math.round(d * 100));

const querySchema = z.object({
  q:              z.string().trim().max(100).optional().transform((s) => s || null),
  category:       z.string().trim().max(50).optional(),
  minPrice:       dollars.optional(),
  maxPrice:       dollars.optional(),
  minRating:      z.coerce.number().min(1).max(5).optional(),
  availableToday: z.enum(['true', 'false', '1', '0']).optional().transform((v) => v === 'true' || v === '1'),
  sort:           z.enum(SORTS).optional(),
  zip:            zipSchema.optional(),
});

// ── The search query ──────────────────────────────────────────────────────
// Results are *offers* (one provider × one service, with that provider's
// price), because that is what a customer books.
//
//   ms  — services matching the text: full-text on name + description, or a
//         fuzzy (trigram) match on the service or category name
//   mp  — providers matching the text: full-text or fuzzy business name
//   matches — offers whose service OR provider matched, after the filters
//   page    — one page, in the chosen order, with the total count
//
// Each CTE uses its own GIN index (search_vector, *_trgm). "q <% name" is
// the trigram word-similarity operator; it can use the index, unlike
// "word_similarity(q, name) > x", which would compute it for every row.
//
// `near` adds "travels to this ZIP" ($11, $12 = its latitude and longitude).
// Two fixed texts instead of "$11 IS NULL OR …", which would stop Postgres
// from using the coverage index.
const searchSql = (near) => `
WITH q AS (
  SELECT $1::text AS raw,
         CASE WHEN $1::text IS NULL THEN NULL ELSE websearch_to_tsquery('english', $1) END AS tsq
),
ms AS (
  SELECT s.id,
         greatest(ts_rank(s.search_vector, q.tsq) * 2,
                  word_similarity(q.raw, s.name),
                  word_similarity(q.raw, c.name)) AS score
    FROM q, services s
    JOIN categories c ON c.id = s.category_id
   WHERE q.raw IS NOT NULL
     AND (s.search_vector @@ q.tsq OR q.raw <% s.name OR q.raw <% c.name)
),
mp AS (
  SELECT p.user_id,
         greatest(ts_rank(p.search_vector, q.tsq) * 2,
                  word_similarity(q.raw, p.business_name)) AS score
    FROM q, providers p
   WHERE q.raw IS NOT NULL
     AND (p.search_vector @@ q.tsq OR q.raw <% p.business_name)
),
matches AS (
  SELECT ps.id AS offer_id, ps.provider_id, ps.service_id, ps.price_cents, ps.duration_minutes,
         greatest(coalesce(ms.score, 0), coalesce(mp.score, 0)) AS score,
         CASE WHEN p.rating_count > 0 THEN p.rating_sum::numeric / p.rating_count END AS rating_avg,
         p.rating_count
         ${near ? ', distance_km(p.home_latitude, p.home_longitude, $11, $12) AS distance_km' : ''}
    FROM provider_services ps
    JOIN services s   ON s.id = ps.service_id AND s.is_active
    JOIN categories c ON c.id = s.category_id
    JOIN providers p  ON p.user_id = ps.provider_id AND p.is_active
    JOIN users u      ON u.id = p.user_id AND u.deleted_at IS NULL
    LEFT JOIN ms ON ms.id = ps.service_id
    LEFT JOIN mp ON mp.user_id = ps.provider_id
   WHERE ps.is_active
     ${near ? `AND ${COVERS('$11', '$12')}` : ''}
     AND ($1::text     IS NULL OR ms.id IS NOT NULL OR mp.user_id IS NOT NULL)
     AND ($2::smallint IS NULL OR s.category_id = $2)
     AND ($3::text     IS NULL OR c.slug = $3)
     AND ($4::int      IS NULL OR ps.price_cents >= $4)
     AND ($5::int      IS NULL OR ps.price_cents <= $5)
     AND ($6::numeric  IS NULL OR (p.rating_count > 0 AND p.rating_sum >= $6 * p.rating_count))
     -- "Available today": first the cheap question (do they work today at
     -- all?), and only then compute today's free slots. CASE guarantees that
     -- order; with a plain AND, Postgres may evaluate either side first.
     AND (NOT $7::boolean OR CASE
           WHEN NOT EXISTS (SELECT 1 FROM provider_working_hours w
                             WHERE w.provider_id = ps.provider_id
                               AND w.day_of_week = extract(isodow FROM now() AT TIME ZONE p.time_zone))
           THEN false
           ELSE next_available_slot(ps.provider_id, ps.duration_minutes, 1) IS NOT NULL
         END)
),
page AS (
  SELECT m.*,
         count(*) OVER () AS total,
         row_number() OVER (ORDER BY
           CASE WHEN $8 = 'price'     THEN m.price_cents END ASC,
           CASE WHEN $8 = 'rating'    THEN m.rating_avg  END DESC NULLS LAST,
           CASE WHEN $8 = 'relevance' THEN m.score       END DESC,
           -- Ties (equally good text matches): better-rated, then more
           -- reviewed, then cheaper.
           m.rating_avg DESC NULLS LAST, m.rating_count DESC, m.price_cents, m.offer_id) AS ord
    FROM matches m
   ORDER BY ord
   LIMIT $9 OFFSET $10
)
SELECT pg.offer_id,
       pg.price_cents,
       pg.price_cents / 100.0::float8                  AS price,
       pg.duration_minutes,
       round(pg.score::numeric, 3)::float8             AS score,
       pg.total,
       ${near ? 'pg.distance_km,' : ''}
       json_build_object('id', s.id, 'name', s.name, 'slug', s.slug,
                         'price_unit', s.price_unit)    AS service,
       json_build_object('id', c.id, 'name', c.name, 'slug', c.slug) AS category,
       json_build_object('id', p.user_id, 'business_name', p.business_name,
                         'full_name', u.full_name, 'avatar_url', u.avatar_url,
                         'is_demo', p.is_demo,
                         'rating_count', p.rating_count,
                         'rating_avg', round(pg.rating_avg, 2),
                         'is_fully_verified', u.verification_status = 'verified') AS provider,
       -- Only for the rows on this page (≤ limit calls), not every match.
       next_available_slot(pg.provider_id, pg.duration_minutes) AS next_available
  FROM page pg
  JOIN services s   ON s.id = pg.service_id
  JOIN categories c ON c.id = s.category_id
  JOIN providers p  ON p.user_id = pg.provider_id
  JOIN users u      ON u.id = p.user_id
 ORDER BY pg.ord`;

const SEARCH_SQL      = searchSql(false);
const SEARCH_NEAR_SQL = searchSql(true);

// ── GET /api/search ───────────────────────────────────────────────────────
// ?q=&category=&minPrice=&maxPrice=&minRating=&availableToday=&sort=&zip=&page=&limit=
//   q          free text, typos tolerated ("plumbr", "water heatr")
//   category   category id (1) or slug (plumbing)
//   minPrice / maxPrice   dollars
//   minRating  1–5 (average stars)
//   availableToday  true → only offers with a free slot today
//   zip        only providers who travel to this ZIP; adds distance_miles
//   sort       relevance (default with q) | price | rating (default without q)
export const search = async (req, res) => {
  const parsed = querySchema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      error:   'Invalid search',
      details: parsed.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
    });
  }
  const { q, category, minPrice, maxPrice, minRating, availableToday, zip } = parsed.data;
  const sort = parsed.data.sort ?? (q ? 'relevance' : 'rating');
  const { page, limit, offset } = parsePagination(req.query, { defaultLimit: 12, maxLimit: 50 });

  const categoryId   = /^\d+$/.test(category ?? '') ? Number(category) : null;
  const categorySlug = category && categoryId === null ? category.toLowerCase() : null;
  const params = [
    q, categoryId, categorySlug, minPrice ?? null, maxPrice ?? null, minRating ?? null,
    availableToday ?? false, sort, limit, offset,
  ];

  try {
    // Same search text with different capitals or spacing → same cache entry.
    const key = `search:${JSON.stringify([q?.toLowerCase().replace(/\s+/g, ' '), ...params.slice(1), zip ?? null])}`;
    const { value: rows, cache } = await cached(key, SEARCH_TTL_SECONDS, async () => {
      const place = zip ? await findZip(zip) : null;
      if (zip && !place) return null;
      // SET LOCAL needs a transaction; it only lasts until COMMIT, so the
      // threshold never leaks onto other requests sharing the connection.
      return withTransaction(async (client) => {
        await client.query(`SET LOCAL pg_trgm.word_similarity_threshold = ${FUZZY_THRESHOLD}`);
        const { rows: found } = place
          ? await client.query(SEARCH_NEAR_SQL, [...params, place.latitude, place.longitude])
          : await client.query(SEARCH_SQL, params);
        return found.map(({ distance_km: km, ...row }) => (place ? { ...row, distance_miles: toMiles(km) } : row));
      });
    });
    if (!rows) return unknownZip(res);

    res.set('X-Cache', cache);
    const total = rows[0]?.total ?? 0;
    return res.json({
      success: true,
      total,
      page,
      limit,
      sort,
      data: rows.map(({ total: _t, ...row }) => row),
    });
  } catch (err) {
    console.error('search error:', err);
    return res.status(500).json({ success: false, error: 'Search failed' });
  }
};

export default { search };
