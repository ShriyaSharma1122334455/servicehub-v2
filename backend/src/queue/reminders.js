/* eslint-disable no-await-in-loop -- one reminder at a time, on purpose */
// ── Visit reminders ───────────────────────────────────────────────────────
// The worker calls remindDue() every minute. It tells the customer and the
// provider about an accepted visit the day before and the hour before.
//
// There's no timer per booking. Each check asks the database "what is due and
// not yet sent?", so nothing is lost when the worker restarts, and a cancelled
// visit simply stops matching.
import { query } from '../config/database.js';
import { publishToUsers } from '../live/publish.js';

// leadMinutes: how long before the visit it's due.
// lateMinutes: after the worker was down, still send it until this close to
//              the visit. A day-before reminder is pointless in the last hours.
const REMINDERS = [
  { kind: 'booking_reminder_day',  leadMinutes: 24 * 60, lateMinutes: 2 * 60 },
  { kind: 'booking_reminder_hour', leadMinutes: 60,      lateMinutes: 0 },
];
const BATCH = 200;

const localDay = (date, timeZone) =>
  new Intl.DateTimeFormat('en-CA', { timeZone, dateStyle: 'short' }).format(date);

export const formatTime = (date, timeZone) =>
  new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone }).format(new Date(date));

// "Tomorrow at 2:00 PM: Leak repair", in the time zone where the job happens.
export function reminderFor(b, now) {
  const today = localDay(now, b.time_zone) === localDay(new Date(b.starts_at), b.time_zone);
  const title = `${today ? 'Today' : 'Tomorrow'} at ${formatTime(b.starts_at, b.time_zone)}: ${b.service_name}`;
  return {
    title,
    customer: `${b.business_name} is coming to ${b.address_line1}.`,
    provider: `For ${b.customer_name} at ${b.address_line1}, ${b.address_city}.`,
  };
}

// Sends every reminder that is due at `now`. Returns how many visits it was for.
export async function remindDue({ now = new Date() } = {}) {
  let sent = 0;
  for (const { kind, leadMinutes, lateMinutes } of REMINDERS) {
    const { rows } = await query(
      `SELECT b.id, b.customer_id, b.provider_id, lower(b.scheduled_period) AS starts_at,
              b.address_line1, b.address_city, s.name AS service_name,
              p.business_name, p.time_zone, u.full_name AS customer_name
         FROM bookings b
         JOIN provider_services ps ON ps.id = b.provider_service_id
         JOIN services s           ON s.id = ps.service_id
         JOIN providers p          ON p.user_id = b.provider_id
         JOIN users u              ON u.id = b.customer_id
        WHERE b.status = 'confirmed'
          AND lower(b.scheduled_period) >  $1::timestamptz + make_interval(mins => $3)
          AND lower(b.scheduled_period) <= $1::timestamptz + make_interval(mins => $2)
          -- accepted later than this? They've only just heard about it.
          AND b.confirmed_at <= lower(b.scheduled_period) - make_interval(mins => $2)
          AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.booking_id = b.id AND n.kind = $4)
        ORDER BY lower(b.scheduled_period)
        LIMIT ${BATCH}`,
      [now, leadMinutes, lateMinutes, kind],
    );

    for (const b of rows) {
      const text = reminderFor(b, now);
      // Both people in one statement: both get it or neither does. The status
      // is checked again in case the visit was cancelled a moment ago.
      const { rowCount } = await query(
        `INSERT INTO notifications (user_id, booking_id, kind, title, body)
         SELECT r.user_id, b.id, $2, $3, r.body
           FROM bookings b
          CROSS JOIN LATERAL (VALUES (b.customer_id, $4), (b.provider_id, $5)) AS r (user_id, body)
          WHERE b.id = $1 AND b.status = 'confirmed'
         ON CONFLICT (booking_id, user_id, kind)
           WHERE kind IN ('booking_reminder_day', 'booking_reminder_hour') DO NOTHING`,
        [b.id, kind, text.title, text.customer, text.provider],
      );
      if (rowCount > 0) {
        sent += 1;
        await publishToUsers([b.customer_id, b.provider_id], { type: 'notification' });
      }
    }
  }
  return sent;
}
