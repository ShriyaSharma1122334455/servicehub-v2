/* eslint-disable no-await-in-loop -- work is done one message at a time, in order, on purpose */
// ── Message handlers ──────────────────────────────────────────────────────
// One function per topic. Each must be safe to run twice for the same
// message (queues deliver at least once).
import { query } from '../config/database.js';
import { assessmentRequested } from './assessmentHandler.js';
import { publishToUsers } from '../live/publish.js';
import { formatTime } from './reminders.js';

// "Thu, Dec 17, 9:00 AM" in the provider's time zone (where the job happens).
export function formatWhen(date, timeZone) {
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone,
  }).format(new Date(date));
}

// Who hears about a booking change, and what they're told. Never the person
// who made the change: they already know.
export function notificationsFor(event, b) {
  const when = formatWhen(b.starts_at, b.time_zone);
  const toCustomer = (kind, title, body) => ({ user_id: b.customer_id, kind, title, body });
  const toProvider = (kind, title, body) => ({ user_id: b.provider_id, kind, title, body });

  switch (event.to_status) {
    case 'pending':
      return [toProvider('booking_requested', 'New booking request',
        `${b.customer_name} requested ${b.service_name} on ${when}.`)];
    case 'confirmed':
      return [toCustomer('booking_confirmed', `${b.business_name} accepted your booking`,
        `${b.service_name} on ${when} is confirmed.`)];
    case 'on_the_way':
      return [toCustomer('booking_on_the_way', `${b.business_name} is on the way`,
        b.arrives_at
          ? `Your ${b.service_name} pro should arrive around ${formatTime(b.arrives_at, b.time_zone)}.`
          : `Your ${b.service_name} pro is heading to you now.`)];
    case 'in_progress':
      return [toCustomer('booking_started', 'Work has started',
        `${b.business_name} started your ${b.service_name}.`)];
    case 'declined':
      return [toCustomer('booking_declined', `${b.business_name} can't take your booking`,
        `${b.service_name} on ${when} was declined. Try another time or provider.`)];
    case 'completed':
      return [toCustomer('booking_completed', `How did ${b.business_name} do?`,
        `Your ${b.service_name} is marked complete. Leave a review to help others choose.`)];
    case 'cancelled': {
      const out = [];
      if (event.actor_user_id !== b.customer_id) {
        out.push(toCustomer('booking_cancelled', 'Booking cancelled',
          `${b.business_name} cancelled ${b.service_name} on ${when}.`));
      }
      if (event.actor_user_id !== b.provider_id) {
        out.push(toProvider('booking_cancelled', 'Booking cancelled',
          `${b.customer_name} cancelled ${b.service_name} on ${when}.`));
      }
      return out;
    }
    default:
      return [];
  }
}

async function bookingStatusChanged(payload) {
  const { rows } = await query(
    `SELECT b.id, b.customer_id, b.provider_id, lower(b.scheduled_period) AS starts_at, b.arrives_at,
            s.name AS service_name, p.business_name, p.time_zone, u.full_name AS customer_name
       FROM bookings b
       JOIN provider_services ps ON ps.id = b.provider_service_id
       JOIN services s          ON s.id = ps.service_id
       JOIN providers p         ON p.user_id = b.provider_id
       JOIN users u             ON u.id = b.customer_id
      WHERE b.id = $1`,
    [payload.booking_id],
  );
  if (!rows[0]) return { skipped: 'booking no longer exists' };

  let created = 0;
  for (const n of notificationsFor(payload, rows[0])) {
    // ON CONFLICT: if this event was already handled (a duplicate delivery),
    // the insert does nothing instead of notifying twice.
    const res = await query(
      `INSERT INTO notifications (user_id, booking_id, kind, title, body, source_event_id)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (source_event_id, user_id) DO NOTHING`,
      [n.user_id, payload.booking_id, n.kind, n.title, n.body, payload.event_id],
    );
    created += res.rowCount;
  }

  // Live: both sides' open pages refresh this booking; people who just got a
  // notification refresh their bell. (A duplicate delivery repeats this,
  // which is harmless: pages just reload the same data.)
  const b = rows[0];
  await publishToUsers([b.customer_id, b.provider_id],
    { type: 'booking', booking_id: payload.booking_id, status: payload.to_status });
  await publishToUsers(notificationsFor(payload, b).map((n) => n.user_id), { type: 'notification' });
  return { created };
}

export const handlers = {
  'booking.status_changed': bookingStatusChanged,
  'assessment.requested': assessmentRequested,
};

// Runs the handler for one message ({ id, topic, payload }). An unknown topic
// is an error on purpose: on SQS the message then ends up in the dead-letter
// queue, where it can be inspected, instead of silently disappearing.
export function dispatch(message) {
  const handler = handlers[message.topic];
  if (!handler) return Promise.reject(new Error(`No handler for topic "${message.topic}"`));
  return handler(message.payload);
}
