BEGIN;

ALTER TABLE cafes
  ADD COLUMN province_code VARCHAR(2),
  ADD COLUMN district_slug TEXT,
  ADD COLUMN ward_slug TEXT,
  ADD COLUMN street_slug TEXT;

-- Backfill recognized province names from the end of existing addresses.
WITH provinces(code, name, slug) AS (VALUES
  ('01', 'Hà Nội', 'ha-noi'),
  ('04', 'Cao Bằng', 'cao-bang'),
  ('08', 'Tuyên Quang', 'tuyen-quang'),
  ('10', 'Lào Cai', 'lao-cai'),
  ('11', 'Điện Biên', 'dien-bien'),
  ('12', 'Lai Châu', 'lai-chau'),
  ('14', 'Sơn La', 'son-la'),
  ('20', 'Lạng Sơn', 'lang-son'),
  ('22', 'Quảng Ninh', 'quang-ninh'),
  ('19', 'Thái Nguyên', 'thai-nguyen'),
  ('24', 'Bắc Ninh', 'bac-ninh'),
  ('25', 'Phú Thọ', 'phu-tho'),
  ('31', 'Hải Phòng', 'hai-phong'),
  ('33', 'Hưng Yên', 'hung-yen'),
  ('35', 'Ninh Bình', 'ninh-binh'),
  ('38', 'Thanh Hóa', 'thanh-hoa'),
  ('40', 'Nghệ An', 'nghe-an'),
  ('42', 'Hà Tĩnh', 'ha-tinh'),
  ('45', 'Quảng Trị', 'quang-tri'),
  ('46', 'Huế', 'hue'),
  ('48', 'Đà Nẵng', 'da-nang'),
  ('51', 'Quảng Ngãi', 'quang-ngai'),
  ('52', 'Gia Lai', 'gia-lai'),
  ('56', 'Khánh Hòa', 'khanh-hoa'),
  ('66', 'Đắk Lắk', 'dak-lak'),
  ('68', 'Lâm Đồng', 'lam-dong'),
  ('75', 'Đồng Nai', 'dong-nai'),
  ('79', 'TP.HCM', 'ho-chi-minh'),
  ('80', 'Tây Ninh', 'tay-ninh'),
  ('86', 'Vĩnh Long', 'vinh-long'),
  ('87', 'Đồng Tháp', 'dong-thap'),
  ('89', 'An Giang', 'an-giang'),
  ('92', 'Cần Thơ', 'can-tho'),
  ('96', 'Cà Mau', 'ca-mau')
), labels AS (
  SELECT lower(replace(name, '.', '')) AS label, code FROM provinces
  UNION ALL
  SELECT * FROM (VALUES
    ('tphcm', '79'), ('tp hcm', '79'), ('hcmc', '79'), ('hcm', '79'),
    ('hồ chí minh', '79'), ('ho chi minh', '79'), ('sài gòn', '79'), ('saigon', '79'),
    ('bình dương', '79'), ('bà rịa - vũng tàu', '79'), ('bà rịa vũng tàu', '79'),
    ('ha noi', '01'), ('hanoi', '01'), ('da nang', '48'), ('danang', '48'),
    ('quảng nam', '48'), ('đà lạt', '68'), ('dalat', '68')
  ) AS aliases(label, code)
), matches AS (
  SELECT c.id, min(labels.code) AS code
  FROM cafes c
  CROSS JOIN LATERAL (VALUES (c.address), (c.address_en)) AS addresses(value)
  CROSS JOIN LATERAL (
    SELECT trim(piece) AS part
    FROM regexp_split_to_table(
      regexp_replace(addresses.value, ',[[:space:]]*(việt nam|vietnam)[[:space:]]*$', '', 'i'),
      ','
    ) WITH ORDINALITY AS address_parts(piece, position)
    WHERE trim(piece) <> ''
    ORDER BY position DESC
    LIMIT 1
  ) AS last_part
  JOIN labels ON labels.label = regexp_replace(
    regexp_replace(replace(lower(last_part.part), '.', ''), '[[:space:]]+', ' ', 'g'),
    '^(tỉnh |thành phố |tp )| city$', '', 'g'
  )
  WHERE c.province_code IS NULL
  GROUP BY c.id
  HAVING count(DISTINCT labels.code) = 1
)
UPDATE cafes c SET province_code = matches.code
FROM matches WHERE c.id = matches.id;

-- Preserve well-known HCMC districts as legacy discovery areas.
UPDATE cafes
SET district_slug = CASE
  WHEN trim(district) ~ '^(Quận|District) ([1-9]|1[0-2])$'
    THEN 'quan-' || substring(trim(district) FROM '[0-9]+$')
  ELSE CASE trim(district)
    WHEN 'Bình Thạnh' THEN 'binh-thanh'
    WHEN 'Gò Vấp' THEN 'go-vap'
    WHEN 'Phú Nhuận' THEN 'phu-nhuan'
    WHEN 'Quận Phú Nhuận' THEN 'phu-nhuan'
    WHEN 'Tân Bình' THEN 'tan-binh'
    WHEN 'Quận Tân Bình' THEN 'tan-binh'
    WHEN 'Tân Phú' THEN 'tan-phu'
    WHEN 'Thủ Đức' THEN 'thu-duc'
    WHEN 'TP. Thủ Đức' THEN 'thu-duc'
  END
END
WHERE province_code = '79' AND district IS NOT NULL;

CREATE INDEX idx_cafes_district_slug ON cafes (province_code, district_slug);
CREATE INDEX idx_cafes_ward_slug ON cafes (province_code, ward_slug);
CREATE INDEX idx_cafes_street_slug ON cafes (province_code, street_slug);

COMMIT;
