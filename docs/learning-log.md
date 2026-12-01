# ServiceHub rebuild — learning log

A running record of what was built, why, and what was learned along the way. Newest
entries at the bottom. Each entry links to the PR with the full change.

---

## Recap: Oct–Nov 2026 (PRs #1–#4)

**Database schema (PR #1).** Designed 21 PostgreSQL tables from scratch, replacing a
schema that only existed in a (deleted) Supabase dashboard. Key ideas:
- UUID primary keys, never email: emails change and spread personal data through
  foreign keys. Fixed lookup tables (categories, services) use hand-assigned small IDs.
- Normalisation: a provider can have many trades, so trades live in a link table
  (`provider_categories`) instead of a list in one column.
- Let the database enforce rules: composite foreign keys stop a provider offering a
  service outside their trade; an **exclusion constraint** makes double-booking
  impossible; triggers log every booking status change and keep ratings correct.
- Money as integer cents, times as `timestamptz`, statuses as enums.

**Docker (PR #2).** One `Dockerfile` per service, one `compose.yaml` at the root.
- `.dockerignore` must start with a dot, or Docker ignores it — the old one didn't, so
  `.env` (all the API keys) was being copied into images.
- Multi-stage builds: a dev image with hot reload, and a small production image that
  runs as a non-root user.
- Containers reach each other by service name (`postgres:5432`), not `localhost`.

**Database layer (PR #3).** `pg` connection pool, parameterized queries (the real
SQL-injection protection), a migration runner that tracks applied files with checksums,
and a health check that returns 503 when the database is down.

**Load test (PR #4).** k6 against the production image behind nginx: 1,982 req/s at
253 ms p95 with 200 users, 1.65x with 3 instances vs 1, zero failures when an instance
was killed. Lessons: `docker compose run` without `--no-deps` silently scaled the API
back to 1 instance; with 3 instances the database became the bottleneck.

---

## 2026-12-01 — Graceful shutdown (branch `fix/quick-fixes`)

**Problem.** When an API container was stopped during the load test, it was
force-killed (exit code 137) instead of shutting down cleanly. In production that can
cut requests off halfway.

**Investigation — three causes, found one after another:**

1. **The shutdown waited forever under load.** `server.close()` only calls back once
   *every* open connection has closed. nginx keeps up to 64 keep-alive connections per
   instance and keeps sending requests over them, so they never went idle.
2. **Docker only waited 1 second.** `docker inspect … {{.Config.StopTimeout}}` showed
   `1`: Docker sent SIGTERM, then SIGKILL one second later, so even a correct shutdown
   had no time. With no load the shutdown finished in time, which hid this.
3. **nginx gave up on the healthy instance too.** With `max_fails=1`, one error on the
   remaining instance during the shutdown marked it dead for 5 s. With the other one
   stopping, nginx had *no* live servers → 1,680 failed requests in one run
   (`no live upstreams` in the nginx log).

**Fixes:**

| Where | Change | Why |
|---|---|---|
| `src/server.js` | Once shutdown starts, responses send `Connection: close` | nginx closes that connection and opens the next one to a healthy instance |
| `src/server.js` | `server.closeIdleConnections()` immediately and every 250 ms | requests that started *before* shutdown leave idle connections behind; otherwise they wait for the 5 s keep-alive timeout |
| `src/server.js` | 8 s safety timer → `closeAllConnections()` + exit 1 | never rely on Docker's kill; exit code 1 flags "not clean" in logs |
| `src/server.js` | `/api/health` returns 503 while shutting down | anything health-checking the instance stops sending it traffic |
| `compose.yaml` | `stop_grace_period: 15s` | give the app longer than its own 8 s timer |
| `loadtest/nginx.conf` | `max_fails=3 fail_timeout=2s` | one hiccup can't take a healthy instance out of rotation |

**Result** (2 instances under load, one stopped mid-test, run twice): stop time
**10 s → ~1 s**, exit code **137 → 0**, `Shutdown complete` logged, **0 failed requests**.

**Concepts worth remembering:**
- **SIGTERM vs SIGKILL:** SIGTERM asks a process to stop (it can clean up); SIGKILL
  ends it immediately. `docker stop` sends SIGTERM, waits the grace period, then SIGKILL.
  Exit code `137` = 128 + 9 = killed by SIGKILL.
- **Keep-alive:** HTTP connections are reused for many requests to avoid reconnecting.
  Great for speed, but a server can't just "finish" while clients keep reusing them.
- **`.unref()` on a timer:** the timer won't keep Node running on its own.
- **Debugging approach:** test without load first (it worked → the code path is fine),
  then compare under load, then read the evidence (`docker inspect`, timestamps in
  `docker logs -t`, nginx error log) instead of guessing.

**Commands used:**
```powershell
Measure-Command { docker stop servicehub-api-2 }                 # how long the stop took
docker inspect servicehub-api-2 --format "{{.State.ExitCode}}"   # 0 = clean, 137 = killed
docker inspect servicehub-api-2 --format "{{.Config.StopTimeout}}"
docker logs -t servicehub-api-2                                  # -t adds timestamps
docker logs servicehub-lb                                        # nginx errors
```

---

## 2026-12-01 — Our own authentication (branch `feat/auth`)

**Problem.** Login, registration and every protected route depended on Supabase Auth,
and that project no longer exists. The old middleware also read the user's role from
Supabase `user_metadata`, which **users can edit themselves** — a customer could have
made themselves an admin.

**What was built:**

| Piece | File | What it does |
|---|---|---|
| Passwords | `src/auth/passwords.js` | argon2id hashing (19 MiB memory, 2 passes); a dummy verify when the email doesn't exist |
| Access tokens | `src/auth/tokens.js` | 15-minute JWTs signed with `JWT_SECRET` (HS256, issuer + audience checked) |
| Refresh tokens | `src/auth/tokens.js`, `src/auth/sessions.js` | random 32-byte tokens in an httpOnly cookie; only their SHA-256 hash is stored in `sessions` |
| Endpoints | `src/controllers/authController.js` | `register`, `login`, `refresh`, `logout`, `logout-all` |
| Middleware | `src/middleware/authMiddleware.js` | verifies the JWT locally (no DB call); role comes from the signed token |
| Validation | zod `strictObject` schemas | rejects bad input and unknown fields (`role: "admin"` can't be smuggled in) |
| Profile | `GET /api/users/me` | moved to PostgreSQL, same response shape as before |

**How login works now:**
1. `POST /api/auth/login` → password checked with argon2 → a `sessions` row is created.
2. Response: an **access token** (in the JSON, kept in memory by the frontend) and a
   **refresh token** (in an httpOnly cookie the page's JavaScript can't read).
3. Every API call sends `Authorization: Bearer <access token>`.
4. After 15 minutes the API answers `401` with `code: TOKEN_EXPIRED`; the frontend
   calls `POST /api/auth/refresh` (the cookie is sent automatically) and retries.

**Concepts worth remembering:**
- **Why two tokens?** Access tokens are checked without a database call (fast, scales),
  but can't be revoked — so they're short-lived. Refresh tokens live in the database,
  so they *can* be revoked (logout), and are only sent to `/api/auth`.
- **Refresh-token rotation + reuse detection:** every refresh replaces the token. If an
  old, already-replaced token shows up again, someone copied it — so every session from
  that login (same `family_id`) is revoked.
- **Hash passwords slowly, tokens quickly:** passwords are guessable, so argon2 makes each
  guess expensive. Refresh tokens are 32 random bytes — unguessable — so SHA-256 is enough.
- **Same error for "no such email" and "wrong password"**, plus the dummy verify so both
  take the same time: otherwise the login form tells attackers which emails exist.
- **httpOnly + SameSite cookies:** httpOnly blocks JavaScript (XSS) from reading the
  token; SameSite controls cross-site sending. Production uses `SameSite=None; Secure`
  because the frontend and API will be on different domains.
- **Never trust client-editable data for permissions** — that was the `user_metadata` bug.

**Testing:**
- `authMiddleware.test.js`: real signed tokens — expired, tampered (role changed after
  signing), wrong secret, wrong issuer, role checks, guest access.
- `authFlow.integration.test.js` (real Postgres): register → `/me` → duplicate email in
  another case (409) → `role: admin` rejected → provider registration with trades →
  identical errors for wrong password vs unknown email → refresh rotation → **stolen token
  reuse revokes the whole login** → logout → logout-all.
- Manual check in Docker with `curl`: login as a seeded user, `/me`, refresh using only
  the cookie, logout.

**Known limitation:** two browser tabs refreshing with the same token at the same moment
look like token reuse and log the user out. The usual fix is a short grace period; worth
adding if it shows up in practice.

**Dev accounts:** all seeded users share one development password, documented in
`backend/db/README.md`.
