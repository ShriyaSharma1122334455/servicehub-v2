# Roadmap to the GitHub Microgrant deadline (2026-12-31)

Agreed on 2026-12-09. What the grant needs: a public repo, a **live deployment**, a
2–3 min demo video, a DEV.to post, and LinkedIn/X posts.

**Approach:** grow the system one piece at a time, and add each piece because a problem or a
measurement calls for it, never just to have it on the list. Every step is its own PR:
problem → measurement before → change → measurement after.

## Pending

### Foundations (system design)
- [x] **Redis**: rate limits shared by every instance (each instance counted on its own
      before this), plus a catalog cache. *Done: #12*
- [x] **Queue + worker**: drain the outbox, with retries and a dead-letter queue. *Done: #18
  (Amazon SQS; first job: in-app notifications)*
      (SQS-style; BullMQ/Redis locally)
- [x] **Hardening**: deadlock and serialization retries, idempotency keys, security headers,
      CORS allowlist, error pages *Done: #28*
- [x] **Cleanup**: hide or remove the features still on Supabase (chatbot, complaints, ID
      verification, reminders, password reset, test routes); delete `update-readme.yml`
- [x] **CI**: GitHub Actions running lint and tests on every PR. *Fixed and switched back on
      Dec 19 (#29): SQS tests, Docker images, dependency audit, secret scan, Dependabot*

### Core flow
- [x] **Reviews**: rate a completed booking; the rating shows on the provider. *Done: #14*
- [x] **VDA in Docker**, connected to the backend. *Done: #19 (dev + AWS)*

### Features
- [x] **Search bar + filters**: Postgres full-text + trigram fuzzy matching; filter by price,
      rating, "available today"
- [x] **"Next available"** on provider cards (also replaces the profile's broken
      Availability section, which calls `/api/availability/:id` without a date)
- [x] **Photo-based quote**: VDA analyzes the customer's photos in the background; the provider
      sees the assessment before accepting
- [x] **Live booking timeline**: *On the way* and *In progress* steps, pushed live (Redis
      pub/sub + Server-Sent Events)
- [x] **Book again** *Done: #25*
- [x] **Job details + price estimate**: per-service details (rooms, connections…) as validated
      `jsonb` *Done: #25, with saved addresses*
- [ ] ~~**Provider week calendar**~~ ✂️ Cut on Dec 19: the Dec 22–23 slot goes to edit profile
      and the chatbot (with complaint filing) instead
- [x] **Edit profile** (moved off Supabase) *Done: #26*
- [x] **Chatbot on Gemini, with complaint filing** (replaces the support form, removed in #24)
      *Done: #27*
- [x] **Provider self-serve**: services and prices, weekly hours, time off. Before this, a provider
      who signed up could never be booked; only seeded providers worked. *Done: #41*
- [x] **Admin complaints queue**: filed complaints had nowhere to go. Admins now take them, set
      priority, and resolve or close them with a note the customer sees. *Done: #46*
- [x] **New look + landing page**: shared colours, fonts, logo and top bar on every page. *Done: #47*
- [x] **One free photo check for guests**, with tight limits per visitor and for the whole site. *Done: #48*
- [x] **Photo result and customer dashboard redesigned**, with cancel and rating. *Done: #52*
- [x] **Provider dashboard redesigned**: next job with its action button, requests to accept, earnings
      on top (hidden until tapped). *Done: #54*
- [x] **Services redesigned**, with a photo and rating per service. *Done: #53*
- [x] **Remaining screens redesigned** to match: login, sign up, booking and tracking. *Done: #55*
- [x] **ZIP matching**: pros whose travel distance covers the customer's ZIP, plus demo pros. *Done: #56*
- [x] **Reminders** the day and the hour before, the pro's arrival time, and "Add to calendar". *Done: #58*

### Ship
- [x] **Deployment**: database, Redis, backend, worker, frontend, VDA. *Live Dec 18 on AWS
  (#16, #17); VDA added in #19.*
- [x] **Load test re-run** with Redis before/after numbers, and on the live site. *Done: #59*
- [x] **`docs/system-design.md`**: architecture, how it got here, plus "how it scales". *Done: #60*
- [x] **Polish + demo data**: labelled demo profiles, private sample passwords, honest FAQ. *Done: #56, #57*

### Grant deliverables
- [ ] Demo video (2–3 min)
- [ ] DEV.to post
- [ ] LinkedIn and X posts

## Timeline

| Dates | Work | Notes |
|---|---|---|
| Dec 9–10 | Redis · cleanup · CI | CI first, so it checks every later PR |
| Dec 11 | Reviews | |
| Dec 12–13 | Search bar + filters + "Next available" | Done Dec 15 (#15), 2 days late |
| Dec 14–15 | **First deployment (core)** | Live Dec 18 on AWS (#16, #17), 3 days late |
| Dec 16 | Queue + worker | Done Dec 18 on AWS SQS (#18), 2 days late |
| Dec 17–18 | VDA in Docker + photo-based quote | Both done Dec 18 (#19, #20, #21) |
| Dec 19–20 | Live booking timeline | Done Dec 19 (#22) |
| Dec 21 | Book again + job details / price estimate | Done Dec 19 (#25), with saved addresses |
| Dec 19 | Edit profile | Done Dec 19 (#26). Re-planned Dec 19 to use Dec 19–20 too |
| Dec 20 | Chatbot on Gemini, with complaint filing | Replaces the calendar (cut) |
| Dec 21 | Hardening + security pass | |
| Dec 21 | New look + landing page | Done (#47). Plan below re-agreed Dec 21 |
| Dec 22 | **Deploy 1 to AWS** (SQS, Gemini key, `./deploy.sh`, security headers) · guest photo check | Shriya runs the deploy |
| Dec 23 | Main screens redesigned | |
| Dec 24 | ZIP matching + demo pros | Done Dec 22 (#56), 2 days early |
| Dec 25 | Day off | |
| Dec 23 | Reminders + add to calendar · **Feature freeze** | Done (#58), 3 days early. No new features after this |
| Dec 24 | Load test on AWS + `docs/system-design.md` · fixes | Measures the final code |
| Dec 26 | Final cleanup · click through the live site | |
| Dec 27–28 | Video script and recording | |
| Dec 29 | DEV.to post · repo public | Revoke the old Resend key first |
| Dec 30 | LinkedIn/X posts · **Submit** | |
| Dec 31 | Spare day | |

**If behind, cut in this order:** pro's arrival time → hour-before reminder → ZIP matching.
Deployment, the guest photo check, the video and the posts are fixed.

## Considered and left out (on purpose)

The short version is in the [system design](system-design.md#11-left-out-on-purpose).

| Idea | Why not now | When it would make sense |
|---|---|---|
| Elasticsearch | ~100 services; Postgres full-text + `pg_trgm` covers fuzzy search, and a GIN index is already an inverted index | Millions of documents, or synonyms/relevance tuning beyond Postgres. A stretch goal if ahead of schedule |
| MongoDB for job details | Postgres `jsonb` stores the same shape and keeps booking + details in one ACID transaction | — |
| Cassandra for locations | Even 10k providers at one update/5 s is ~2k writes/s; Redis GEO with a TTL fits "latest position" | Keeping full location history at very high write rates |
| Neo4j for recommendations | "Customers who booked X also booked Y" is one SQL query | Multi-hop graph queries over real user data |
| Sharding | Data fits on one node many times over | Region-based sharding once a single primary can't keep up |
| Partitioning `booking_events` | A few thousand rows | Monthly partitions once the table reaches tens of millions of rows |
| OTP login | Password login already exists; OTP needs an email/SMS provider | Reuse for password reset |
| Chat, GPS map tracking | Biggest features; the live timeline covers most of the "feels alive" effect | After the grant |
