-- =============================================================================
-- 0010 — Rules for the new steps (0009)
--   booking_holds_slot()  one definition of "this booking takes the time slot"
--   transitions           confirmed → on_the_way → in_progress → completed
--   timestamps            on_the_way_at, started_at
-- =============================================================================

-- ── Which bookings take their time slot ───────────────────────────────────
-- Used by the no-double-booking constraint, provider_free_slots() and the
-- availability API, so they always agree. IMMUTABLE because a constraint uses
-- it: if this list ever changes, recreate bookings_no_overlap too.
CREATE FUNCTION booking_holds_slot(s booking_status) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT s IN ('pending', 'confirmed', 'on_the_way', 'in_progress')
$$;

ALTER TABLE bookings DROP CONSTRAINT bookings_no_overlap;
ALTER TABLE bookings ADD CONSTRAINT bookings_no_overlap
  EXCLUDE USING gist (provider_id WITH =, scheduled_period WITH &&)
  WHERE (booking_holds_slot(status));

-- ── When each step happened ───────────────────────────────────────────────
ALTER TABLE bookings
  ADD COLUMN on_the_way_at timestamptz,
  ADD COLUMN started_at    timestamptz;

ALTER TABLE bookings DROP CONSTRAINT bookings_status_timestamps;
ALTER TABLE bookings ADD CONSTRAINT bookings_status_timestamps CHECK (
      (status <> 'confirmed'   OR confirmed_at IS NOT NULL)
  AND (status <> 'on_the_way'  OR (confirmed_at IS NOT NULL AND on_the_way_at IS NOT NULL))
  AND (status <> 'in_progress' OR (confirmed_at IS NOT NULL AND started_at IS NOT NULL))
  AND (status <> 'completed'   OR (confirmed_at IS NOT NULL AND completed_at IS NOT NULL))
  AND (status NOT IN ('cancelled', 'declined')
       OR (cancelled_at IS NOT NULL AND cancellation_reason IS NOT NULL))
);

-- ── Allowed changes ───────────────────────────────────────────────────────
--   pending     → confirmed, declined, cancelled
--   confirmed   → on_the_way, in_progress, completed, cancelled
--                 (skipping steps is fine: not every job needs "on the way")
--   on_the_way  → in_progress, cancelled
--   in_progress → completed   (work has started: no cancelling from the app)
CREATE OR REPLACE FUNCTION bookings_check_status() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending' THEN
      RAISE EXCEPTION 'new bookings must start as pending, got %', NEW.status
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.status = OLD.status THEN
    RETURN NEW;
  END IF;

  IF NOT (
       (OLD.status = 'pending'     AND NEW.status IN ('confirmed', 'declined', 'cancelled'))
    OR (OLD.status = 'confirmed'   AND NEW.status IN ('on_the_way', 'in_progress', 'completed', 'cancelled'))
    OR (OLD.status = 'on_the_way'  AND NEW.status IN ('in_progress', 'cancelled'))
    OR (OLD.status = 'in_progress' AND NEW.status = 'completed')
  ) THEN
    RAISE EXCEPTION 'booking cannot go from % to %', OLD.status, NEW.status
      USING ERRCODE = 'check_violation';
  END IF;

  CASE NEW.status
    WHEN 'confirmed'   THEN NEW.confirmed_at  := coalesce(NEW.confirmed_at, now());
    WHEN 'on_the_way'  THEN NEW.on_the_way_at := coalesce(NEW.on_the_way_at, now());
    WHEN 'in_progress' THEN NEW.started_at    := coalesce(NEW.started_at, now());
    WHEN 'completed'   THEN NEW.completed_at  := coalesce(NEW.completed_at, now());
    WHEN 'cancelled', 'declined' THEN NEW.cancelled_at := coalesce(NEW.cancelled_at, now());
    ELSE NULL;
  END CASE;

  RETURN NEW;
END;
$$;

-- ── Free slots: same function as 0006, using booking_holds_slot() ─────────
CREATE OR REPLACE FUNCTION provider_free_slots(
  p_provider_id      uuid,
  p_date             date,
  p_duration_minutes integer,
  p_step_minutes     integer DEFAULT 30,
  p_lead_minutes     integer DEFAULT 30
) RETURNS TABLE (start_time text, end_time text, starts_at timestamptz, ends_at timestamptz)
LANGUAGE sql STABLE AS $$
  WITH p AS (
    SELECT time_zone FROM providers WHERE user_id = p_provider_id AND is_active
  ),
  candidates AS (
    SELECT local_start,
           local_start + make_interval(mins => p_duration_minutes)                          AS local_end,
           (local_start AT TIME ZONE p.time_zone)                                            AS starts_at,
           ((local_start + make_interval(mins => p_duration_minutes)) AT TIME ZONE p.time_zone) AS ends_at
      FROM p
      JOIN provider_working_hours w
        ON w.provider_id = p_provider_id
       AND w.day_of_week = extract(isodow FROM p_date)
     CROSS JOIN LATERAL generate_series(
           p_date + w.start_time,
           p_date + w.end_time - make_interval(mins => p_duration_minutes),
           make_interval(mins => p_step_minutes)
     ) AS local_start
  )
  SELECT to_char(c.local_start, 'HH24:MI'),
         to_char(c.local_end,   'HH24:MI'),
         c.starts_at,
         c.ends_at
    FROM candidates c
   WHERE c.starts_at >= now() + make_interval(mins => p_lead_minutes)
     AND NOT EXISTS (SELECT 1 FROM provider_time_off t
                      WHERE t.provider_id = p_provider_id
                        AND t.period && tstzrange(c.starts_at, c.ends_at, '[)'))
     AND NOT EXISTS (SELECT 1 FROM bookings b
                      WHERE b.provider_id = p_provider_id
                        AND booking_holds_slot(b.status)
                        AND b.scheduled_period && tstzrange(c.starts_at, c.ends_at, '[)'))
   ORDER BY c.starts_at
$$;
