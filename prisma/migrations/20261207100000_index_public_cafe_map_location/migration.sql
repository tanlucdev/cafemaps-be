CREATE INDEX IF NOT EXISTS "idx_cafes_public_map_location"
ON "cafes" USING GIST (("location"::geometry))
WHERE "is_published" = true AND "is_hidden" = false AND "location" IS NOT NULL;
