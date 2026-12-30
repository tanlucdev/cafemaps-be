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
| `CAFE_DETAIL_ACCESS_MODE` | Legacy PayOS checkout switch (`measure` or `enforce`) |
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

### Map pins

`GET /api/cafes/map?west=106.58&south=10.69&east=106.88&north=10.90&locale=vi` returns public, visible cafés with coordinates inside the inclusive viewport. Send `search` for a literal substring match against the name, address, or district and `purposes` for comma-separated purpose labels. The API accepts bounds that cross the antimeridian (`west > east`). Missing, invalid, or zero-size bounds return HTTP 400.

The response contains `data` with lightweight map previews and `nextCursor` with a UUID or `null`. The default page size is 100, with a maximum of 200. Pass `nextCursor` as `cursor` with the same bounds and filters until it is `null`. The endpoint is public and uses the same published and visible rules as nearby search.

### Cafe detail payments

Café details, photos, and menus are public in both modes. `CAFE_DETAIL_ACCESS_MODE=enforce` enables PayOS checkout, and `measure` limits live checkout to the configured smoke-test account. Register the deployed PayOS webhook after credentials are configured:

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

## Repository layout

```text
src/       Nest modules, controllers, services, DTOs
prisma/    schema, migrations, and seed
scripts/   operational migration and PayOS utilities
test/      Node test-runner suites
```

## License

MIT

### Cafe AI search beta

1. Run [Ollama](https://ollama.com/download) on the backend host or on a reachable private host. Start it with `OLLAMA_NO_CLOUD=1 ollama serve` to keep inference local.
2. Run `ollama pull qwen3:4b-instruct-2507-q4_K_M` and `ollama pull qwen3-embedding:0.6b` on the Ollama host. Inference uses local compute and requires no OpenAI API key.
3. Apply the database migration with `npx prisma migrate deploy` on the existing CafeMaps database. Set `CAFE_AI_OLLAMA_URL` if Ollama is reachable at an address other than `http://127.0.0.1:11434`.
4. Run `npm run cafes:ai:index` to create local embeddings for public cafe profiles. The indexer skips unchanged profiles and replaces vectors created by the earlier model. Search uses the filter fallback for stale or unindexed profiles. With the beta enabled, the backend refreshes the index hourly.
5. Enable `CAFE_AI_SEARCH_ENABLED=true` on the backend and build the frontend with `NEXT_PUBLIC_CAFE_AI_SEARCH_ENABLED=true`. Keep the inference endpoint on a private network. The single-instance beta caps search at 60 requests per minute.
6. Run the `postman/collections/cafe-ai-search` collection against the enabled backend. Set `base_url` and supply `plus_token` from a signed-in account with an active Cafe Maps Plus pass.

Ollama receives the query text, extracted preference, and public profile text. Browser coordinates stay in CafeMaps. For a hosted deployment, Ollama must run on a host reachable from that backend. Allow extra time for the first request while Ollama loads the models. To preload the parser, send `{"model":"qwen3:4b-instruct-2507-q4_K_M","messages":[],"keep_alive":"30m"}` to the Ollama `/api/chat` endpoint. Measure cold and warm mobile response times on the deployment hardware before rolling out the beta.

For a local preview against the deployed catalog, set `CAFE_AI_CATALOG_DATABASE_URL` to a production read connection and keep `DATABASE_URL` on your local index database. Apply the AI embeddings and street cache migrations to a dedicated local index database. To test Plus locally, use a local database with Cafe Maps user and entitlement tables. Point both `API_URL` and `CAFE_AI_SEARCH_API_URL` to the same local backend so sign-in, Plus status and Ask AI use the same session.

#### Workers AI production beta

Use an account on the Cloudflare Workers Free plan. Configure `CAFE_AI_PROVIDER=cloudflare`, `CLOUDFLARE_ACCOUNT_ID`, and a Render secret `CLOUDFLARE_WORKERS_AI_TOKEN` with Workers AI access scoped to that account. Keep `CAFE_AI_CATALOG_DATABASE_URL` unset for a single production database. Deploy the backend on Render with `CAFE_AI_SEARCH_ENABLED=true`. The Render start command applies pending migrations. Verify that the API returns 401 for guests, 403 for signed-in users without active Plus, and 200 for active Plus users. Verify one Workers AI chat and one preference search before setting `NEXT_PUBLIC_CAFE_AI_SEARCH_ENABLED=true` in Vercel Production and redeploying. Leave the frontend's `CAFE_AI_SEARCH_API_URL` unset in production.

The backend runs Llama 3.3 70B Instruct FP8 Fast for chat and Qwen3 Embedding 0.6B for retrieval. It rebuilds the index in the background at startup and continues refreshing hourly. The first pass replaces any local vectors under a separate model identifier. Until a profile has a current Workers AI vector, the search can use the database filters. Cloudflare error `3036` pauses AI calls until the daily reset at 00:00 UTC. Standard cafe search remains available. Ask AI requests require an authenticated user with an active Cafe Maps Plus pass.

Explicit cafe filters such as district, budget, opening status, and power outlets run against the catalog without inference. If inference fails for a request with supported filters and an unverified ambience preference, the assistant can show filter results and indicate that the preference was not checked.

Set `CAFE_AI_NOMINATIM_SEARCH_URL` to enable street-distance lookup. Replicas must use the same `DATABASE_URL` so cached street geometries and the lookup lease are shared. Apply the street cache migration before enabling the endpoint. For the public endpoint, follow the [Nominatim usage policy](https://operations.osmfoundation.org/policies/nominatim/), including the application-wide request limit and attribution.
