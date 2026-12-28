# Activity and noise filter contract

Applies to cafe list/count, nearby discovery and map queries. Existing amenity, style and purpose filters remain unchanged.

- `hours=open_at_7`: serving at 07:00, including earlier opening, overnight intervals and 24-hour cafes. This intentionally replaces the old exact-opening-time interpretation. `from_7` remains an alias.
- `hours=open_after_22`: serves at some time strictly after 22:00, including overnight and 24-hour intervals. Closing exactly at 22:00 does not qualify unless the interval crosses midnight or represents 24 hours.
- `hours=open_24h`: retains the existing equal-opening/closing-time convention. Null or malformed hours never match.
- `openNow` remains supported. The UI treats it and `hours` as one optional selection, but existing API callers may still combine them as an intersection.
- `noiseLevel=quiet|moderate|lively`: independent of visual style. Matches explicit Vietnamese or English vibe labels: `yên tĩnh/quiet`, `vừa phải/moderate`, `nhộn nhịp/sôi động/lively`, including initial-capital and uppercase variants. Missing labels never imply moderate. Unknown enum values return 400.
- Noise combines with style, amenities, price and activity using AND. No schema migration, inference or backfill is performed.

Compatibility scope: local repository callers and saved requests were inspected. Installed Postman CLI does not support `status`; external consumer context was not available. The new parameters are additive; the early-hours semantic change above is intentional.

## Verification

- Backend build and changed-source ESLint passed. Service and amenity tests: 24 passed. Activity/noise DTO and read-only PostgreSQL integration tests: two passed.
- Independent database oracle verifies all three sorts, one-row preview counts, nearby totals and every paginated map ID for each mode and a combined filter.
- Local snapshot totals: early 267, late 203, 24h 10; quiet 187, moderate 0, lively 68; quiet + late 33. No missing noise labels are classified as moderate.
- Manual API verification passed 12 requests and 44 assertions against `127.0.0.1:3026`. Temporary Postman collections were removed after verification; executable regression coverage remains in `test/activity-noise.test.ts` and `test/amenity-filters.postgres.test.ts`. No external workspace was changed.
- Frontend build and changed-source ESLint passed. Full frontend checks: 60 passed, three existing skips. Browser checks verified exclusive/reversible chips, outside/inside open-now synchronization, URL application and 360px layout without clipped options.
