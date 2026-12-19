-- =============================================================================
-- 0011 — Job details, price estimates and saved addresses
--   services.job_questions   the few questions each service asks ("how many
--                            bedrooms?"), with how each answer changes the price
--   bookings.job_details     the customer's answers, copied onto the booking
--   bookings.estimate_cents  the price worked out from them (by the server)
--   addresses dedupe         saving the same address twice reuses the first row
-- =============================================================================

-- ── Questions per service ─────────────────────────────────────────────────
-- A list of questions. Two kinds (checked in src/services/jobEstimate.js):
--   count   {key, label, type:"count", min, max, default, included, per_extra_pct}
--           every unit above `included` adds per_extra_pct % of the base price
--   choice  {key, label, type:"choice", default, options:[{value, label, pct}]}
--           the chosen option adds (or with a negative pct, takes off) pct %
-- jsonb, not a table per question type: the shape is small, read together, and
-- changes with the catalog. The database only checks that it is a list; the
-- app validates each question, and a test checks every service's questions.
ALTER TABLE services
  ADD COLUMN job_questions jsonb NOT NULL DEFAULT '[]'
    CONSTRAINT services_job_questions_is_list CHECK (jsonb_typeof(job_questions) = 'array');

-- ── Answers and estimate on the booking ───────────────────────────────────
-- Copied in at booking time, with each question's label and the answer's label,
-- so later catalog edits never change what this booking says.
-- estimate_cents is NULL for bookings made before this migration.
ALTER TABLE bookings
  ADD COLUMN job_details jsonb NOT NULL DEFAULT '[]'
    CONSTRAINT bookings_job_details_is_list
      CHECK (jsonb_typeof(job_details) = 'array' AND pg_column_size(job_details) <= 4096),
  ADD COLUMN estimate_cents integer
    CONSTRAINT bookings_estimate_range CHECK (estimate_cents > 0 AND estimate_cents <= 10000000);

-- ── Saved addresses: no duplicates ────────────────────────────────────────
-- "88 Halsey St" and " 88 halsey st " are the same place. The booking form
-- saves with INSERT ... ON CONFLICT on exactly these expressions, so booking
-- twice at one address keeps one saved row.
CREATE UNIQUE INDEX addresses_user_dedupe ON addresses (
  user_id,
  lower(btrim(line1)),
  lower(coalesce(btrim(line2), '')),
  lower(btrim(city)),
  state,
  postal_code
);

-- ── The questions ─────────────────────────────────────────────────────────
-- Plumbing
UPDATE services SET job_questions = '[
  {"key":"location","label":"Where is the leak?","type":"choice","default":"fixture","options":[
    {"value":"fixture","label":"Faucet or fixture","pct":0},
    {"value":"under_sink","label":"Under a sink","pct":0},
    {"value":"wall_ceiling","label":"Inside a wall or ceiling","pct":40}]},
  {"key":"severity","label":"How bad is it?","type":"choice","default":"drip","options":[
    {"value":"drip","label":"Slow drip","pct":0},
    {"value":"steady","label":"Steady leak","pct":15},
    {"value":"spraying","label":"Water spraying","pct":30}]}
]' WHERE id = 101;

UPDATE services SET job_questions = '[
  {"key":"drains","label":"Drains to clear","type":"count","min":1,"max":6,"default":1,"included":1,"per_extra_pct":40},
  {"key":"blockage","label":"How blocked?","type":"choice","default":"slow","options":[
    {"value":"slow","label":"Draining slowly","pct":0},
    {"value":"full","label":"Fully blocked","pct":20}]}
]' WHERE id = 102;

UPDATE services SET job_questions = '[
  {"key":"length","label":"Length of pipe","type":"choice","default":"short","options":[
    {"value":"short","label":"Under 10 ft","pct":0},
    {"value":"medium","label":"10 to 30 ft","pct":30},
    {"value":"long","label":"Over 30 ft","pct":60}]},
  {"key":"open_walls","label":"Do walls need opening?","type":"choice","default":"no","options":[
    {"value":"no","label":"No, pipes are exposed","pct":0},
    {"value":"yes","label":"Yes","pct":25}]}
]' WHERE id = 103;

UPDATE services SET job_questions = '[
  {"key":"job","label":"What do you need?","type":"choice","default":"repair","options":[
    {"value":"flush","label":"Flush or tune-up","pct":-25},
    {"value":"repair","label":"Repair","pct":0},
    {"value":"replace","label":"Full replacement","pct":150}]},
  {"key":"heater_type","label":"Heater type","type":"choice","default":"tank","options":[
    {"value":"tank","label":"Tank","pct":0},
    {"value":"tankless","label":"Tankless","pct":30}]}
]' WHERE id = 104;

-- Electrical
UPDATE services SET job_questions = '[
  {"key":"outlets","label":"Number of outlets","type":"count","min":1,"max":10,"default":1,"included":1,"per_extra_pct":50},
  {"key":"gfci","label":"GFCI (bathroom or kitchen)?","type":"choice","default":"no","options":[
    {"value":"no","label":"No","pct":0},
    {"value":"yes","label":"Yes","pct":20}]}
]' WHERE id = 201;

UPDATE services SET job_questions = '[
  {"key":"amps","label":"New panel size","type":"choice","default":"100","options":[
    {"value":"100","label":"100 amp","pct":0},
    {"value":"200","label":"200 amp","pct":25},
    {"value":"400","label":"400 amp","pct":70}]}
]' WHERE id = 202;

UPDATE services SET job_questions = '[
  {"key":"rooms","label":"Rooms affected","type":"count","min":1,"max":6,"default":1,"included":1,"per_extra_pct":25},
  {"key":"urgent","label":"Sparks or a burning smell?","type":"choice","default":"no","options":[
    {"value":"no","label":"No","pct":0},
    {"value":"yes","label":"Yes","pct":20}]}
]' WHERE id = 203;

UPDATE services SET job_questions = '[
  {"key":"fixtures","label":"Number of fixtures","type":"count","min":1,"max":10,"default":1,"included":1,"per_extra_pct":60},
  {"key":"fixture_type","label":"Fixture type","type":"choice","default":"light","options":[
    {"value":"light","label":"Standard light","pct":0},
    {"value":"fan","label":"Ceiling fan","pct":30},
    {"value":"chandelier","label":"Chandelier","pct":50}]}
]' WHERE id = 204;

-- Cleaning
UPDATE services SET job_questions = '[
  {"key":"bedrooms","label":"Bedrooms","type":"count","min":1,"max":8,"default":2,"included":2,"per_extra_pct":20},
  {"key":"bathrooms","label":"Bathrooms","type":"count","min":1,"max":6,"default":1,"included":1,"per_extra_pct":15},
  {"key":"pets","label":"Pets at home?","type":"choice","default":"no","options":[
    {"value":"no","label":"No","pct":0},
    {"value":"yes","label":"Yes","pct":10}]}
]' WHERE id = 301;

UPDATE services SET job_questions = '[
  {"key":"bedrooms","label":"Bedrooms","type":"count","min":1,"max":8,"default":2,"included":2,"per_extra_pct":25},
  {"key":"bathrooms","label":"Bathrooms","type":"count","min":1,"max":6,"default":1,"included":1,"per_extra_pct":20},
  {"key":"appliances","label":"Inside oven and fridge?","type":"choice","default":"no","options":[
    {"value":"no","label":"No","pct":0},
    {"value":"yes","label":"Yes","pct":15}]}
]' WHERE id = 302;

UPDATE services SET job_questions = '[
  {"key":"bedrooms","label":"Bedrooms","type":"count","min":1,"max":8,"default":2,"included":2,"per_extra_pct":30},
  {"key":"bathrooms","label":"Bathrooms","type":"count","min":1,"max":6,"default":1,"included":1,"per_extra_pct":20}
]' WHERE id = 303;

-- Pest control
UPDATE services SET job_questions = '[
  {"key":"pest","label":"What pest?","type":"choice","default":"ants","options":[
    {"value":"ants","label":"Ants","pct":0},
    {"value":"roaches","label":"Roaches","pct":20},
    {"value":"bed_bugs","label":"Bed bugs","pct":80}]},
  {"key":"rooms","label":"Rooms affected","type":"count","min":1,"max":10,"default":1,"included":1,"per_extra_pct":15}
]' WHERE id = 401;

UPDATE services SET job_questions = '[
  {"key":"signs","label":"What have you noticed?","type":"choice","default":"droppings","options":[
    {"value":"droppings","label":"Droppings or noises","pct":0},
    {"value":"seen","label":"Seen a live rodent","pct":20},
    {"value":"nest","label":"Found a nest","pct":40}]}
]' WHERE id = 402;

UPDATE services SET job_questions = '[
  {"key":"home_size","label":"Home size","type":"choice","default":"small","options":[
    {"value":"small","label":"Under 1,500 sq ft","pct":0},
    {"value":"medium","label":"1,500 to 3,000 sq ft","pct":20},
    {"value":"large","label":"Over 3,000 sq ft","pct":45}]}
]' WHERE id = 403;
