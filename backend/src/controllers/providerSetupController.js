// "My business": a provider sets up what they sell and when they work.
//
//   GET    /api/providers/me/setup             everything the page shows, in one call
//   PUT    /api/providers/me/services/:id      add or change an offer for catalog service :id
//   PUT    /api/providers/me/hours             replace the weekly hours
//   PUT    /api/providers/me/area              home ZIP and how far they travel
//   POST   /api/providers/me/time-off          block a period
//   DELETE /api/providers/me/time-off/:id      unblock it
//
// All of it changes what customers see (search, provider pages, free slots),
// so every write clears the cached catalog and search results.
import { z } from 'zod';
import { query, withTransaction } from '../config/database.js';
import { invalidate } from '../cache/cache.js';
import { KM_PER_MILE, zipSchema, unknownZip } from '../services/zipMatching.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const MAX_TIME_OFF_DAYS = 90;

const fail = (res, status, error, extra = {}) => res.status(status).json({ success: false, error, ...extra });
const zodFail = (res, err) => fail(res, 400, err.issues[0]?.message ?? 'Invalid input', {
  details: err.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
});

const clearCustomerCaches = () => Promise.all([invalidate('catalog:'), invalidate('search:')]);

// ── GET /api/providers/me/setup ───────────────────────────────────────────
export const getSetup = async (req, res) => {
  const id = req.user.id;
  try {
    const [profile, catalog, hours, timeOff, upcoming] = await Promise.all([
      query('SELECT business_name, time_zone, home_zip, service_radius_km FROM providers WHERE user_id = $1', [id]),
      // Every active catalog service, with this provider's offer if there is one.
      query(
        `SELECT s.id AS service_id, s.name, s.description AS service_description,
                s.price_unit, s.default_duration_minutes,
                c.id AS category_id, c.name AS category, c.slug AS category_slug,
                ps.id IS NOT NULL AS offered, ps.price_cents, ps.duration_minutes,
                ps.description, coalesce(ps.is_active, false) AS is_active,
                (pc.provider_id IS NOT NULL) AS in_my_trades
           FROM services s
           JOIN categories c ON c.id = s.category_id
           LEFT JOIN provider_services ps ON ps.service_id = s.id AND ps.provider_id = $1
           LEFT JOIN provider_categories pc ON pc.provider_id = $1 AND pc.category_id = s.category_id
          WHERE s.is_active
          ORDER BY c.id, s.sort_order, s.name`,
        [id],
      ),
      query(
        `SELECT day_of_week, to_char(start_time, 'HH24:MI') AS start_time, to_char(end_time, 'HH24:MI') AS end_time
           FROM provider_working_hours WHERE provider_id = $1
          ORDER BY day_of_week, start_time`,
        [id],
      ),
      query(
        `SELECT t.id, lower(t.period) AS starts_at, upper(t.period) AS ends_at, t.reason
           FROM provider_time_off t
          WHERE t.provider_id = $1 AND upper(t.period) > now()
          ORDER BY lower(t.period)`,
        [id],
      ),
      query(
        `SELECT count(*)::int AS n FROM bookings
          WHERE provider_id = $1 AND booking_holds_slot(status) AND upper(scheduled_period) > now()`,
        [id],
      ),
    ]);
    if (!profile.rows[0]) return fail(res, 404, 'Provider profile not found');

    const activeOffers = catalog.rows.filter((r) => r.is_active).length;
    const hasHours = hours.rows.length > 0;
    const hasArea = profile.rows[0].home_zip !== null;
    return res.json({
      success: true,
      data: {
        business_name: profile.rows[0].business_name,
        time_zone: profile.rows[0].time_zone,
        home_zip: profile.rows[0].home_zip,
        travel_miles: Math.round(profile.rows[0].service_radius_km / KM_PER_MILE),
        services: catalog.rows,
        hours: hours.rows,
        time_off: timeOff.rows,
        upcoming_bookings: upcoming.rows[0].n,
        // What the dashboard's setup checklist shows.
        checklist: {
          has_active_service: activeOffers > 0,
          has_hours: hasHours,
          has_area: hasArea,
          bookable: activeOffers > 0 && hasHours && hasArea,
        },
      },
    });
  } catch (err) {
    console.error('getSetup error:', err);
    return fail(res, 500, 'Failed to load your business setup');
  }
};

// ── PUT /api/providers/me/services/:serviceId ─────────────────────────────
// Body: { price_cents, duration_minutes, description?, is_active? }
// Adds the offer, or changes it. "Removing" an offer turns it off
// (is_active: false): past bookings point at it, so it's never deleted.
const offerSchema = z.object({
  price_cents: z.number().int('Price must be a whole number of cents')
    .min(500, 'The price must be at least $5').max(500_000, 'The price must be at most $5,000'),
  duration_minutes: z.number().int()
    .min(15, 'A job must take at least 15 minutes').max(720, 'A job can take at most 12 hours')
    .refine((m) => m % 15 === 0, 'Duration must be in 15-minute steps'),
  description: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? null : v),
    z.string().trim().max(500, 'The description can be at most 500 characters').nullable()).optional(),
  is_active: z.boolean().optional(),
}).strict();

export const upsertOffer = async (req, res) => {
  const serviceId = Number(req.params.serviceId);
  if (!Number.isInteger(serviceId) || serviceId <= 0) return fail(res, 400, 'Unknown service');
  const parsed = offerSchema.safeParse(req.body);
  if (!parsed.success) return zodFail(res, parsed.error);
  const o = parsed.data;

  try {
    const offer = await withTransaction(async (client) => {
      const { rows: [service] } = await client.query(
        'SELECT id, category_id FROM services WHERE id = $1 AND is_active', [serviceId],
      );
      if (!service) return null;
      // Offering a service in a new trade adds the trade (provider_services
      // has a foreign key to provider_categories).
      await client.query(
        `INSERT INTO provider_categories (provider_id, category_id) VALUES ($1, $2)
         ON CONFLICT DO NOTHING`,
        [req.user.id, service.category_id],
      );
      const { rows: [saved] } = await client.query(
        `INSERT INTO provider_services
                (provider_id, service_id, category_id, price_cents, duration_minutes, description, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, coalesce($7, true))
         ON CONFLICT (provider_id, service_id) DO UPDATE
            SET price_cents      = EXCLUDED.price_cents,
                duration_minutes = EXCLUDED.duration_minutes,
                description      = CASE WHEN $8 THEN EXCLUDED.description ELSE provider_services.description END,
                is_active        = coalesce($7, provider_services.is_active)
         RETURNING service_id, price_cents, duration_minutes, description, is_active`,
        [req.user.id, serviceId, service.category_id, o.price_cents, o.duration_minutes,
         o.description ?? null, o.is_active ?? null, o.description !== undefined],
      );
      return saved;
    }, { actorId: req.user.id });

    if (!offer) return fail(res, 404, 'Unknown service');
    await clearCustomerCaches();
    return res.json({ success: true, data: offer });
  } catch (err) {
    console.error('upsertOffer error:', err);
    return fail(res, 500, 'Failed to save the service');
  }
};

// ── PUT /api/providers/me/hours ───────────────────────────────────────────
// Body: { hours: [{ day_of_week: 1-7 (Monday = 1), start_time: "09:00", end_time: "17:00" }] }
// Replaces the whole week in one transaction. A day can have more than one
// range (09:00-12:00 and 13:00-17:00) but they can't overlap. An empty list
// means "not taking bookings" (existing bookings stay).
const TIME_RE = /^([01]\d|2[0-3]):(00|15|30|45)$/;
const toMinutes = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));

const hoursSchema = z.object({
  hours: z.array(z.object({
    day_of_week: z.number().int().min(1).max(7),
    start_time: z.string().regex(TIME_RE, 'Times must be HH:MM in 15-minute steps'),
    end_time: z.string().regex(TIME_RE, 'Times must be HH:MM in 15-minute steps'),
  }).strict()).max(21, 'At most 3 ranges per day'),
}).strict().superRefine(({ hours }, ctx) => {
  hours.forEach((h, i) => {
    if (toMinutes(h.end_time) <= toMinutes(h.start_time)) {
      ctx.addIssue({ code: 'custom', path: ['hours', i], message: `${DAY_NAMES[h.day_of_week - 1]}: the end time must be after the start time` });
    } else if (toMinutes(h.end_time) - toMinutes(h.start_time) < 30) {
      ctx.addIssue({ code: 'custom', path: ['hours', i], message: `${DAY_NAMES[h.day_of_week - 1]}: a range must be at least 30 minutes` });
    }
  });
  // Overlaps are checked here for a clear message; the database's exclusion
  // constraint (provider_working_hours_no_overlap) is the backstop.
  for (let d = 1; d <= 7; d += 1) {
    const day = hours.filter((h) => h.day_of_week === d)
      .sort((a, b) => toMinutes(a.start_time) - toMinutes(b.start_time));
    for (let i = 1; i < day.length; i += 1) {
      if (toMinutes(day[i].start_time) < toMinutes(day[i - 1].end_time)) {
        ctx.addIssue({ code: 'custom', path: ['hours'], message: `${DAY_NAMES[d - 1]}: two ranges overlap` });
        break;
      }
    }
  }
});

export const replaceHours = async (req, res) => {
  const parsed = hoursSchema.safeParse(req.body);
  if (!parsed.success) return zodFail(res, parsed.error);
  const { hours } = parsed.data;

  try {
    await withTransaction(async (client) => {
      await client.query('DELETE FROM provider_working_hours WHERE provider_id = $1', [req.user.id]);
      if (hours.length) {
        await client.query(
          `INSERT INTO provider_working_hours (provider_id, day_of_week, start_time, end_time)
           SELECT $1, d, s::time, e::time
             FROM unnest($2::smallint[], $3::text[], $4::text[]) AS x(d, s, e)`,
          [req.user.id, hours.map((h) => h.day_of_week), hours.map((h) => h.start_time), hours.map((h) => h.end_time)],
        );
      }
    }, { actorId: req.user.id });
    await clearCustomerCaches();
    return res.json({ success: true, data: { hours } });
  } catch (err) {
    if (err.code === '23P01') return fail(res, 400, 'Two time ranges on the same day overlap.');
    console.error('replaceHours error:', err);
    return fail(res, 500, 'Failed to save your hours');
  }
};

// ── PUT /api/providers/me/area ────────────────────────────────────────────
// Body: { home_zip: "07105", travel_miles: 15 }
// Customers only find a provider when their ZIP is inside this area. The
// covered area itself is worked out by a database trigger (0013).
const areaSchema = z.object({
  home_zip: zipSchema,
  travel_miles: z.number().int('Travel distance must be a whole number of miles')
    .min(1, 'Travel distance must be at least 1 mile').max(100, 'Travel distance can be at most 100 miles'),
}).strict();

export const updateArea = async (req, res) => {
  const parsed = areaSchema.safeParse(req.body);
  if (!parsed.success) return zodFail(res, parsed.error);
  const { home_zip: homeZip, travel_miles: miles } = parsed.data;
  try {
    await query('UPDATE providers SET home_zip = $2, service_radius_km = $3 WHERE user_id = $1',
      [req.user.id, homeZip, Math.round(miles * KM_PER_MILE)]);
    await clearCustomerCaches();
    return res.json({ success: true, data: { home_zip: homeZip, travel_miles: miles } });
  } catch (err) {
    if (err.code === '23503') return unknownZip(res);   // not in zip_locations
    console.error('updateArea error:', err);
    return fail(res, 500, 'Failed to save your area');
  }
};

// ── POST /api/providers/me/time-off ───────────────────────────────────────
// Body: { starts_at, ends_at (ISO date-times), reason? }
// Refused while open bookings fall inside it: customers would be left with a
// booking nobody shows up for. The provider declines or cancels those first.
const timeOffSchema = z.object({
  starts_at: z.iso.datetime({ offset: true, message: 'starts_at must be a date and time' }),
  ends_at: z.iso.datetime({ offset: true, message: 'ends_at must be a date and time' }),
  reason: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().trim().max(200).optional()),
}).strict().superRefine((t, ctx) => {
  const start = Date.parse(t.starts_at);
  const end = Date.parse(t.ends_at);
  if (end <= start) ctx.addIssue({ code: 'custom', path: ['ends_at'], message: 'The end must be after the start' });
  else if (end - start > MAX_TIME_OFF_DAYS * 86_400_000) {
    ctx.addIssue({ code: 'custom', path: ['ends_at'], message: `Time off can be at most ${MAX_TIME_OFF_DAYS} days at once` });
  }
  if (end <= Date.now()) ctx.addIssue({ code: 'custom', path: ['ends_at'], message: 'Time off must end in the future' });
});

export const addTimeOff = async (req, res) => {
  const parsed = timeOffSchema.safeParse(req.body);
  if (!parsed.success) return zodFail(res, parsed.error);
  const t = parsed.data;

  try {
    const result = await withTransaction(async (client) => {
      // Lock the provider row: a booking made at this moment for the same
      // period can't slip in between the check and the insert. (Bookings
      // check time off inside their own transaction.)
      await client.query('SELECT 1 FROM providers WHERE user_id = $1 FOR UPDATE', [req.user.id]);
      const { rows: clashes } = await client.query(
        `SELECT b.id, s.name AS service, lower(b.scheduled_period) AS starts_at
           FROM bookings b
           JOIN provider_services ps ON ps.id = b.provider_service_id
           JOIN services s ON s.id = ps.service_id
          WHERE b.provider_id = $1 AND booking_holds_slot(b.status)
            AND b.scheduled_period && tstzrange($2::timestamptz, $3::timestamptz, '[)')
          ORDER BY lower(b.scheduled_period)`,
        [req.user.id, t.starts_at, t.ends_at],
      );
      if (clashes.length) return { clashes };

      const { rows: [saved] } = await client.query(
        `INSERT INTO provider_time_off (provider_id, period, reason)
         VALUES ($1, tstzrange($2::timestamptz, $3::timestamptz, '[)'), $4)
         RETURNING id, lower(period) AS starts_at, upper(period) AS ends_at, reason`,
        [req.user.id, t.starts_at, t.ends_at, t.reason ?? null],
      );
      return { saved };
    }, { actorId: req.user.id });

    if (result.clashes) {
      const n = result.clashes.length;
      return fail(res, 409,
        `You have ${n} booking${n === 1 ? '' : 's'} during this time. Decline or cancel ${n === 1 ? 'it' : 'them'} first.`,
        { code: 'BOOKINGS_IN_PERIOD', bookings: result.clashes });
    }
    await clearCustomerCaches();
    return res.status(201).json({ success: true, data: result.saved });
  } catch (err) {
    if (err.code === '23P01') return fail(res, 409, 'This overlaps time off you already have.', { code: 'TIME_OFF_OVERLAP' });
    console.error('addTimeOff error:', err);
    return fail(res, 500, 'Failed to save the time off');
  }
};

// ── DELETE /api/providers/me/time-off/:id ─────────────────────────────────
export const deleteTimeOff = async (req, res) => {
  if (!UUID_RE.test(req.params.id)) return fail(res, 404, 'Time off not found');
  try {
    const { rowCount } = await query(
      'DELETE FROM provider_time_off WHERE id = $1 AND provider_id = $2', [req.params.id, req.user.id],
    );
    if (!rowCount) return fail(res, 404, 'Time off not found');
    await clearCustomerCaches();
    return res.json({ success: true });
  } catch (err) {
    console.error('deleteTimeOff error:', err);
    return fail(res, 500, 'Failed to remove the time off');
  }
};
