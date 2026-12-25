\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '15s';

WITH evidence AS (
  SELECT slug, address, address_en, district, district_en,
         ST_X(location::geometry) AS longitude, ST_Y(location::geometry) AS latitude,
         tail.vi, tail.en
  FROM public.cafes
  CROSS JOIN LATERAL (
    SELECT max(component) FILTER (WHERE language = 'vi') AS vi,
           max(component) FILTER (WHERE language = 'en') AS en
    FROM (VALUES ('vi', address), ('en', address_en)) AS a(language, value)
    CROSS JOIN LATERAL (
      SELECT regexp_replace(
        trim(regexp_replace(parts.piece, '[[:space:]]+[0-9]{5,6}$', '')),
        '^(tỉnh |thành phố |tp )| city$', '', 'g') AS component
      FROM regexp_split_to_table(
        regexp_replace(replace(lower(normalize(a.value)), '.', ''), '[[:space:]]+', ' ', 'g'), ','
      ) WITH ORDINALITY AS parts(piece, position)
      WHERE trim(parts.piece) NOT IN ('', 'vietnam', 'viet nam', 'việt nam', 'vnm', 'vn')
      ORDER BY parts.position DESC
      LIMIT 1
    ) AS last_part
  ) AS tail
  WHERE province_code IS NULL AND is_published AND NOT is_hidden
), signals AS (
  SELECT *,
         ARRAY['hồ chí minh','ho chi minh','hcm','hcmc','tphcm','sài gòn','saigon'] AS hcm,
         (longitude BETWEEN 106.55 AND 106.85 AND latitude BETWEEN 10.65 AND 10.9) IS TRUE AS in_box,
         (longitude, latitude) IN ((106, 10), (106.7, 10.7)) AS repeated_round_pin,
         coalesce(trim(district), '') ~*
           '^(Quận|District) (1|2|3|4|5|7|10)$|^(Bình Thạnh|Gò Vấp|Phú Nhuận|Quận Phú Nhuận|Tân Bình|Quận Tân Bình|Tân Phú|TP[. ]*Thủ Đức)$'
           AS district_hint
  FROM evidence
), review AS (
  SELECT *, CASE
    WHEN (vi = ANY(hcm) OR en = ANY(hcm))
         AND (vi IS NULL OR vi = ANY(hcm)) AND (en IS NULL OR en = ANY(hcm))
      THEN '01_explicit_hcm_address'
    WHEN repeated_round_pin THEN '03_repeated_round_pin'
    WHEN district_hint AND in_box THEN '02_district_and_core_pin'
    WHEN district_hint THEN '04_district_only'
    ELSE '05_insufficient'
  END AS review_category
  FROM signals
)
SELECT slug, review_category,
       CASE WHEN review_category = '01_explicit_hcm_address' THEN '79' END AS proposed_code,
       address, address_en, district, district_en, vi AS address_tail_vi, en AS address_tail_en,
       round(longitude::numeric, 5) AS longitude, round(latitude::numeric, 5) AS latitude,
       district_hint, in_box
FROM review
ORDER BY review_category, slug;

ROLLBACK;
