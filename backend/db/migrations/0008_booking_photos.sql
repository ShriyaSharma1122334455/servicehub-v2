-- 0008 — A photo on a booking, assessed in the background.
--
-- The customer attaches one photo to a booking. The API stores it, creates a
-- pending damage_assessments row, links it to the booking and queues an
-- 'assessment.requested' message, all in one transaction. The worker sends
-- the photo to the VDA service and fills in the result, so the provider sees
-- it before accepting.

-- ── Photo bytes ────────────────────────────────────────────────────────────
-- Kept in Postgres for now: one photo per booking, at most 5 MB, so it's
-- included in the nightly pg_dump and needs no extra service. image_key on
-- damage_assessments says where a photo lives ('db:<assessment id>'), so
-- moving photos to S3 later only changes the storage module.
CREATE TABLE assessment_images (
  assessment_id uuid PRIMARY KEY REFERENCES damage_assessments (id) ON DELETE CASCADE,
  content_type  text  NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png')),
  bytes         bytea NOT NULL CHECK (octet_length(bytes) BETWEEN 1 AND 5242880),
  created_at    timestamptz NOT NULL DEFAULT now()
);
-- Photos are already compressed: don't waste CPU compressing them again.
ALTER TABLE assessment_images ALTER COLUMN bytes SET STORAGE EXTERNAL;

-- ── What the AI said, in columns the app can show ──────────────────────────
-- summary already exists; raw_result keeps the full answer.
ALTER TABLE damage_assessments
  ADD COLUMN recommendation text CHECK (char_length(recommendation) <= 2000),
  ADD COLUMN estimated_cost text CHECK (char_length(estimated_cost) <= 100),
  -- When a worker started on it. Another worker that receives the same
  -- message (queues deliver at least once) leaves it alone while this is
  -- recent, instead of paying for a second AI call.
  ADD COLUMN processing_started_at timestamptz;

-- At most one assessment per booking.
CREATE UNIQUE INDEX bookings_damage_assessment_key
  ON bookings (damage_assessment_id) WHERE damage_assessment_id IS NOT NULL;
