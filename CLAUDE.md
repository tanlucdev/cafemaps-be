# Cafe Finder – Backend

NestJS REST API for finding cafés in Ho Chi Minh City.

- **Framework** uses NestJS 10 and TypeScript.
- **Database** uses Supabase PostgreSQL with PostGIS and Prisma ORM 5.
- **Authentication** uses JWT (`passport-jwt`) and bcrypt, with password reset emails through Resend.
- **Storage** uses Supabase for images.
- **Email** uses the `resend` package and the `RESEND_API_KEY` setting.
- **Port** defaults to 3005. The global prefix is `/api`, and Swagger is available at `/api/docs`.
- **Deployment** uses Render.com. See the Dockerfile.
- **Package manager** is Yarn (`yarn`, `yarn build`, `yarn test`).

---

## Local Development

```bash
yarn
yarn prisma:generate
yarn start:dev    # hot reload
yarn start:prod   # production
```

### Useful Prisma Commands

```bash
yarn prisma:studio    # GUI database browser
yarn prisma:seed      # Seed sample data
npx prisma db push    # Sync schema to the database without creating a migration
```

---

## Environment Variables (`be/.env`)

| Key | Description |
|-----|-------------|
| `DATABASE_URL` | Supabase **Session Pooler** URL (IPv4 compatible). Find it under Supabase > Project Settings > Database > Connection Pooling > Session. |
| `DIRECT_URL` | Supabase direct URL used by `prisma db push` and migrations. Use the Session Pooler locally and the direct URL on Render. |
| `JWT_SECRET` | JWT signing secret |
| `JWT_EXPIRES_IN` | Token lifetime (default `7d`) |
| `SUPABASE_URL` | Supabase base URL without a path suffix |
| `SUPABASE_SERVICE_KEY` | Service role key from Supabase Settings → API |
| `SUPABASE_BUCKET` | Bucket name (default `cafe-images`) |
| `IMAGE_MAX_OUTPUT_KB` | Maximum WebP image size after conversion (default `2048`) |
| `IMAGE_UPLOAD_MODE` | Use `cloudinary_original` to upload the original image to Cloudinary without converting it during the request. |
| `IMAGE_WEBP_MAX_QUALITY` | Initial WebP quality to try (default `92`) |
| `IMAGE_WEBP_MIN_QUALITY` | Minimum WebP quality to try (default `84`) |
| `GOOGLE_PLACES_API_KEY` | Optional |
| `GOOGLE_CLIENT_ID` | Google OAuth client ID |
| `GOOGLE_CLIENT_SECRET` | Google OAuth client secret |
| `GOOGLE_OAUTH_REDIRECT_URI` | Backend callback URL, for example `http://localhost:3005/api/auth/oauth/google/callback` |
| `PORT` | Default `3005` |
| `FRONTEND_URL` | CORS origin (default `http://localhost:3000`) |
| `APP_URL` | Frontend URL used to build password reset links in emails |
| `RESEND_API_KEY` | API key from resend.com used to send email |
| `RESEND_FROM_EMAIL` | Sender address from a domain verified in Resend. Development uses `onboarding@resend.dev`. |

### Supabase Connections over IPv4

Local development typically uses IPv4. The direct endpoint at `db.xxx.supabase.co:5432` requires IPv6.
Use the **Session Pooler** URL `postgresql://postgres.[ref]:[pass]@aws-0-[region].pooler.supabase.com:5432/postgres`.

On Render.com, native IPv6 support allows a direct connection for `DIRECT_URL`.

---

## Module Architecture

```
src/
├── auth/           JWT auth, register/login, forgot/reset password, guards, strategies
├── email/          EmailService sends password reset emails through Resend
├── cafes/          Browse, search, nearby (PostGIS), quiz-match
├── saved/          User saved cafes & collections
├── submissions/    User cafe submission flow
├── admin/          Dashboard APIs split by domain: cafes, submissions, users, stats
├── storage/        Supabase image upload/delete
├── prisma/         PrismaService (global module)
└── common/         Guards, decorators, filters, pipes
```

---

## API Reference

### Auth

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| POST | `/api/auth/register` | None | Register with email, password, and displayName |
| POST | `/api/auth/login` | None | Sign in and return a JWT |
| GET | `/api/auth/me` | JWT | Get the signed-in user's information |
| PATCH | `/api/auth/profile` | JWT | Update displayName |
| PATCH | `/api/auth/password` | JWT | Change the password using the current password |
| POST | `/api/auth/forgot-password` | None | Email a password reset link |
| POST | `/api/auth/reset-password` | None | Reset the password using the token from the email |

### Cafes (Public)

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/api/cafes` | None | List cafés with filters and pagination |
| GET | `/api/cafes/nearby` | None | Find nearby cafés using PostGIS |
| GET | `/api/cafes/districts` | None | List districts with cafés |
| GET | `/api/cafes/quiz-match` | None | Return the top 10 cafés by vibe and purpose |
| GET | `/api/cafes/:slug` | None | Return a public café preview |
| POST | `/api/cafes/:slug/detail-access` | Guest or JWT | Return details, including the menu and photo album. Responses use `private, no-store`. |

Each distinct café counts once per calendar month in Vietnam. The first POST
returns `428` with the `cafe-detail-guest` cookie. Retry with the cookie to get the details.
A `401` response requires sign-in. A `403` response indicates that the account has used its free allowance.

Set `CAFE_DETAIL_ACCESS_MODE=enforce` on staging. Use `measure` in production to
serve all cafés and record opens, including those above the limit. Before enabling
the production limit, clear stale CDN entries for the café API, detail pages, and
Markdown. Verify that a real ₫10,000 payOS order grants 30 days of access exactly once.

### PayOS Payments

The backend reads `PAYOS_CLIENT_ID`, `PAYOS_API_KEY`, `PAYOS_CHECKSUM_KEY`, and
`PAYOS_RETURN_URL`. Set the return URL to the Cafe Maps site for that environment.
After deploying the backend with PayOS credentials, register the channel webhook
from an environment with the credentials loaded. The command checks the public
endpoint before updating the channel URL.

```bash
npm run payos:register-webhook -- https://<backend-host>
```

If the credentials are in a local `.env` file, run
`node --env-file=.env scripts/register-payos-webhook.cjs https://<backend-host>`.
Keep `CAFE_DETAIL_ACCESS_MODE=measure` until a real order grants access.
In `measure` mode, the account whose UUID matches `PAYOS_SMOKE_TEST_USER_ID` is
the only account subject to the limit and allowed to create a real payment QR code.
Remove the variable after the test.

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/payments/cafe-detail` | JWT. Create or resume an order and return a QR code. New codes expire after 10 minutes. Vietnamese pricing applies by default. Use `?locale=en` for the US$1 display price and a ₫26,000 bank transfer. |
| GET | `/api/payments/cafe-detail/:orderCode` | JWT. The order owner can check the status while payment is pending. |
| POST | `/api/payments/payos/webhook` | Requires a PayOS signature. Verify the order amount and grant 30 days of access exactly once. |

The PayOS webhook updates the order status. While the dialog is open and the tab
is visible, the browser polls roughly every 2 seconds for the first 30 seconds,
every 5 seconds until the two-minute mark, and every 15 seconds after that. An
order-specific offset of up to 20% spreads requests over time. Polling stops when
payment completes, the dialog closes, or one minute passes after the QR code expires.
The backend reconciles unconfirmed orders with PayOS in batches, even after the
buyer closes the page. Reconciliation and the webhook use the same transaction logic
to grant access exactly once. Reopening the dialog or returning to the tab checks the
status immediately. Local development with `NODE_ENV=development`,
`PAYOS_MOCK_ENABLED=true`, and a loopback PostgreSQL connection shows a sample
QR code and a button to simulate payment.

### Saved (Requires JWT)

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/saved` | List saved cafés |
| GET | `/api/saved/collections` | List collection names |
| POST | `/api/saved` | Save a café (body `{ cafeId, collectionName? }`) |
| DELETE | `/api/saved/:cafeId` | Remove a saved café |

### Submissions (Requires JWT)

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/submissions` | Submit a new café suggestion |

### Admin (Requires JWT and the ADMIN Role)

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/admin/cafes` | List all cafés with filters `district`, `districts` (comma-separated), `vibes` (comma-separated, any), `priceMin`, `priceMax`, `sort` (`newest`, `oldest`, `alpha`, `alpha_z`, `price_asc`, `price_desc`), `is_published`, `is_featured`, `search`, `page`, `limit` |
| GET | `/api/admin/cafes/:id` | Get café details |
| POST | `/api/admin/cafes` | Create a café |
| PATCH | `/api/admin/cafes/:id` | Update a café |
| PUT | `/api/admin/cafes/:id` | Update a café (legacy alias) |
| DELETE | `/api/admin/cafes/:id` | Delete a café |
| PATCH | `/api/admin/cafes/:id/publish` | Toggle publish/unpublish |
| PATCH | `/api/admin/cafes/:id/feature` | Toggle featured/featuredOrder |
| POST | `/api/admin/cafes/:id/images` | Upload images and automatically update `images[]`/`coverImage` |
| PATCH | `/api/admin/cafes/:id/images/reorder` | Reorder images using `imageUrls[]` |
| DELETE | `/api/admin/cafes/:id/images` | Remove an image from a café |
| GET | `/api/admin/submissions` | List submissions |
| GET | `/api/admin/submissions/:id` | Get submission details |
| PATCH | `/api/admin/submissions/:id/approve` | Approve a submission and create a café draft |
| PATCH | `/api/admin/submissions/:id/reject` | Reject a submission |
| GET | `/api/admin/users` | List users |
| GET | `/api/admin/stats` | Get dashboard metrics |

---

## Cafe Filter Params (`GET /api/cafes`)

| Param | Type | Description |
|-------|------|-------------|
| `district` | string | Filter by district (exact match) |
| `search` | string | Search `name`, `address`, and `oneLiner` |
| `priceRange` | enum | `under_50k` \| `price_50k_100k` \| `price_100k_150k` \| `above_150k` |
| `vibe` | string (comma-separated) | Match any (hasSome) |
| `purpose` | string (comma-separated) | Match any (hasSome) |
| `page` | number | 1-based, default 1 |
| `limit` | number | 1–50, default 12 |

---

## PostGIS Nearby Search

```
GET /api/cafes/nearby?lat=10.78&lng=106.69&radius=2&distanceMode=route
```

- `radius` is measured in kilometers and defaults to 2 km.
- `distanceMode` accepts `straight` (default, PostGIS straight-line distance) or `route` (OSRM driving distance).
- The endpoint returns up to 20 cafés sorted by ascending `distance_km`.
- It uses `ST_DWithin` to filter by radius and `ST_Distance` to calculate straight-line distance.
- When `distanceMode=route` and `OSRM_BASE_URL` is configured, the backend calls OSRM `/table` to replace `distance_km` and add `duration_min`, `distance_mode=route`, and `straight_distance_km`.
- The endpoint falls back to `distance_mode=straight` if OSRM fails or is unconfigured.
- It uses the `geography` type with SRID 4326 for greater accuracy than `geometry`.
- A trigger updates `location` when `lat` or `lng` changes.
- A GiST spatial index covers `location`.

---

## Database Schema

The models include `User`, `Cafe`, `SavedCafe`, `CafeSubmission`, and `PasswordResetToken`.

- `Role` has values `USER` and `ADMIN`.
- `PriceRange` has values `under_50k`, `price_50k_100k`, `price_100k_150k`, and `above_150k`.
- `SubmissionStatus` has values `pending`, `approved`, and `rejected`.

See [prisma/schema.prisma](prisma/schema.prisma).

---

## Known Issues & Gaps

| Issue | Description |
|-------|-------------|
| Full-text search | The migration creates a `tsvector` index, but the service uses the slower Prisma `contains` filter instead of a raw `to_tsvector` query. |
| Rate limiting | Auth endpoints lack `@nestjs/throttler` rate limiting and may be vulnerable to brute-force attempts. |
| Caching | Each request queries the database directly. |
| User profile | The legacy gaps list identifies updates to `displayName`, avatars, and passwords as missing. |
| Soft delete | Deleting a café permanently removes it. |

See [plan.md](plan.md) for the full list.

---

## Migration Notes

- The original `add_postgis` migration assumes a schema initialized with `prisma db push`.
- Avoid running `prisma migrate dev` against an empty database. See the root [CLAUDE.md](../CLAUDE.md) for setup instructions.
- Use PostgreSQL 17 with PostGIS 3.6.x. This PostGIS version is incompatible with PostgreSQL 16.
