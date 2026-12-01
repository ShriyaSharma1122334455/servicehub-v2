import { query } from '../config/database.js';

// ── Availability ──────────────────────────────────────────────────────────
// Free slots are never stored; they're calculated on request:
//
//   working hours (in the provider's own time zone)
//   − time off
//   − existing pending/confirmed bookings
//   − anything starting less than MIN_LEAD_MINUTES from now
//
// Slots start every SLOT_STEP_MINUTES and are as long as the job takes.

export const SLOT_STEP_MINUTES = 30;
export const MIN_LEAD_MINUTES = 30;
export const DEFAULT_DURATION_MINUTES = 60;

// Shared filters: no time off and no active booking overlapping a slot.
// $1 = provider id; the slot is tstzrange(starts_at, ends_at).
const SLOT_IS_FREE = `
      NOT EXISTS (SELECT 1 FROM provider_time_off t
                   WHERE t.provider_id = $1
                     AND t.period && tstzrange(c.starts_at, c.ends_at, '[)'))
  AND NOT EXISTS (SELECT 1 FROM bookings b
                   WHERE b.provider_id = $1
                     AND b.status IN ('pending', 'confirmed')
                     AND b.scheduled_period && tstzrange(c.starts_at, c.ends_at, '[)'))`;

/**
 * Free slots for one provider on one calendar day (the provider's local date).
 * Returns [] for unknown or inactive providers and days without working hours.
 */
export async function getFreeSlots(providerId, date, durationMinutes = DEFAULT_DURATION_MINUTES) {
  const { rows } = await query(
    `WITH p AS (
       SELECT time_zone FROM providers WHERE user_id = $1 AND is_active
     ),
     candidates AS (
       SELECT local_start,
              (local_start AT TIME ZONE p.time_zone)                                   AS starts_at,
              ((local_start + make_interval(mins => $3)) AT TIME ZONE p.time_zone)     AS ends_at,
              local_start + make_interval(mins => $3)                                  AS local_end
         FROM p
         JOIN provider_working_hours w
           ON w.provider_id = $1
          AND w.day_of_week = extract(isodow FROM $2::date)
        CROSS JOIN LATERAL generate_series(
              $2::date + w.start_time,
              $2::date + w.end_time - make_interval(mins => $3),
              make_interval(mins => $4)
        ) AS local_start
     )
     SELECT to_char(c.local_start, 'HH24:MI') AS start_time,
            to_char(c.local_end,   'HH24:MI') AS end_time,
            c.starts_at,
            c.ends_at
       FROM candidates c
      WHERE c.starts_at >= now() + make_interval(mins => $5)
        AND ${SLOT_IS_FREE}
      ORDER BY c.starts_at`,
    [providerId, date, durationMinutes, SLOT_STEP_MINUTES, MIN_LEAD_MINUTES],
  );
  return rows;
}

/**
 * Can this exact slot be booked? Checks working hours (whole job inside one
 * working window on one local day), time off, and the lead time. Overlapping
 * bookings are also rejected by the database's exclusion constraint, which is
 * what makes two simultaneous requests safe; this check gives a clear message.
 *
 * Returns { ok: true } or { ok: false, reason }.
 */
export async function checkSlotBookable(db, { providerId, startsAt, durationMinutes, timeZone }) {
  const { rows } = await db.query(
    `WITH c AS (
       SELECT $2::timestamptz                                   AS starts_at,
              $2::timestamptz + make_interval(mins => $3)       AS ends_at
     )
     SELECT
       c.starts_at >= now() + make_interval(mins => $5)         AS far_enough_ahead,
       EXISTS (
         SELECT 1 FROM provider_working_hours w
          WHERE w.provider_id = $1
            AND w.day_of_week = extract(isodow FROM (c.starts_at AT TIME ZONE $4))
            AND (c.starts_at AT TIME ZONE $4)::date = (c.ends_at AT TIME ZONE $4 - interval '1 microsecond')::date
            AND (c.starts_at AT TIME ZONE $4)::time >= w.start_time
            AND (c.ends_at   AT TIME ZONE $4)::time <= w.end_time
       )                                                        AS within_hours,
       ${SLOT_IS_FREE}                                          AS is_free
     FROM c`,
    [providerId, startsAt, durationMinutes, timeZone, MIN_LEAD_MINUTES],
  );
  const r = rows[0];
  if (!r.far_enough_ahead) return { ok: false, reason: `Bookings must start at least ${MIN_LEAD_MINUTES} minutes from now.` };
  if (!r.within_hours)     return { ok: false, reason: "That time is outside the provider's working hours." };
  if (!r.is_free)          return { ok: false, reason: 'This time slot is no longer available. Please choose another time.' };
  return { ok: true };
}
