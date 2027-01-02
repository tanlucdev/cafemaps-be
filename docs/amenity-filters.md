# Required amenity filters

Additive contract for the local amenity-filter implementation. Deploy the backend before enabling these frontend filters in production.

- `GET /api/cafes`, `/api/cafes/nearby/discovery`, and `/api/cafes/map` accept optional `amenities=wifi,power_outlets`.
- Allowed keys: `wifi`, `power_outlets`, `air_conditioning`, `parking`, `pet_friendly`, `has_cats`, `private_space`.
- CSV values are trimmed and deduplicated. Empty input, unknown keys, non-string members and more than seven values return HTTP 400. Omitting the field preserves existing behavior.
- Every requested amenity must match (AND). An individual amenity matches any of its explicit stored Vietnamese/English aliases (OR). Other filter groups continue to combine with AND.
- Matching uses exact stored array values, including audited casing variants, in either `amenities` or `amenities_en`. It does not infer support from prose or substrings. `Không WiFi` / `No WiFi` are not positive matches. Contradictory explicit negative labels exclude the cafe for that amenity.
- `has_cats` means cats live at the cafe. New records store `Có mèo` / `Cats on site`; the legacy label `mèo` is still read. `Thú cưng` / `Pet-friendly` only means pets are welcome and never implies `has_cats`.
- Missing/empty arrays do not satisfy a requirement. No capacity or live table-availability promise is introduced.
- Response shapes, guest preview limits, private cache behavior, sorting and pagination remain unchanged. `meta.total` and map pins use the same matching conditions as results.
- Existing indexed array columns are reused; no migration, data rewrite or seed is required.

The existing legacy `/api/cafes/nearby` search endpoint is unchanged; discovery filtering uses `/nearby/discovery`.
