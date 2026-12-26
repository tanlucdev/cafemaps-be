\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF current_database() <> 'cafe_province_rehearsal'
    OR (inet_server_addr() IS NOT NULL AND inet_server_addr() <> '127.0.0.1'::inet) THEN
    RAISE EXCEPTION 'Use the isolated cafe_province_rehearsal database';
  END IF;
END;
$$;

CREATE TEMP TABLE reviewed_cafe_provinces (
  slug text PRIMARY KEY,
  address text NOT NULL,
  address_en text,
  longitude double precision,
  latitude double precision,
  province_code varchar(2) NOT NULL CHECK (province_code IN ('01', '48', '79'))
) ON COMMIT DROP;

INSERT INTO reviewed_cafe_provinces
SELECT slug, address, address_en, longitude, latitude, province_code
FROM jsonb_to_recordset(:'reviewed_rows'::jsonb) AS reviewed(
  slug text, address text, address_en text, longitude double precision,
  latitude double precision, province_code varchar
);

DO $$
DECLARE
  pass int;
  changed int;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM reviewed_cafe_provinces) THEN
    RAISE EXCEPTION 'The reviewed list is empty';
  END IF;

  FOR pass IN 1..2 LOOP
    UPDATE public.cafes cafe
    SET province_code = reviewed.province_code
    FROM reviewed_cafe_provinces reviewed
    WHERE cafe.slug = reviewed.slug
      AND cafe.province_code IS NULL
      AND cafe.is_published AND NOT cafe.is_hidden
      AND cafe.address = reviewed.address
      AND cafe.address_en IS NOT DISTINCT FROM reviewed.address_en
      AND ST_X(cafe.location::geometry) IS NOT DISTINCT FROM reviewed.longitude
      AND ST_Y(cafe.location::geometry) IS NOT DISTINCT FROM reviewed.latitude;
    GET DIAGNOSTICS changed = ROW_COUNT;
    RAISE NOTICE 'Pass % updated % row(s)', pass, changed;
    IF pass = 2 AND changed <> 0 THEN
      RAISE EXCEPTION 'Backfill must update zero rows on the second pass';
    END IF;
  END LOOP;

  IF EXISTS (
    SELECT 1 FROM reviewed_cafe_provinces reviewed
    LEFT JOIN public.cafes cafe
      ON cafe.slug = reviewed.slug
      AND cafe.is_published AND NOT cafe.is_hidden
      AND cafe.address = reviewed.address
      AND cafe.address_en IS NOT DISTINCT FROM reviewed.address_en
      AND ST_X(cafe.location::geometry) IS NOT DISTINCT FROM reviewed.longitude
      AND ST_Y(cafe.location::geometry) IS NOT DISTINCT FROM reviewed.latitude
      AND cafe.province_code = reviewed.province_code
    WHERE cafe.id IS NULL
  ) THEN
    RAISE EXCEPTION 'At least one reviewed cafe is missing, changed, private, or assigned a different code';
  END IF;
END;
$$;

SELECT reviewed.slug, cafe.province_code
FROM reviewed_cafe_provinces reviewed JOIN public.cafes cafe USING (slug)
ORDER BY reviewed.slug;

ROLLBACK;
