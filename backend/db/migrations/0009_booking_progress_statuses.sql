-- =============================================================================
-- 0009 — Two more booking steps: on the way, in progress
--   confirmed → on_the_way → in_progress → completed
-- New enum values can't be used in the same transaction that adds them, and
-- each migration file is one transaction, so the rules that use them are in
-- 0010.
-- =============================================================================

ALTER TYPE booking_status ADD VALUE 'on_the_way'  AFTER 'confirmed';
ALTER TYPE booking_status ADD VALUE 'in_progress' AFTER 'on_the_way';
