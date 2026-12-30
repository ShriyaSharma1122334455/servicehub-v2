# System design

How ServiceHub works, how it got here from the first version, and what would change with many more users.

1. [What it has to do](#1-what-it-has-to-do)
2. [How it got here](#2-how-it-got-here)
3. [Architecture today](#3-architecture-today)
4. [What happens when you book](#4-what-happens-when-you-book)
5. [Data model](#5-data-model)
6. [Caching](#6-caching)
7. [What happens when something breaks](#7-what-happens-when-something-breaks)
8. [Security](#8-security)
9. [Measurements](#9-measurements)
10. [Limits, and how it would scale](#10-limits-and-how-it-would-scale)
11. [Left out on purpose](#11-left-out-on-purpose)

## 1. What it has to do

A customer takes a photo of a problem, sees what it should cost, finds a pro who travels to their ZIP code, books a
free time and follows the visit until it's done. A pro sets services, prices and hours, and handles the requests.

| Need | Why it shapes the design |
|---|---|
| **A pro is never booked twice for the same time** | The one mistake that ruins two people's day. It has to hold when two customers press the button at the same moment |
| **A booking is never lost or made twice** | Phones lose signal. People press again |
| **Browsing is fast** | Most requests are reads: services, pros, free times |
| **Slow work doesn't make anyone wait** | An AI photo check takes seconds, sometimes much longer |
| **It costs almost nothing to run** | One small server, not a cluster |

That mix (many reads, few writes, but writes that must be right) is behind most of the choices below.

## 2. How it got here

ServiceHub started as a five-person university project in spring 2026. The features were there, but it was built for a
class demo. The rebuild started in October 2026.

| | Spring 2026, first | Spring 2026, later | Now |
|---|---|---|---|
| **Data** | MongoDB | PostgreSQL hosted by Supabase | Our own PostgreSQL, new schema |
| **Login** | Supabase, copied into MongoDB | Supabase | Our own |
| **Rules checked by** | Little checking | Code in the API | The database |
| **Slow work** | Inside the request | Inside the request | Queue and worker |
| **Shared state** | – | Each server's own memory | Redis |

### MongoDB → Supabase (April 2026)

Bookings, pros, services and reviews all point at each other, which is what a relational database is for. In MongoDB,
those links were only ids that nothing checked, and a booking's
price was whatever the browser sent. There was a second problem: accounts lived in Supabase and profiles in
MongoDB, so every new user had to be **copied from one to the other**. If a copy failed, someone could log in but had
no profile.

Moving everything to Supabase fixed the copying. But the checks stayed in the API, and every query now went over the
internet.

### What was wrong with the Supabase version

**Speed**

| Problem | What it meant |
|---|---|
| **Every query was a trip over the internet, one after another** | Creating a booking took **7 trips in a row**: check the login, look for a conflict, load the pro, the user, the service and the offer, then save. Accepting took 5, a review 6 |
| **Every request asked Supabase who you were** | One trip before any work started, and nobody could do anything if Supabase was slow |
| **Counting was done in JavaScript** | The dashboard downloaded every booking to count them. A new review downloaded every rating to work out the average |
| **Lists had no limit** | A pro's bookings were loaded all at once, however many there were |
| **Nothing was cached** | The list of services hardly changes, but was fetched again for every visitor |
| **The photo check ran inside the request** | The customer waited for the AI, up to 75 s when we timed that model later |

**Correctness**

| Problem | What could happen |
|---|---|
| **"Is it free?" and "save it" were separate steps** | Two people asking at the same moment both got "yes" |
| **Only the exact start time was compared** | With a two-hour job at 9:00, the code still allowed another at 10:00 |
| **Free times were stored as rows** | They went out of date, and a booking didn't have to match one |
| **Visits were marked done when they were due to start** | A timer completed them, whether or not anyone had come |
| **Sent reminders were remembered in memory** | A restart, or a second server, would send them again |

**Security and running it**

| Problem | What could happen |
|---|---|
| **Your role came from data you could edit yourself** | A customer could make themselves an admin |
| **Login limits were counted per server** | Three servers would allow three times the attempts |
| **The health check always said "healthy"** | Even with the database down |
| **The table definitions weren't in the code** | They existed only in Supabase's dashboard. When that project was deleted, so was the schema |

> **There are no speed numbers for this version.** It was never load tested, and its database no longer exists. The
> problems above come from reading its code. The before-and-after numbers in the next part are all from the rebuild.

### The rebuild, one problem at a time

Each step was its own pull request: find the problem, measure it if possible, fix it, measure again.

| Step | Problem | What changed | Result |
|---|---|---|---|
| **New schema** | Rules lived in code, so a bug or two requests at once could break them | PostgreSQL enforces them itself | Of three people booking one slot at the same moment, one gets it (tested) |
| **Own login** | A trip to Supabase on every request; editable roles | Signed tokens that the API checks itself | No lookup to know who you are |
| **Load test** | Nobody knew the limit | k6, 200 users, 5,005 pros | One server: 1,205 requests/s. Three: 1,982. **The database had become the limit** |
| **Redis** | The same lists were read over and over | Cached for 30 s to 10 min; limits shared by all servers | **2.1x** the throughput with one server, **2.6x** with three |
| **Search** | "Available today" worked out free times for thousands of offers | Ask the cheap question first | **930 ms → 69 ms** |
| **Queue** | Slow or failing side jobs could hold up a request | A worker does them in the background | A photo upload is answered in 0.05 s |
| **AI model** | Up to 75 s, and often "busy" | Timed three models, switched, kept a backup | 5–13 s, and 5 of 5 worked |
| **Live updates** | You had to reload to see changes | The server pushes them | On screen in 0.5–1 s |
| **ZIP matching** | The distance to every pro was worked out each time | An index finds the likely few first | **13.5 ms → 1.6 ms** on average |

The order mattered. Redis came after the load test, because that's what showed the database was the limit. It also moved
the limit: with Redis, PostgreSQL is almost idle and the API is what's busy, and more API servers fix that.

More about each step is in the [learning log](learning-log.md).

## 3. Architecture today

```mermaid
flowchart TB
    U["Browser"] -->|HTTPS| CF["CloudFront + firewall"]
    CF -->|"the website"| S3["S3: website files"]
    CF -->|"/api"| API

    subgraph EC2["One small server (EC2, 2 CPU, 2 GB)"]
        API["API<br/>Node, Express"]
        W["Worker<br/>background jobs"]
        VDA["Photo check<br/>Python, FastAPI"]
        PG[("PostgreSQL")]
        R[("Redis")]
        API --> PG
        API --> R
        API --> VDA
        W --> PG
        W --> R
        W --> VDA
    end

    W <--> SQS["SQS queue<br/>+ dead-letter queue"]
    API --> G["Gemini AI"]
    API --> P["Google Places<br/>businesses nearby"]
    W --> G
    VDA --> G
    PG -->|"backup"| B["S3: backups, 14 days"]
```

| Part | Job | Why this one |
|---|---|---|
| **CloudFront** | One HTTPS address for the website and the API | Free HTTPS, and one address means the login cookie isn't blocked as third-party |
| **API** | All requests | Keeps nothing in memory that matters, so more copies can be added |
| **PostgreSQL** | The truth | Relations, transactions, and rules the API can't get around |
| **Redis** | Cache, rate limits, live updates | Everything in it can be lost without harm |
| **SQS** | Holds background jobs until they succeed | Nothing to run, free at this size, retries built in |
| **Worker** | Notifications, photo checks, reminders | A slow job can't slow down a request |
| **Photo check** | Turns a photo into a description, a price range and advice | Separate because it's Python. Only our own services can reach it |

It costs about $17 a month, currently paid by AWS credits. Setup is in the [deploy guide](deploy-aws.md).

## 4. What happens when you book

```mermaid
sequenceDiagram
    participant C as Customer
    participant A as API
    participant D as PostgreSQL
    participant W as Worker
    participant Q as SQS
    participant P as Pro

    C->>A: Book Tuesday 9:00 (with a one-time key)
    A->>D: BEGIN
    A->>D: Seen this key before?
    A->>D: Offer, working hours, travel distance
    A->>D: Save the booking
    Note over D: Overlap? Refused by the database.<br/>Triggers write the history and<br/>a message to the outbox.
    A->>D: COMMIT
    A-->>C: Booked
    W->>D: Any new messages?
    W->>Q: Send
    Q->>W: Deliver
    W->>D: Save the notification
    W-->>P: "New booking request" (via Redis and the API)
```

On a laptop the customer's part takes about 30 ms (median of 18 bookings, one at a time). Four ideas make it safe:

**The database refuses double bookings.** An *exclusion constraint* says that two active bookings of one pro can't overlap
in time. The API also checks first, but only to give a clear message. The constraint is the guarantee.

**Pressing twice books once.** The browser sends a random key with each booking. The key and the answer are saved in the
same transaction, so a repeat gets the first answer back.

**The message can't get lost (outbox pattern).** Saving a booking and sending a message are two systems, and a crash
between them would lose one. So the message is first saved as a row *in the same transaction*, and the worker sends it on.

**Doing a job twice is harmless.** SQS promises "at least once", so sometimes twice. Each notification has a unique key,
and the second one is ignored. A job that fails 5 times goes to a separate queue for a person to look at.

## 5. Data model

The main tables (26 in total). Every column and the reasons are in the [schema design](../backend/docs/schema-design.md).

```mermaid
erDiagram
    users ||--o| providers : "can be"
    users ||--o{ addresses : saves
    categories ||--o{ services : groups
    providers ||--o{ provider_services : offers
    services ||--o{ provider_services : "offered as"
    providers ||--o{ provider_working_hours : works
    providers ||--o{ provider_time_off : takes
    users ||--o{ bookings : makes
    provider_services ||--o{ bookings : "booked as"
    bookings ||--o{ booking_events : history
    bookings ||--o| reviews : gets
    bookings |o--o| damage_assessments : "photo check"
    users ||--o{ notifications : receives
```

- **Free times aren't stored.** They're working hours minus time off minus bookings, worked out when asked. Nothing can
  go out of date.
- **Price and address are copied into the booking.** A pro raising prices doesn't change what was agreed.
- **History can only be added to.** A trigger writes each status change, and also refuses impossible ones, such as
  "done" before "accepted".
- **Money is in whole cents, and times are exact moments.** Working hours are in the pro's own time zone.
- **ZIP codes are only a map.** Each pro has a home ZIP and a distance. Nothing is stored per ZIP.

Four tables are prepared but not used by the app yet: `payments`, `stripe_events`, `verifications` and `auth_tokens`.

## 6. Caching

On a miss, the API reads PostgreSQL and keeps the answer in Redis for a while.

| What | Kept for | Cleared early when |
|---|---|---|
| Categories | 10 min | a pro changes their services or hours |
| Services | 60 s | same |
| Pros, with their next free time | 30 s | same, or a new review |
| Search results | 30 s | same, or a new review |
| Reviews of a service | 60 s | a new review |

**Never cached:** bookings, dashboards, anything personal, and the free times you choose from when booking.

**The price is slightly old lists.** A card can say "next free: 9:00" for up to 30 seconds after someone took it.
Booking checks again, so the worst case is "that time was just taken".

## 7. What happens when something breaks

| If this fails | Then |
|---|---|
| **Redis** | Lists come from PostgreSQL, so slower. Rate limits are counted per server. The bell still checks every 30 s, but pages stop updating by themselves |
| **SQS** | Bookings work. Messages wait in the outbox and are tried again, waiting longer each time |
| **Worker** | Bookings work. Notifications and photo checks wait until it's back |
| **Gemini** | A second model is tried, then a clear message. A photo on a booking is tried again later |
| **Google Places**, or today's searches are used up | Only the list of other businesses is missing. The map above it is separate and stays. Booking isn't affected |
| **One of several API servers** | The load balancer uses the others: 0 of 307,645 requests failed when one was stopped during a test |
| **PostgreSQL** | The app is down, and the health check says so |
| **The whole server** | The app is down. It has to be rebuilt from the code and the last backup |

The last two are the price of running on one server. Section 10 says what fixes them.

Restarts are clean: the API finishes what it's doing, closes in about a second, and no requests failed in tests with a
load balancer. The live site has only one API, so a deploy does interrupt it briefly.

## 8. Security

- **Passwords** are hashed with argon2id.
- **Two tokens:** one lasting 15 minutes that the API can check alone, and one lasting 30 days in a cookie that scripts
  can't read. The second is replaced at every use. If an old one shows up, it was copied, and that login is ended.
- **Your role comes from the signed token,** never from anything you can edit.
- **SQL injection:** values are always sent separately from the SQL, and input is checked before that.
- **Privacy:** a pro sees only the area until they accept, then the street. Photos are redrawn in the browser before
  upload, which removes the hidden location phones add.
- **The AI can't act.** The chat assistant only looks up your own data and drafts complaints. A person presses "File".
- **Limits** on login, search, bookings, chat and photo checks. Free photo checks without an account also have a daily
  maximum for the whole site, which caps the AI cost. The search for businesses nearby has the same kind of limits, plus
  a daily quota at Google.
- **The server** accepts web traffic only from CloudFront and has no SSH port. The database isn't reachable from outside.

## 9. Measurements

Full method, raw files and caveats are in the [load test results](../loadtest/RESULTS.md).

**The live site:** 800 people browsing at once, 389 requests/s, half answered within 26 ms and 95% within 48 ms. None
failed. 800 was the highest step, so the real limit is unknown. The live database is small: about 40 pros.

**With and without Redis** (laptop, 200 users without pauses, 5,041 pros, one run each):

| API servers | Without Redis | With Redis |
|---|---|---|
| 1 | 580 requests/s, p95 537 ms | **1,244 requests/s**, p95 246 ms |
| 3 | 1,025 requests/s, p95 527 ms | **2,705 requests/s**, p95 202 ms |

*p95: 95% of requests were at least this fast.* These can't be compared with the October numbers in section 2, because
the list of pros has since started to show each pro's next free time, which is more work.

**Not measured under load:** login, booking, search, and photo checks.

## 10. Limits, and how it would scale

A rough sum first. 10,000 visits a day with 20 requests each is about 2 requests a second on average, and perhaps 25 at
the busiest moment. The live site has served 389. **So the first reason to grow isn't speed, but that everything is on
one server.**

| Step | When | Change | What it fixes |
|---|---|---|---|
| **1** | Before real customers depend on it | PostgreSQL on Amazon RDS with a standby; photos from the database to S3 | A dead server no longer means lost data. Photos (up to 5 MB each) stop filling the 20 GB disk |
| **2** | An outage becomes expensive, or the API is always busy | Two or more API servers behind a load balancer; Redis on ElastiCache | One can fail or be updated without anyone noticing |
| **3** | Jobs start to wait | More workers | They already share the queue safely |
| **4** | PostgreSQL is busy again despite the cache | A read-only copy for lists and search; a connection pooler | Reads move away from bookings |
| **5** | Tens of millions of history rows | Split that table by month | Old data stops slowing down new |
| **6** | One database can't keep up with writes | Split by region | A booking in Newark never needs data from Seattle |

Steps 1–3 need new servers and settings, plus one file changed for photos. The API already keeps no important state of
its own, and the tests above ran with three.

**Known weak spots today**
- Backups are nightly, so up to a day of data could be lost.
- Reminders and notifications are only in the app, not by email or text.
- Payment is between the customer and the pro. ServiceHub doesn't handle money.
- Pros aren't identity-checked, and most on the live site are samples, marked "(demo)".
- There's no monitoring beyond the health check, logs and AWS's own graphs.

## 11. Left out on purpose

| Idea | Why not | When it would make sense |
|---|---|---|
| **MongoDB** | We came from there. PostgreSQL's `jsonb` holds the flexible parts (job details) in the same transaction | – |
| **Elasticsearch** | PostgreSQL handles typos and ranking; a misspelled name is found among 5,005 pros in 0.35 ms | Millions of listings, or synonyms |
| **Cassandra** | Made for huge numbers of writes. We have few | Storing every pro's location every few seconds |
| **Neo4j** | "People who booked this also booked" is one SQL query | Questions across many links, on real data |
| **Kafka** | One kind of reader, few messages. SQS has nothing to run | Many teams reading and replaying the same events |
| **WebSockets** | Only the server needs to push, and Server-Sent Events do that over plain HTTP | Chat between customer and pro |
| **Microservices** | One team and one database. Only the photo check is separate, because it's Python | Several teams releasing on their own |
| **Kubernetes** | One server | Many services on many servers |
