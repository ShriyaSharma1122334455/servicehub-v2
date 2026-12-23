# ServiceHub 🏠

### _The AI-First Home Services Marketplace_

> Take a photo of what's broken, see what it should cost, and book someone to fix it.

> **🚧 v2 rebuild in progress (Dec 2026).** This repository is a production-grade rebuild of the original capstone project: a new PostgreSQL schema, our own authentication, Docker, and load testing. See [Project status](#project-status) for what works today. Built with support from a **GitHub Microgrant**.

---

## 1. The Idea

ServiceHub is a two-sided marketplace that makes hiring a home service professional as trustworthy as it is convenient.

On one side, homeowners who need plumbing, electrical, cleaning, or pest control services can get an AI damage assessment and a price range from a photo, compare providers, and book in minutes. On the other side, service providers get a platform that manages their services, hours and bookings, and helps them build a reputation through reviews.

The core bet is simple: **trust is the product**. People hesitate to hire because they don't know what a job should cost or what happens after they book. ServiceHub answers both: a fair price range up front, and a live timeline until the work is done.

Every homeowner can upload a photo of a broken pipe or exposed wire and get an instant, intelligent recommendation — before they even know what category of service they need.

This is not a directory. This is not a lead generation tool. ServiceHub is an end-to-end platform where the entire journey — from "I have a problem" to "the professional showed up and fixed it" — happens in one place, with AI woven into every critical decision point.

---

## 2. The Problem & How We Solve It

### The Market Problem

The home services industry in the US is a **$600B+ market** with a trust problem at its core.

**For homeowners:**

- Existing platforms (Thumbtack, TaskRabbit, Angi) allow providers to self-register with minimal verification
- There is no standard way to assess home damage before booking — you either call someone to diagnose, or guess
- Payment, communication, and reviews are often fragmented across different tools
- No mutual accountability — the homeowner has no way to verify who is showing up at their door

**For service providers:**

- No unified platform to showcase verified credentials alongside bookings
- Competing on price alone because there is no trust differentiation
- Manual, phone-based booking management
- No structured way to build a digital reputation

### How ServiceHub Solves It

| Problem                 | ServiceHub Solution                                                                   |
| ----------------------- | ------------------------------------------------------------------------------------- |
| Not knowing who to trust | Reviews only from customers with a completed booking                                 |
| No damage assessment    | Computer vision damage analysis — upload a photo, get a service recommendation        |
| Fragmented experience   | End-to-end platform — browse, book, review in one place                               |
| No idea what's happening | Live booking timeline: accepted, on the way, working, done                            |
| Manual booking          | Online booking from the provider's real availability — double bookings are impossible |
| No intelligent guidance | AI chatbot that answers with the user's own role and bookings as context              |

---

## 3. The Team

Built by a team of 5 engineers at NJIT for the Computer Science Capstone Program, Spring 2026.

The original version (Spring 2026) was built by this team. The **v2 rebuild** in this repository (Oct 2026 onward) is led by **Shriya**: database redesign, authentication, Docker, load testing, and moving every feature off Supabase onto PostgreSQL.

---

## Project status

What works on the rebuilt stack today, and what is being moved over.

| Area                                                                                                             | Status                                               |
| ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Database: 21-table PostgreSQL schema, migrations, seed data                                                      | ✅ Done                                              |
| Docker: Postgres + Redis + backend, production image                                                             | ✅ Done                                              |
| Authentication: register, login, refresh, logout (own JWT + sessions)                                            | ✅ Done                                              |
| Frontend login, registration and session restore on the new auth                                                 | ✅ Done                                              |
| Catalog & search: categories, services, providers by service (API + pages)                                       | ✅ Done                                              |
| Availability from working hours, time off and existing bookings                                                  | ✅ Done                                              |
| Booking a slot (no double booking, even under concurrent requests)                                               | ✅ Done                                              |
| Booking status: accept, decline, complete, cancel (API + provider screen)                                        | ✅ Done                                              |
| Customer & provider dashboards                                                                                   | ✅ Done                                              |
| Load testing: k6 + nginx load balancer, failover                                                                 | ✅ Done ([results](loadtest/RESULTS.md))             |
| Redis: rate limits shared by all instances, catalog cache (app keeps working if Redis is down)                   | ✅ Done                                              |
| CI on every PR: lint, tests (Postgres, Redis, SQS), builds, Docker images, dependency audit, secret scan        | ✅ Done                                              |
| Reviews: rate a completed visit, rating on the provider profile, provider replies shown                          | ✅ Done                                              |
| Search: typo-tolerant (full-text + trigram), filters, sorting, "next available" on cards and profiles            | ✅ Done                                              |
| Deployment kit: production rehearsal, AWS setup (EC2 + S3 + CloudFront), backups, [guide](docs/deploy-aws.md)    | ✅ Done                                              |
| Live on AWS: https://dapg4srre2igy.cloudfront.net                                                                | ✅ Done                                              |
| Background jobs: outbox → Amazon SQS (with dead-letter queue) → worker; in-app notifications (bell icon)         | ✅ Done                                              |
| Provider self-serve ("My business"): services and prices, weekly hours, time off, setup checklist               | ✅ Done                                              |
| AI photo assessment (VDA service in Docker, Gemini API; suggests bookable services)                              | ✅ Done                                              |
| Photo on a booking, assessed in the background for the provider                                                  | ✅ Done                                              |
| Live booking timeline: on the way / in progress steps, pushed to open pages (Redis pub/sub + Server-Sent Events) | ✅ Done                                              |
| Job details + price estimate per service, saved addresses, book again                                            | ✅ Done                                              |
| Edit profile (name, phone, birthday; providers: business name, about, experience)                                | ✅ Done                                              |
| Chatbot (with complaint filing)                                                                                  | ✅ Done                                              |
| Admin support queue: work complaints from open to resolved; the customer is notified and the chat knows the outcome | ✅ Done                                              |
| New look across the app and a new landing page (video hero, photo-to-booking walkthrough)                        | ✅ Done                                              |
| Free photo check without an account (one a day per browser, with per-address and whole-site limits)              | ✅ Done                                              |
| Redesigned photo result and customer dashboard (next visit first, cancel, rate, book again)                      | ✅ Done                                              |
| Services page with a photo, price and rating for each service                                                   | ✅ Done                                              |
| Redesigned provider dashboard (next job, requests, hidden earnings, calendar)                                   | ✅ Done                                              |
| Redesigned login, sign up, list of pros, booking form and live visit page                                        | ✅ Done                                              |
| ZIP matching: pros who travel to the customer's ZIP, with distance; labelled demo profiles                       | ✅ Done                                              |
| Hardening: deadlock retries, idempotency keys, security headers (CSP), CORS, request ids, error pages            | ✅ Done                                              |
| Provider week calendar                                                                                           | ✂️ Cut (time)                                        |
| Identity verification, support form, password reset                                                              | ✂️ Removed (out of scope for v2)                     |

Features still on the original Supabase code are switched off: their API answers `501 Not Available` and the UI hides them (switches in [`frontend/src/lib/features.ts`](frontend/src/lib/features.ts)). The single-provider profile and reviews are moved over next. The full plan and timeline to the grant deadline is in [`docs/roadmap.md`](docs/roadmap.md).

---

## 4. System Design

### Architecture

```
                    ┌──────────────────────────────┐
                    │  React + TypeScript (Vite)   │
                    └──────────────┬───────────────┘
                                   │ HTTPS · JSON · Bearer access token
                                   │ + httpOnly refresh-token cookie
                    ┌──────────────▼───────────────┐
                    │  nginx load balancer         │  (multi-instance setups)
                    └──────────────┬───────────────┘
              ┌────────────────────┼────────────────────┐
     ┌────────▼───────┐   ┌────────▼───────┐   ┌────────▼───────┐
     │ Express API    │   │ Express API    │   │ Express API    │  stateless,
     │ (Node 24)      │   │ (Node 24)      │   │ (Node 24)      │  1 CPU each
     └────────┬───────┘   └────────┬───────┘   └────────┬───────┘
              └────────────────────┼────────────────────┘
                                   │ pg connection pool
                    ┌──────────────▼───────────────┐
                    │  PostgreSQL 18               │
                    │  constraints · triggers ·    │
                    │  exclusion constraints       │
                    └──────────────────────────────┘

     Express API ──► Visual Damage Assessment (Python · FastAPI · Gemini vision)
```

### Design decisions

**The database enforces the business rules**, so a bug in the API can't corrupt data:

- **No double booking:** a PostgreSQL _exclusion constraint_ rejects overlapping bookings for the same provider, even under concurrent requests.
- **Valid offers only:** composite foreign keys stop a provider from offering a service outside their own trades.
- **Booking history:** a trigger checks every status change (pending → confirmed → completed …) and writes it to an append-only `booking_events` log.
- **Correct ratings under load:** review triggers update rating totals atomically.
- **Money and time:** prices are integer cents, booking slots are `tstzrange`, statuses are enums.

The full design and the reasoning behind each table are in [`backend/docs/schema-design.md`](backend/docs/schema-design.md).

**Authentication** (no third-party auth provider):

- Passwords are hashed with **argon2id**.
- **15-minute access tokens (JWT)** are verified locally, with no database call per request.
- **30-day refresh tokens** live in an **httpOnly cookie**, are stored only as a hash, and are **rotated on every use**. Reusing an old token is treated as theft and ends that whole login.
- Roles come from the signed token, never from data the client can edit.

**Reliability:**

- API instances are stateless and scale horizontally behind nginx, which retries a request on another instance if one fails.
- **Graceful shutdown** finishes in-flight requests and closes connections in about a second, so instances can be restarted under load without failed requests.
- Every SQL query is parameterized; inputs are validated with zod (unknown fields rejected); page sizes are capped.

### Performance (measured)

k6 load test of the catalog and search API, 200 concurrent users, on one laptop (Ryzen 5 5625U), each API instance limited to 1 CPU:

| Setup                                 | Sustained req/s | p95 latency | Failed requests  |
| ------------------------------------- | --------------- | ----------- | ---------------- |
| 1 instance                            | 1,205           | 220 ms      | 0                |
| 3 instances                           | **1,982**       | **253 ms**  | **0**            |
| 3 → 2 instances (one killed mid-test) | 1,884           | 239 ms      | **0 of 307,645** |

With 3 instances, PostgreSQL became the bottleneck. Method, raw data and analysis are in [`loadtest/RESULTS.md`](loadtest/RESULTS.md).

---

## 5. Tech Stack

| Layer          | Technology                                                | Why                                                                    |
| -------------- | --------------------------------------------------------- | ---------------------------------------------------------------------- |
| Frontend       | React + TypeScript (Vite), Tailwind                       | Type-safe components, fast dev server                                  |
| Backend        | Node.js 24 + Express                                      | Non-blocking I/O for many concurrent requests                          |
| Database       | **PostgreSQL 18** (`pg`)                                  | Relational data, strong constraints, exclusion constraints, `uuidv7()` |
| Migrations     | Plain SQL + own runner (`npm run db:migrate`)             | Schema in git, checksums, one transaction per file                     |
| Auth           | Own JWT (`jose`) + sessions, argon2id (`@node-rs/argon2`) | No vendor lock-in; full control over security                          |
| Validation     | zod                                                       | Strict input schemas                                                   |
| AI services    | Python + FastAPI                                          | Damage assessment (Gemini Flash-Lite via Gemini API)                   |
| Chatbot        | Gemini Flash-Lite, function calling                       | Looks up the user's own data with tools; can't change anything itself  |
| Containers     | Docker, Docker Compose                                    | One command to run everything locally                                  |
| Load balancing | nginx                                                     | Spreads traffic, retries on failure                                    |
| Load testing   | k6                                                        | Scripted, repeatable performance tests with thresholds                 |
| Testing        | Jest + Supertest, SQL constraint tests                    | Unit and real-database integration tests                               |

---

## 6. Running Locally

### Prerequisites

- [Docker Desktop](https://www.docker.com/products/docker-desktop/)
- Node.js 24 (to run backend scripts and tests from your machine)

### 1. Clone

```bash
git clone https://github.com/ShriyaSharma1122334455/servicehub-v2.git
cd servicehub-v2
```

### 2. Configure

```bash
cp backend/.env.example backend/.env
```

At minimum, set `JWT_SECRET` (32+ characters). `DATABASE_URL` already points at the Docker database. The other keys are only needed for the AI features.

For the frontend, create `frontend/.env` with:

```bash
VITE_API_BASE_URL=http://localhost:3000
```

### 3. Start the database and load the schema

```bash
docker compose up -d postgres redis
cd backend
npm install
npm run db:reset
```

`db:reset` runs all migrations and loads sample data: 1 admin, 4 customers and 5 providers. The development password for these accounts is in [`backend/db/README.md`](backend/db/README.md).

### 4. Start the backend

```bash
docker compose up -d --build backend
```

The API is at http://localhost:3000. Check it with `curl http://localhost:3000/api/health`.

### 5. Start the frontend

```bash
cd frontend
npm install
npm run dev
```

The app is at http://localhost:5173.

### Tests

```bash
cd backend
npm test
npm run lint
```

The database integration tests run against the Docker database and are skipped if `DATABASE_URL` isn't set. Some of them check exact numbers from the sample data, so run `npm run db:reset` first if you've been clicking around in the app. Test files run one at a time (`--runInBand`) so they can't interfere with each other. The Redis integration tests need `TEST_REDIS_URL=redis://localhost:6379` (with `docker compose up -d redis`) and are skipped without it.

### Load test

See [`loadtest/README.md`](loadtest/README.md).

### Documentation

| Doc                                                              | What's in it                                      |
| ---------------------------------------------------------------- | ------------------------------------------------- |
| [`backend/docs/schema-design.md`](backend/docs/schema-design.md) | Every table, column and design decision           |
| [`backend/db/README.md`](backend/db/README.md)                   | Migrations, seeds, dev accounts, conventions      |
| [`loadtest/RESULTS.md`](loadtest/RESULTS.md)                     | Load-test method and results                      |
| [`docs/roadmap.md`](docs/roadmap.md)                             | Pending work and timeline to the Dec 31 deadline  |
| [`CHANGELOG.md`](CHANGELOG.md)                                   | Short list of changes, one entry per pull request |
| [`docs/learning-log.md`](docs/learning-log.md)                   | What was built, why, and what was learned         |

---

## 7. Target Audience & What Makes Us Different

### Who This Is For

**Primary — Homeowners & Renters (25–55, US)**
People who own or rent homes and need occasional or regular professional services. They value reliability over price — they've been burned before by an unreliable contractor and they want to know who is showing up at their door.

**Secondary — Independent Service Professionals**
Licensed and independent plumbers, electricians, cleaners, and pest control specialists who want to build a credible online presence and get more customers without depending on word of mouth alone.

### What Makes ServiceHub Stand Out

**1. AI is not a feature — it is the foundation**
The photo assessment is where a job starts: it says what's wrong, what it should cost and which service fixes it. The same assessment goes to the provider with the booking.

**2. No surprises after booking**
Customers see each step live, from accepted to on the way to done, without refreshing the page. Double bookings are impossible: the database itself refuses them.

**3. Damage assessment before booking**
No other home services platform helps the customer figure out what they actually need before they book. We do. Upload a photo, get a recommendation. This reduces wrong bookings, increases satisfaction, and makes the platform genuinely useful even before a booking happens.

**4. Intelligent & Role-Aware Chatbot**
The assistant answers with the signed-in user's real bookings, prices and complaints, which it looks up with tools that only ever read that user's own data. Customers can report a problem in plain words: the assistant drafts the complaint, the customer checks it and presses "File complaint", and gets a reference like CMP-000123 to ask about later. The model can draft but never file, so a confused or tricked model can't act on anyone's behalf. An admin works the complaint in a support queue (urgent first); each status change notifies the customer, and the resolution note is what the assistant tells them when they ask.

**5. One platform, zero fragmentation**
Browse, compare, book, follow the visit and review in one place. (Payment is between the customer and the provider for now.)

---

## Service Categories

| Category        | What's Covered                                                        |
| --------------- | --------------------------------------------------------------------- |
| 🔧 Plumbing     | Leak repair, drain cleaning, pipe installation, water heater service  |
| ⚡ Electrical   | Outlet installation, panel upgrades, wiring repair, lighting fixtures |
| 🧹 Cleaning     | Deep cleaning, move in/out cleaning, regular maintenance              |
| 🐛 Pest Control | Insect removal, rodent control, prevention treatments                 |

---

_ServiceHub — Trust is the product. AI is how we deliver it._
