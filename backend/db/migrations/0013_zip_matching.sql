-- =============================================================================
-- 0013 — ZIP matching: who travels to this ZIP code?
--
-- zip_locations       a map: every US ZIP code and its centre point (rows in 0014)
-- providers.home_zip  where the provider starts from; with service_radius_km
--                     (0001) that gives the area they cover
-- providers.coverage  the square around that area, kept by a trigger, so an
--                     index can answer "whose area contains this point?"
-- providers.is_demo   a sample profile, not a real business
--
-- Nothing is stored per ZIP and provider. Distances are straight lines between
-- the centres of two ZIP codes.
-- =============================================================================

CREATE TABLE zip_locations (
  zip        text PRIMARY KEY CHECK (zip ~ '^[0-9]{5}$'),
  latitude   double precision NOT NULL CHECK (latitude  BETWEEN -90  AND 90),
  longitude  double precision NOT NULL CHECK (longitude BETWEEN -180 AND 180)
);

-- Great-circle ("haversine") distance. Every function used here is strict, so
-- Postgres can paste the formula into the query instead of calling it per row.
CREATE FUNCTION distance_km(lat1 float8, lng1 float8, lat2 float8, lng2 float8)
RETURNS float8
LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT AS $$
  SELECT 2 * 6371 * asin(sqrt(
           power(sind((lat2 - lat1) / 2), 2)
         + cosd(lat1) * cosd(lat2) * power(sind((lng2 - lng1) / 2), 2)))
$$;

-- The smallest latitude/longitude square that holds a circle. Degrees of
-- longitude get narrower towards the poles, so the square is wider up north.
CREATE FUNCTION coverage_box(lat float8, lng float8, radius_km float8)
RETURNS box
LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT AS $$
  SELECT box(point(lng - d.half_width, lat - d.half_height), point(lng + d.half_width, lat + d.half_height))
    FROM (SELECT degrees(radius_km / 6371) AS half_height,
                 asind(least(1, sin(radius_km / 6371) / cosd(lat))) AS half_width) d
$$;

ALTER TABLE providers
  ADD COLUMN home_zip       text REFERENCES zip_locations (zip),
  ADD COLUMN home_latitude  double precision,
  ADD COLUMN home_longitude double precision,
  ADD COLUMN coverage       box,
  ADD COLUMN is_demo        boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN providers.coverage IS 'Kept by trigger from home_zip and service_radius_km. Never write it directly.';

CREATE FUNCTION set_provider_coverage() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  -- No row for a NULL or unknown ZIP: all three become NULL (the foreign key
  -- then refuses an unknown one).
  SELECT z.latitude, z.longitude, coverage_box(z.latitude, z.longitude, NEW.service_radius_km)
    INTO NEW.home_latitude, NEW.home_longitude, NEW.coverage
    FROM (SELECT 1) one LEFT JOIN zip_locations z ON z.zip = NEW.home_zip;
  RETURN NEW;
END;
$$;

CREATE TRIGGER providers_set_coverage
  BEFORE INSERT OR UPDATE OF home_zip, service_radius_km ON providers
  FOR EACH ROW EXECUTE FUNCTION set_provider_coverage();

CREATE INDEX providers_coverage_idx ON providers USING gist (coverage) WHERE is_active;
