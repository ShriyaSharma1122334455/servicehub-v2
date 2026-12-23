-- =============================================================================
-- 0015 — Visit reminders, and when the provider expects to arrive
--   notifications   one reminder of each kind per booking and person
--   bookings        arrives_at; reminder_sent_at goes (one column can't hold
--                   two reminders, and nothing ever used it)
-- The worker looks for due reminders every minute: src/queue/reminders.js.
-- =============================================================================

-- The guarantee behind "remind once": however many workers run, and however
-- often they check, a second identical reminder can't be stored.
CREATE UNIQUE INDEX notifications_one_reminder_idx
  ON notifications (booking_id, user_id, kind)
  WHERE kind IN ('booking_reminder_day', 'booking_reminder_hour');

-- Also drops bookings_reminder_due_idx, which depended on it.
ALTER TABLE bookings DROP COLUMN reminder_sent_at;

-- "Accepted visits starting in this window", for the check every minute.
CREATE INDEX bookings_confirmed_start_idx ON bookings (lower(scheduled_period))
  WHERE status = 'confirmed';

-- Set when the provider sets out and says how long they'll be. Optional.
ALTER TABLE bookings
  ADD COLUMN arrives_at timestamptz,
  ADD CONSTRAINT bookings_arrives_after_setting_out
    CHECK (arrives_at IS NULL OR (on_the_way_at IS NOT NULL AND arrives_at > on_the_way_at));
