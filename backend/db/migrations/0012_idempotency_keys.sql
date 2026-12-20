-- =============================================================================
-- 0012 — idempotency keys
-- =============================================================================
-- A client sends `Idempotency-Key: <random id>` with a request that creates
-- something (a booking, a complaint). If the network drops after the server
-- saved it, the client sends the same request with the same key again and
-- gets the first answer back instead of a second booking.
--
-- One row per (user, key), saved in the same transaction as the thing it
-- created: either both are saved or neither. Rows older than 24 hours are
-- deleted the next time that user sends a key (src/services/idempotency.js).
-- =============================================================================

CREATE TABLE idempotency_keys (
  user_id         uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  key             text        NOT NULL CHECK (key ~ '^[A-Za-z0-9_-]{8,100}$'),
  -- What the key was used for, e.g. 'POST /api/bookings'.
  endpoint        text        NOT NULL,
  -- sha256 of the request body: the same key with a different body is a
  -- client bug, answered with 422 instead of an unrelated old response.
  request_hash    text        NOT NULL,
  response_status smallint,
  response_body   jsonb,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);

COMMENT ON TABLE idempotency_keys IS
  'Saved answers to requests sent with an Idempotency-Key header, for safe retries (24 h).';
