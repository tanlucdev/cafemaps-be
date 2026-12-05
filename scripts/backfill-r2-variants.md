# R2 variant backfill

This job adds derivatives to existing R2 WebP originals. Database URLs and originals remain unchanged; the report records old and new URLs (identical), variant URLs, and verification status for rollback and audit. External, invalid, Cloudinary, non-WebP R2, and already-derived URLs are reported but untouched. No database writes occur. Cloudinary signatures remain in use by owner submission uploads and cleanup.

```sh
npx ts-node scripts/backfill-r2-variants.ts --dry-run --limit=10 --id=CAFE_UUID --prefix=https://images.example/ --retry=2 --out=report.json
npx ts-node scripts/backfill-r2-variants.ts --write --limit=10 --retry=2 --out=report.json
```

Dry-run is the default. `--id` selects a record ID, `--prefix` filters source URLs, and `--limit` caps distinct eligible URLs; omit filters to scan all. The report groups every selected reference by URL type. Existing derivatives are skipped, missing derivatives use conditional writes, and the original and all derivatives are read before a URL is marked verified. Failures are reported and produce a nonzero exit; rerunning retries incomplete objects. Keep the report outside public directories because it contains image URLs and record IDs.
