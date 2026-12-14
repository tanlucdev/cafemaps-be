# Cafe Maps Backend

NestJS API powering Cafe Maps, a cafe discovery service for Ho Chi Minh City. It combines PostGIS search, authenticated social features, image uploads, and optional paid access to cafe details.

[![Node.js 22–24](https://img.shields.io/badge/Node.js-22%E2%80%9324-339933?logo=node.js&logoColor=white)](https://nodejs.org/en/about/previous-releases)
[![NestJS 11](https://img.shields.io/badge/NestJS-11-ea2845?logo=nestjs&logoColor=white)](https://docs.nestjs.com/)
[![PostgreSQL + PostGIS](https://img.shields.io/badge/PostgreSQL%20%2B%20PostGIS-3.6.x-4169e1?logo=postgresql&logoColor=white)](https://postgis.net/documentation/)
[![OpenAPI](https://img.shields.io/badge/API-OpenAPI%20%2F%20Swagger-85ea2d?logo=swagger&logoColor=111111)](https://swagger.io/specification/)

## Explore

- [API areas](#api-areas) — available resources and admin capabilities
- [Local setup](#local-setup) — run the API with a local PostGIS database
- [Environment](#environment) — configuration and secret handling
- [Production deployment](#production-deployment) — Docker and Render sequence

## What is included

- **Discovery:** cafe listing, filters, districts, nearby search, quiz matching, chains, blogs, views, and votes.
- **Community:** saved cafes, collections, recently viewed and visited activity, reviews, feedback, and coffee meetups.
- **Accounts:** cookie or bearer JWT authentication, password reset email, Google OAuth, and role-protected admin routes.
- **Media:** image and menu uploads through R2, Cloudinary, or Supabase storage adapters.
- **Commerce:** optional PayOS cafe-detail access with measured or enforced access modes.
- **Operations:** Prisma migrations and seed data, health endpoints, generated Swagger docs, Docker, and Render deployment.

## Stack

- Node.js `>=22 <25`, TypeScript, NestJS 11
- PostgreSQL with PostGIS, Prisma 5
- JWT authentication with Passport and bcrypt
- Image storage through R2, Cloudinary, or Supabase adapters
- Swagger/OpenAPI UI

## Requirements

- Node.js 22 (the repository declares `>=22 <25`)
- npm
- PostgreSQL with PostGIS 3.6.x (the first migration enables PostGIS)
- A database connection with both a pooled URL and a direct URL

## Local setup

```bash
cp .env.example .env
npm ci
npm run prisma:generate
npm run prisma:migrate
npm run start:dev
```

The API listens on `http://localhost:3005` by default. The REST prefix is `/api`; Swagger is at `http://localhost:3005/docs`.

To use the checked-in sample seed (creates an admin account and sample cafes), run:

```bash
npm run prisma:seed
```

The seed account is for local development only. Change or remove it before using a shared database.

### Database commands

```bash
npm run prisma:generate   # Generate Prisma Client
npm run prisma:migrate    # Create/apply a development migration
npx prisma migrate deploy # Apply committed migrations in deployment
npm run prisma:studio     # Open Prisma Studio
```

`DATABASE_URL` should normally use the Supabase Session Pooler for local IPv4 connections. `DIRECT_URL` is used by Prisma for direct migration access; configure a direct server URL where the deployment environment supports it. Never commit either value.

## Environment

Start from [.env.example](.env.example). Required values depend on the features enabled in an environment:

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Prisma runtime PostgreSQL URL |
| `DIRECT_URL` | Prisma direct/migration URL |
| `JWT_SECRET` | JWT signing secret |
| `JWT_EXPIRES_IN` | JWT lifetime (for example `7d`) |
| `PORT` | HTTP port (default `3005`) |
| `FRONTEND_URL` / `APP_URL` | CORS and frontend links |
| `IMAGE_STORAGE_PROVIDER` | `r2`, `cloudinary`, or `supabase` |
| `R2_*` | Cloudflare R2 credentials and public URL |
| `CLOUDINARY_*` | Cloudinary credentials and upload preset |
| `SUPABASE_*` | Supabase image storage credentials |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_OAUTH_REDIRECT_URI` | Google OAuth |
| `GOOGLE_PLACES_API_KEY` | Optional Google Places lookups |
| `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | Password-reset email delivery |
| `OSRM_*` | Optional route-distance provider settings |
| `CAFE_DETAIL_ACCESS_MODE` | Cafe detail access behavior (`measure` or `enforce`) |
| `PAYOS_CLIENT_ID`, `PAYOS_API_KEY`, `PAYOS_CHECKSUM_KEY`, `PAYOS_RETURN_URL` | PayOS cafe-detail payments |
| `PAYOS_MOCK_ENABLED` | Development-only PayOS mock switch |

Do not expose service keys, signing secrets, database URLs, or payment credentials to the frontend.

## API areas

All routes below are prefixed with `/api`.

- `health` — `GET /health`, `GET /health/db`
- `auth` — registration, login/logout, profile, password changes, password reset, Google OAuth
- `cafes` — listing, filters, districts, nearby search, quiz matching, cafe previews, detail access, views, votes
- `chains` — chain listing and details
- `blogs` — published blog listing, details, and related posts
- `saved` — saved cafes and collections (JWT)
- `visited` and `recently-viewed` — signed-in activity (JWT)
- `reviews` — cafe reviews (JWT for writes)
- `feedback` — user feedback
- `submissions` — cafe submissions, image/menu uploads, and submission assets (JWT)
- `coffee-meetups` — meetup creation, requests, completion, and reports (JWT where required)
- `quiz` — quiz completion and current result (JWT)
- `payments` — cafe-detail pricing, orders, status, and PayOS webhook
- `donation-settings` — public settings plus admin management
- `admin/*` — cafe, blog, submission, user, review, vote, feedback, meetup, donation, and stats management (admin role)

The generated Swagger document at `/docs` is the request/response reference for DTOs, query parameters, authentication, and file uploads.

### Authentication

Login and registration issue an auth cookie used by the API; bearer JWT authentication is also supported by protected routes. Swagger's **Authorize** button accepts a bearer token. CORS allows credentials, so browser clients must send credentials when using the cookie flow.

### Nearby cafes

`GET /api/cafes/nearby` uses PostGIS. `distanceMode=straight` returns PostGIS straight-line distance. With `OSRM_BASE_URL` configured, `distanceMode=route` requests driving distance and falls back to straight-line distance when OSRM is unavailable.

### Cafe detail payments

`CAFE_DETAIL_ACCESS_MODE=measure` serves detail requests while recording access. `enforce` enables the access limit and PayOS entitlement flow. Register the deployed PayOS webhook after credentials are configured:

```bash
npm run payos:register-webhook -- https://<backend-host>
```

## Tests and quality checks

Tests use Node's built-in test runner with `ts-node`:

```bash
npm test
npm run test:watch
npm run test:cov
npm run build
npm run lint
```

Most tests are service/controller tests. PostgreSQL, PayOS, meetup, egress, and owner-storage tests are opt-in and read their dedicated environment variables (for example `PAYOS_TEST_DATABASE_URL`, `MEETUP_TEST_DATABASE_URL`, and `OWNER_R2_TEST_DATABASE_URL`). Use disposable test infrastructure for those suites.

## Production deployment

The repository includes both [Dockerfile](Dockerfile) and [render.yaml](render.yaml). The production sequence is:

1. Install dependencies and generate Prisma Client.
2. Build with `npm run build`.
3. Apply committed migrations with `npx prisma migrate deploy`.
4. Start with `node dist/main`.

The Docker image follows the same sequence and exposes port `3005`; set `PORT` when the platform assigns a different port. Render's configuration sets Node 22, runs `npm ci --include=dev`, generates Prisma Client, builds, deploys migrations, then starts the compiled app.

### Rate-limit deployment

Rate-limited routes return HTTP `429` with `Retry-After` in seconds and `Cache-Control: no-store`. The body retains the API error format. The checkout creation budget keeps `CAFE_CHECKOUT_RATE_LIMIT`. The forgot-password email budget retains the generic success response.

- Set `RATE_LIMIT_PROXY_SECRET` to a shared random server-side secret on BE and FE. Requests through the Vercel rewrite carry a signed client IP. Signed SSR GETs have a separate budget. Direct requests use the socket IP on local or direct hosting. On Render, direct traffic uses a broader shared budget until the exact trusted ingress hop count is configured with `RATE_LIMIT_PROXY_HOPS`. Set this only when the origin is reachable through the verified ingress and the ingress appends the actual peer addresses.
- Set `RATE_LIMIT_REDIS_URL` and `RATE_LIMIT_REDIS_TOKEN` for an Upstash-compatible Redis REST API located close to the backend. All BE replicas must use the same `RATE_LIMIT_NAMESPACE`. Use a different namespace for staging. Missing Redis credentials or an outage use bounded process-local counters.
- Start in `RATE_LIMIT_MODE=measure` when rolling out to an existing deployment. Check would-be limits and IP attribution across direct and proxied callers. Switch to `enforce` after validating login, search, community upload and payment polling. `RATE_LIMIT_MODE=off` disables the new request budgets. Upload safety caps and the existing checkout, email, and OSRM budgets still apply.
- Health, CORS preflight, OAuth redirects, CMS API routes, and the signed PayOS webhook have their own existing behavior.

## Repository layout

```text
src/       Nest modules, controllers, services, DTOs
prisma/    schema, migrations, and seed
scripts/   operational migration and PayOS utilities
test/      Node test-runner suites
```

## License

MIT
