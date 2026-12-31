# ServiceHub

**Get a clear idea of home repair costs before booking.**

Take a photo of what's broken, see what it should cost, and book a pro who comes to your ZIP code.

**Live: https://dapg4srre2igy.cloudfront.net**

Try ZIP code `10001`. The pros marked "(demo)" are samples, so nobody will come to your home. The businesses under
"Other plumbers nearby" are real.

Built with support from a **GitHub Microgrant**.

![A photo of a dripping tap, with the price range $145 to $315 and what's wrong with it](docs/images/photo-check.jpg)

## What it does

**For customers**
- **Photo check:** AI says what's wrong, gives a price range and suggests the right service. One free check a day without an account
- **Find a pro:** by ZIP code, price, rating or "available today". Search understands typos
- **Real businesses nearby:** the same page also lists businesses from Google Maps, best match first, with a map. They
  aren't on ServiceHub, so customers contact them directly
- **Book a free time:** with a price estimate for the job. Two people can't book the same slot
- **Follow the visit live:** accepted, on the way with an arrival time, working, done
- **Reminders** the day and the hour before, "Add to calendar", reviews and "Book again"
- **Chat assistant** that knows your bookings and can draft a complaint

**For pros**
- Set services, prices, weekly hours, time off and travel distance
- See the customer's photo and the AI's assessment before accepting
- Next job, new requests, earnings and calendar in one place

**For admins:** a queue for complaints, from open to resolved

## How it's built

```mermaid
flowchart LR
    U["Browser<br/>React"] --> CF["CloudFront"]
    CF --> S3["S3<br/>website"]
    CF --> API["API<br/>Node, Express"]
    API --> PG[("PostgreSQL")]
    API --> R[("Redis")]
    API --> VDA["Photo check<br/>Python, Gemini"]
    API --> G["Google Places<br/>businesses nearby"]
    W["Worker"] --> PG
    W <--> SQS["SQS queue"]
    W --> VDA
```

| | |
|---|---|
| **Frontend** | React, TypeScript, Vite, Tailwind |
| **API and worker** | Node.js 24, Express, zod |
| **Data** | PostgreSQL 18, Redis |
| **Background jobs** | Amazon SQS |
| **AI** | Gemini Flash-Lite; the photo service is Python and FastAPI |
| **Maps** | Google Places API and Maps Embed API |
| **Runs on** | Docker on one small AWS server, behind CloudFront |
| **Tests** | Jest, pytest, k6 for load; GitHub Actions on every pull request |

The interesting parts:
- **The database refuses double bookings,** even when two requests arrive at the same moment.
- **A message about a booking can't get lost:** it's saved together with the booking, then sent through a queue.
- **Pressing "Book" twice books once.**
- **The business search is limited to stay free:** 10 searches a day per visitor and 30 for the whole site. Results from
  Google aren't stored.
- **Redis can go down** and the app keeps working, only slower.

**[Read the system design](docs/system-design.md)** for how it all works and why.

## Results

| Test | Result |
|---|---|
| **Live site, 800 people browsing at once** | 389 requests/s, 95% answered within 48 ms, none failed |
| **Adding Redis,** 3 API servers on a laptop | 1,025 → **2,705 requests/s** |
| **Stopping 1 of 3 API servers** during a test | **0** of 307,645 requests failed |
| **Finding pros near a ZIP,** 5,005 pros | 13.5 ms → **1.6 ms** |
| **Search for "available today",** 5,000 pros | 930 ms → **69 ms** |

These cover browsing, not logging in or booking. [How they were measured](loadtest/RESULTS.md).

## From class project to this

The first version was built in spring 2026 by a team of five at NJIT, as a computer science capstone. It started on
MongoDB and moved to Supabase. Creating a booking took 7 trips over the internet, one after another, and two people
could book the same time.

Since October 2026, **Shriya** has rebuilt it: a new PostgreSQL schema, own login, Redis, a queue, AWS, load tests and a
new design. [What was wrong and how each part was fixed](docs/system-design.md#2-how-it-got-here).

## Run it locally

You need [Docker Desktop](https://www.docker.com/products/docker-desktop/) and Node.js 24.

**1. Get the code and the settings**

```bash
git clone https://github.com/ShriyaSharma1122334455/servicehub-v2.git
cd servicehub-v2
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
cp visual-damage-assessment/.env.example visual-damage-assessment/.env
```

In `backend/.env`, set `JWT_SECRET` to 32 or more random characters. The photo check and the chat also need a
[Gemini API key](https://aistudio.google.com/apikey) as `GEMINI_API_KEY`, in both `backend/.env` and
`visual-damage-assessment/.env`. The businesses nearby need [two Google Maps keys](docs/google-places.md). Everything
else works without any keys.

**2. Start the database and fill it**

```bash
docker compose up -d postgres redis sqs
cd backend
npm install
npm run db:reset
npm run demo:add
```

This adds sample accounts and 36 demo pros. The accounts and their password are in
[`backend/db/README.md`](backend/db/README.md).

**3. Start the API, the worker and the photo service**

```bash
docker compose up -d --build backend worker vda
```

Check it at http://localhost:3000/api/health.

**4. Start the website**

```bash
cd ../frontend
npm install
npm run dev
```

Open http://localhost:5173.

### Tests

```bash
cd backend
npm run db:reset
npm test
npm run lint
```

Tests that need the database, Redis or the queue are skipped when their address isn't set. To run all of them, stop the
worker first (`docker compose stop worker`) and set `DATABASE_URL`, `TEST_REDIS_URL=redis://localhost:6379` and
`TEST_SQS_ENDPOINT=http://localhost:9324`.

## Documentation

| | |
|---|---|
| [System design](docs/system-design.md) | How it works, how it got here, how it would scale |
| [Database schema](backend/docs/schema-design.md) | Every table and the reasons behind it |
| [Database guide](backend/db/README.md) | Migrations, sample data, accounts |
| [Load tests](loadtest/RESULTS.md) | Method, results and what they don't cover |
| [Businesses nearby](docs/google-places.md) | Setting up Google's keys and keeping it free |
| [Deploying to AWS](docs/deploy-aws.md) | Step by step, for about $17 a month |
| [Roadmap](docs/roadmap.md) | The plan and what was cut |
| [Changelog](CHANGELOG.md) | Every pull request, in short |
| [Learning log](docs/learning-log.md) | What was built, why, and what I learned |

## License

The code is under the [MIT License](LICENSE): anyone may use, change and share it. The photos and videos come from
[Pexels](https://www.pexels.com/license/) and keep Pexels' own license.
