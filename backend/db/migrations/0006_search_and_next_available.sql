-- =============================================================================
-- 0006 — Search and "next available"
--   pg_trgm, full-text search columns + indexes on services and providers,
--   provider_free_slots(), next_available_slot()
-- =============================================================================

-- Trigram matching: compares strings by their 3-letter chunks, so a typo like
-- "plumbr" still matches "Plumbing".
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- =============================================================================
-- Full-text search columns
-- =============================================================================
-- A tsvector is the text broken into normalised words ("cleaning" → "clean"),
-- each tagged with a weight: A = name (counts most), C = description.
-- GENERATED … STORED: Postgres keeps it up to date on every insert/update, so
-- the application can never forget to.

ALTER TABLE services
  ADD COLUMN search_vector tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('english', name), 'A') ||
    setweight(to_tsvector('english', coalesce(description, '')), 'C')
  ) STORED;

ALTER TABLE providers
  ADD COLUMN search_vector tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('english', business_name), 'A') ||
    setweight(to_tsvector('english', coalesce(description, '')), 'C')
  ) STORED;

-- GIN = "inverted index": for each word (or trigram), the list of rows that
-- contain it. Finding rows with "drain" is a lookup, not a scan of every row.
CREATE INDEX services_search_idx        ON services  USING gin (search_vector);
CREATE INDEX providers_search_idx       ON providers USING gin (search_vector);
CREATE INDEX services_name_trgm_idx     ON services  USING gin (name gin_trgm_ops);
CREATE INDEX providers_name_trgm_idx    ON providers USING gin (business_name gin_trgm_ops);

-- =============================================================================
-- provider_free_slots — free slots for one provider on one local date
-- =============================================================================
-- The single definition of "free", used by the availability API, "next
-- available" and the "available today" search filter, so they always agree:
--
--   working hours (in the provider's own time zone)
--   − time off
--   − existing pending/confirmed bookings
--   − anything starting less than p_lead_minutes from now
--
-- Slots start every p_step_minutes and are as long as the job takes.
-- (Was a query inside backend/src/services/availability.js.)
CREATE FUNCTION provider_free_slots(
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
                        AND b.status IN ('pending', 'confirmed')
                        AND b.scheduled_period && tstzrange(c.starts_at, c.ends_at, '[)'))
   ORDER BY c.starts_at
$$;

-- =============================================================================
-- next_available_slot — start of the provider's first free slot
-- =============================================================================
-- Looks at today (provider's local date) and then each following day, and
-- stops at the first day that has a free slot, so a provider who is free
-- today costs one day's work, not p_days'. NULL if nothing within p_days.
-- p_days = 1 answers "free today?" for the search filter.
CREATE FUNCTION next_available_slot(
  p_provider_id      uuid,
  p_duration_minutes integer,
  p_days             integer DEFAULT 14
) RETURNS timestamptz
LANGUAGE plpgsql STABLE AS $$
DECLARE
  tz     text;
  today  date;
  found  timestamptz;
BEGIN
  SELECT time_zone INTO tz FROM providers WHERE user_id = p_provider_id AND is_active;
  IF tz IS NULL THEN
    RETURN NULL;
  END IF;
  -- No working hours at all → never free. Answer now instead of checking
  -- p_days empty days.
  IF NOT EXISTS (SELECT 1 FROM provider_working_hours WHERE provider_id = p_provider_id) THEN
    RETURN NULL;
  END IF;

  today := (now() AT TIME ZONE tz)::date;
  FOR i IN 0 .. p_days - 1 LOOP
    SELECT min(f.starts_at) INTO found
      FROM provider_free_slots(p_provider_id, today + i, p_duration_minutes) f;
    IF found IS NOT NULL THEN
      RETURN found;
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$;
