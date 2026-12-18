-- =============================================================================
-- 0007 — Booking events into the outbox, and in-app notifications
--   trigger booking_events → outbox ('booking.status_changed')
--   notifications
-- Flow: a booking changes → booking_events row (0003 trigger) → outbox row
-- (this trigger, same transaction) → worker relays it to the queue (SQS) →
-- a consumer turns it into notifications. See docs/learning-log.md (2026-12-18).
-- =============================================================================


-- ── Every booking event also goes into the outbox ─────────────────────────
-- Same transaction as the status change: if the change rolls back, so does
-- the message; if it commits, the message is guaranteed to exist. That's the
-- outbox pattern: no "saved but never announced", no "announced but never
-- saved". Doing it in a trigger means no code path can forget it.
CREATE FUNCTION booking_events_to_outbox() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO outbox (topic, payload)
  VALUES ('booking.status_changed', jsonb_build_object(
    'event_id',      NEW.id,
    'booking_id',    NEW.booking_id,
    'from_status',   NEW.from_status,
    'to_status',     NEW.to_status,
    'actor_user_id', NEW.actor_user_id,
    'occurred_at',   NEW.created_at
  ));
  RETURN NULL;
END;
$$;

CREATE TRIGGER booking_events_to_outbox
  AFTER INSERT ON booking_events
  FOR EACH ROW EXECUTE FUNCTION booking_events_to_outbox();

-- Before this migration, rows were queued for emails ('email.booking_requested'
-- from the booking controller, 'email.*' in the seed data) but nothing ever
-- sent them: there was no worker and there is no email sender yet. The new
-- worker would only push them to the dead-letter queue, so close them here.
-- Bookings are announced by 'booking.status_changed' from now on.
UPDATE outbox
   SET status = 'failed',
       last_error = 'Closed by migration 0007: no email sender exists; never sent.'
 WHERE topic LIKE 'email.%' AND status = 'pending';


-- ── notifications — what the bell icon shows ──────────────────────────────
CREATE TABLE notifications (
  id               uuid PRIMARY KEY DEFAULT uuidv7(),
  user_id          uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  booking_id       uuid REFERENCES bookings (id) ON DELETE CASCADE,
  kind             text NOT NULL CHECK (kind ~ '^[a-z]+(_[a-z]+)*$'),   -- e.g. booking_confirmed
  title            text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  body             text CHECK (char_length(body) <= 1000),
  -- The booking event this came from. Queues deliver "at least once", so the
  -- same message can arrive twice; this key makes the second insert a no-op.
  source_event_id  bigint REFERENCES booking_events (id) ON DELETE CASCADE,
  read_at          timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT notifications_once_per_event UNIQUE (source_event_id, user_id)
);

-- The bell: newest first for one user, and a fast unread count.
CREATE INDEX notifications_user_recent_idx ON notifications (user_id, created_at DESC);
CREATE INDEX notifications_user_unread_idx ON notifications (user_id) WHERE read_at IS NULL;
