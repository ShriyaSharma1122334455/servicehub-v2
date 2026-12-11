# Changelog

One entry per pull request, newest first. The detailed "what, why and what I
learned" for each is in [`docs/learning-log.md`](docs/learning-log.md).

## [#14] Reviews on PostgreSQL — 2026-12-11
- **Moved reviews to PostgreSQL:** `POST /api/reviews`, `GET /api/reviews/:providerId` and
  `GET /api/reviews/service/:serviceId`. The database enforces the rules (one review per
  booking, only the booking's customer, only completed bookings), and a trigger keeps each
  provider's rating counters up to date.
- **Moved the provider profile** (`GET /api/providers/:id`) to PostgreSQL: business info,
  rating and the services offered, cached 30 s. It no longer exposes the provider's email.
- **A new review clears the cache** for provider lists, the profile and service reviews, so the
  new rating shows straight away.
- **Bookings now include `review`** (null until reviewed); dashboard rows include `providerId`
  and `reviewed`.
- **UI:** the customer dashboard has a "How did it go?" card for completed visits that haven't
  been reviewed. The profile's review form now appears (it was checking a field the API
  doesn't send), says which visit you are rating, and refreshes the rating after you submit.
  Provider replies show under reviews.
- **Removed** the dead Supabase `listProviders` / `searchProviders` code (those routes
  were already 501).
- **Tests:** 11 new integration tests, including 3 simultaneous reviews of one booking (exactly
  one wins). Full suite: 210/210.

## [#13] Switch off unfinished features + CI — 2026-12-11
- **Switched off** features still on the old Supabase code: chatbot, complaints, ID
  verification, addresses, profile editing, role switching, admin user list, service
  create/update/delete, provider list/search. Their API answers `501 NOT_AVAILABLE` instead of
  failing with a 500; role checks still run first. The old code stays for later.
- **Hidden in the UI** via `frontend/src/lib/features.ts`: chat bubble, Support button,
  /verify, /profile/edit, "Forgot password?" and /reset-password.
- **Removed** the `/api/test` reminder routes; the reminder and auto-complete cron jobs are
  off until they move to the queue worker.
- **Fixed** Jest never exiting after the test run: `server.js` no longer listens on a port when
  imported by tests.
- **Rewrote CI** (`.github/workflows/ci.yml`): backend lint + tests against real Postgres 18
  and Redis, frontend lint + type-check + build, VDA tests. No secrets needed.
- **Tests:** 7 tests of switched-off Supabase endpoints replaced by 3 that check the 501 and the
  role check. Full suite: 199/199, and Jest exits by itself (52 s).

## [#12] Redis: shared rate limits and catalog cache — 2026-12-10
- **Fixed** rate limits being counted separately by each API instance (behind 3 instances a
  client got 3× the login attempts, and a restart reset every count). Counters now live in
  Redis, shared by all instances.
- **Added** a catalog cache: categories (10 min), services (60 s), providers per service (30 s).
  Responses carry `X-Cache: HIT | MISS | BYPASS`. Free-text searches aren't cached.
- **Redis is optional at runtime:** if it's down, rate limits fall back to per-instance memory
  and the cache is skipped; the app reconnects by itself. `/api/health` reports `redis`.
- **Added** Redis to Docker Compose (64 MB, evicts least-recently-used keys with a TTL, no
  persistence) for both the dev backend and the load-test instances.
- **Added** `docs/roadmap.md`: pending work and timeline to the Dec 31 deadline.
- **Tests:** 10 new (cache hit/miss/TTL/invalidation, two instances sharing one counter,
  fallback without Redis). Full suite: 203/203.

## [#11] Dashboards and provider booking screens — 2026-12-01
- **Rewrote** `GET /api/dashboard/customer` on PostgreSQL: stats (upcoming, awaiting provider,
  completed, cancelled incl. declined, scheduled spend) and a filtered/searchable list.
- **Rewrote** `GET /api/dashboard/provider` on PostgreSQL: stats, earnings from completed jobs,
  pending/confirmed lists and a calendar grouped by day, in the provider's own time zone.
- **Provider bookings page:** reads the new address shape, shows "Declined", uses the status the
  API returns, and adds a **Mark completed** button for confirmed jobs.
- **Tests:** 11 dashboard integration tests with exact numbers from the dev seed; Supabase-era
  dashboard tests removed; test files now run one at a time (`--runInBand`) so database tests
  can't interfere with each other. Full suite: 193/193.

## [#10] Availability and booking a slot — 2026-12-01
- **Added** `GET /api/availability/:providerId?date=&service_id=`: free slots calculated from
  the provider's working hours (in their time zone) minus time off and existing bookings,
  sized to the job's duration, starting every 30 min, at least 30 min ahead.
- **Added** `GET /api/availability/:providerId/range` (up to 14 days).
- **Rewrote** bookings on PostgreSQL: `POST /api/bookings` (price and address copied in,
  history logged, "booking requested" email queued in the outbox, all in one transaction),
  `GET /api/bookings`, `GET /api/bookings/:id`, and `PUT …/accept | reject | complete | cancel`.
- **Guaranteed** no double booking: the database's exclusion constraint rejects overlaps,
  and the API returns `409 SLOT_UNAVAILABLE`. Tested with three simultaneous requests.
- **Frontend:** the booking window shows the provider's real slots and books the exact time
  the API returned (no time-zone shift); confirmation page shows "declined".
- **Tests:** 18 new integration tests against the real database; Supabase-era booking tests
  removed. Full suite: 194/194.

## [#9] Catalog display fixes — 2026-12-01
- **Fixed** prices ("From $"), durations ("undefined min") and category labels
  ("cleaning Cleaning") after the catalog API moved to PostgreSQL.
- **Added** `frontend/src/lib/catalog.ts` for shared price/duration formatting.
- **Fixed** Browse Services hard-coding `http://localhost:3000`.

## [#8] Frontend login on the new auth — 2026-12-01
- **Replaced** Supabase login in the React app with the new auth API.
- **Moved** the access token from `localStorage` to memory; session restored from the
  httpOnly refresh cookie on reload.
- **Removed** `@supabase/supabase-js` from the frontend.

## [#7] README for the v2 rebuild — 2026-12-01
- **Rewrote** the README: project status, architecture, measured performance, local setup.

## [#6] Own authentication — 2026-12-01
- **Added** register, login, refresh, logout, logout-all with argon2id passwords,
  15-minute JWTs and rotating refresh tokens (reuse of an old token ends the login).
- **Fixed** a security hole: roles were read from data users could edit themselves.
- **Moved** `GET /api/users/me` to PostgreSQL.

## [#5] Graceful shutdown — 2026-12-01
- **Fixed** API instances being force-killed on `docker stop` under load (now ~1 s, exit 0,
  zero failed requests).

## [#4] Catalog API on PostgreSQL + load test — 2026-10-27
- **Moved** categories, services and providers-by-service to PostgreSQL.
- **Added** k6 load test behind nginx: 1,982 req/s at 253 ms p95, 1.65× with 3 instances,
  0 failed requests with an instance killed mid-test.

## [#3] PostgreSQL data layer — 2026-10-27
- **Added** the `pg` connection pool, query helpers and migration runner
  (`npm run db:migrate | db:seed | db:reset`).

## [#2] Docker setup — 2026-10-23
- **Added** `compose.yaml` (Postgres + backend) and a multi-stage backend Dockerfile.
- **Removed** old Docker files and stale notes.

## [#1] Database schema — 2026-10-22
- **Added** the 21-table PostgreSQL schema as migrations, dev seed data and constraint tests.

[#1]: https://github.com/ShriyaSharma1122334455/servicehub-v2/pull/1
[#2]: https://github.com/ShriyaSharma1122334455/servicehub-v2/pull/2
[#3]: https://github.com/ShriyaSharma1122334455/servicehub-v2/pull/3
[#4]: https://github.com/ShriyaSharma1122334455/servicehub-v2/pull/4
[#5]: https://github.com/ShriyaSharma1122334455/servicehub-v2/pull/5
[#6]: https://github.com/ShriyaSharma1122334455/servicehub-v2/pull/6
[#7]: https://github.com/ShriyaSharma1122334455/servicehub-v2/pull/7
[#8]: https://github.com/ShriyaSharma1122334455/servicehub-v2/pull/8
[#9]: https://github.com/ShriyaSharma1122334455/servicehub-v2/pull/9
[#10]: https://github.com/ShriyaSharma1122334455/servicehub-v2/pull/10
[#11]: https://github.com/ShriyaSharma1122334455/servicehub-v2/pull/11
