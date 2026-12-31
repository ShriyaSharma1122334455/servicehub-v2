# Changelog

One entry per pull request, newest first. The detailed "what, why and what I
learned" for each is in [`docs/learning-log.md`](docs/learning-log.md).

## [#72] A preview when the link is shared — 2026-12-30
- **Sharing the live link** on LinkedIn, X or in a chat now shows a picture, a title and a short description.

## [#71] MIT license — 2026-12-30
- **The code is now open source** under the MIT License. The photos and videos keep Pexels' own license.

## [#70] README for the public repo — 2026-12-30
- **A picture of the photo check** at the top, and a ZIP code to try.
- **Businesses nearby** added to the README and the system design: what they are, how they stay free, and what happens when
  Google doesn't answer.

## [#69] The note a pro gets after a photo check — 2026-12-30
- **Price advice for customers no longer reaches the pro.** Booking from a photo check filled the notes with everything
  the AI wrote, including "Suggested offer" and "target settlement".
- **The note is now short:** the customer's own words, then what the AI saw in the photo.
- **Always within the 1,000 character limit** for notes, so a long answer can't block a booking.

## [#64] Real businesses nearby: fixes after trying real keys — 2026-12-24 (into `v.3`)
- **The map opens on the customer's ZIP.** Google chose the place and zoom itself: too far out for plumbers, and near the
  Pennsylvania border for pest control in Brooklyn.
- **Businesses without an address** now say "Ask if they come to your ZIP" instead of "Distance not listed".
- **Key setup guide** follows the screens Google shows today.

## [#63] Real businesses nearby: the page — 2026-12-24 (into `v.3`)
- **A switch on every service page:** "Book on ServiceHub" or "Other plumbers nearby" (from Google Maps). The photo check
  leads there too.
- **Other businesses** show their Google rating, distance, a short reason, a call button and a website link.
- **A map above the list,** inside the page. "Show on map" on a business shows only that one. Free, with its own key
  ([setup](docs/google-places.md#the-map)). It also works when today's searches are used up.
- **No pro in your ZIP?** The page now offers the other businesses instead of a dead end.
- **No map key:** when the list can't be shown, a button opens the same search on Google Maps.
- **FAQ:** who these businesses are.

## [#62] Real businesses nearby: the API — 2026-12-24 (into `v.3`)
- **`GET /api/nearby/:serviceId?zip=`** lists real businesses from Google Maps, best match first: rating, number of
  reviews, distance, phone, website and a short reason.
- **Made to stay free:** 10 searches a day per visitor, 30 for the whole site, and a daily quota at Google itself.
- **Nothing from Google is stored,** and the key never reaches the browser.
- **Off without a key** (`GOOGLE_PLACES_API_KEY`). Setup: [`docs/google-places.md`](docs/google-places.md).
- **No page uses it yet.** The switch between ServiceHub pros and other businesses comes in the next pull request.

## [#61] Final cleanup — 2026-12-23
- **No real keys or private files in this repo's history.** All 1,278 text files ever committed to it were checked.
- **Unused code removed:** frontend types from the first version, an emoji list, an error helper and two logos.
- **The browser tab** now says "know home repair costs before booking", like the front page.
- **Old text fixed** in the roadmap, the deploy guide and the photo service's README.

## [#60] System design document, shorter README — 2026-12-23
- **[System design](docs/system-design.md):** what was slow or wrong in the first version, how each part was fixed, how it
  works now, what happens when something fails, and what would change with more users.
- **README cut from 324 to 155 lines.** Claims about the market and competitors that we can't back up are gone, and so is
  the long status table. Setup now includes the worker, the queue, the photo service and the demo pros.

## [#59] Load tests: Redis before and after, and the live site — 2026-12-23
- **Redis more than doubles the throughput** (laptop, 5,041 pros): 580 → 1,244 requests/s with one API instance,
  1,025 → 2,705 with three. No failed requests.
- **The live site served 800 visitors at once** at 389 requests/s, p95 48 ms, no failed requests. Its limit wasn't found.
- **New `visitors.js`:** browses like a person, climbs in steps, and stops itself if the site struggles.
- [Results and what they don't cover](loadtest/RESULTS.md).

## [#58] Reminders, arrival time and "Add to calendar" — 2026-12-23
- **Reminders in the bell** the day before and an hour before an accepted visit, for the customer and the pro.
  One of each, even with several workers. Cancelled visits send nothing. No emails or texts.
- **"I'm on my way" asks how long:** 10, 20 or 30 minutes, or not sure. The customer then sees
  "Pat arrives around 2:20 pm".
- **"Add to calendar"** on an accepted visit, for both sides: Google Calendar, or a file for Apple and Outlook
  with its own alert an hour before.
- **The bell's list** was cut off on phones; fixed.
- **The landing page and FAQ** now mention reminders. The assistant knows about them too, and no longer says
  pros are checked by ServiceHub.
- **API:** `PUT /api/bookings/:id/on-the-way` takes an optional `eta_minutes`; bookings have `arrives_at`.
- **Database:** migration 0015.

## [#57] Cleanup before going public — 2026-12-22
- **Removed the last Supabase code:** the old client, the switched-off create/edit/delete-service code, the
  email service, two unused components and the `@supabase/supabase-js` and `nodemailer` packages.
- **Switched-off endpoints are gone.** They answered 501 "not available"; now they're a plain 404.
- **The FAQ tells the truth.** It promised background checks, Stripe payments, refunds, a 15% commission and
  nationwide cover. None of that exists in v2.
- **`npm run demo:secure`:** new private passwords for the sample accounts on a public site, ends their open
  logins, and marks the sample pros "(demo)".
- **API documentation rewritten** for the current API, and the deploy guide no longer loads the dev seed.

## [#56] Pros near your ZIP code — 2026-12-22
- **"Where do you need help?"** The photo result and every service page ask for a ZIP, then show only
  the pros who travel there, with their own price and distance. The ZIP is remembered in the browser.
- **Nobody there yet?** "We're not in 90001 yet", with the closest ZIP that works. A ZIP that isn't on
  the map (PO boxes, single buildings) asks for one close by.
- **Search** has a "Near ZIP" filter.
- **Pros set where they work:** new "Where you work" tab in My business (ZIP and miles), and a third step
  in the setup checklist. **A pro without a ZIP isn't shown in ZIP results.**
- **Requests show the distance** ("11 miles away"), measured between ZIP codes, never to the door.
- **Bookings outside a pro's area are refused** with a clear message.
- **36 demo profiles** around Newark and Jersey City: `npm run demo:add` / `demo:remove`. Marked "(demo)"
  everywhere, no reviews, nobody can log in as them, and the booking form says nobody will come.
- **Database:** 33,791 ZIP codes from the US Census Bureau (migrations 0013 and 0014).
- **API:** `GET /api/providers/by-service/:id?zip=`, `GET /api/search?zip=`, `PUT /api/providers/me/area`.

## [#55] Login, sign up, booking and tracking redesigned — 2026-12-22
- **Login:** just email and password. The "User / Provider / Admin" picker is gone; the server knows.
- **Sign up asks only for what we save.** Before, it asked for a date of birth and a full home
  address and threw them away. Pros get a short second step for their business and trades.
- **List of pros:** one row each with price, rating and next free time, best rated first.
- **Booking form:** shows only days and times the pro is really free, and the price stays in view
  with "How we got this price". It says what's missing instead of a greyed-out button.
- **Fixed: made-up times.** If a pro's free times failed to load, the old form offered invented
  9-to-5 slots. Now it says so and offers "Try again".
- **Visit page:** same look as the dashboard, updates live, and lets you rate or book again at the end.
- **Fixed: being logged out with several tabs open.** Tabs that renewed the login at the same moment
  looked like a stolen login to the server. They now take turns.
- **A busy server no longer logs you out.** Only a real "login expired" answer does.
- **Tablets:** the top bar uses the menu button below 1024 px, so nothing wraps or gets cut off.
- **`GET /api/bookings`** also returns the pro's `full_name` and the service's `category_slug`.

## [#54] Provider dashboard redesigned — 2026-12-22
- **Privacy fix:** a provider now sees only the city and ZIP of a request. The API sends the street
  address once they accept. Before, it was in every request, including ones they declined.
- **Next job first,** with one button that changes: "I'm on my way", "Start job", "Mark as done". The
  first one appears only on the day of the job, because the customer is told right away.
- **"Open in Maps"** for the job's address, and the customer's own photo when they sent one.
- **Earnings on top,** hidden as `****` until "Show" is tapped: total, this week, jobs done, rating.
  They add up finished jobs; ServiceHub doesn't handle payments.
- **New requests** can be accepted or declined right there, with the customer's words and photo.
- **Next 7 days,** with free days and days off, and a full month calendar.
- **"Finish setup" checklist** for new providers who can't be booked yet.
- **`GET /api/dashboard/provider`** also returns `week_earnings`, `rating_count` and, per booking,
  `area`, `address`, `notes`, `has_photo`, `duration_minutes` and the service's slugs.
- **Landing page:** new headline.

## [#53] A photo for every service — 2026-12-22
- **Services page redesigned:** each service shows its name, rating, "From" price and time on the
  left, and its own photo with a "See pros" button on the right. Services are grouped by type.
- **Search results and the landing page's category pop-up** use the same row.
- **Seven new photos** (Pexels, free to use), so all 14 services have their own.
- **`GET /api/services` returns `rating_avg` and `rating_count`** from real reviews. A service
  nobody has reviewed shows no stars.
- **Guests can look at pros from the pop-up.** It used to send them to log in first. Booking still
  needs an account.
- **A service nobody offers yet** says "No pros yet" and has no button, instead of leading to an
  empty page.
- **Fixed:** the top bar no longer makes the page scroll sideways on the smallest phones.
- **Removed:** the "Verified" label in search results, since v2 doesn't check identities.

## [#52] Photo result and customer dashboard redesigned — 2026-12-22
- **Photo check:** your photo stays on screen with the price on the logo's hanging tag. A short
  headline says what's wrong, then what to do now, then one button: "See who can fix it". The
  reasons for the price and other matching jobs are folded away.
- **The AI returns a short title** (`title`, optional) and writes in plainer words. If it gives no
  price, the page says "Ask a pro" instead of showing a made-up range.
- **Dashboard:** the next visit comes first (who, when, where, cost, progress) and changes live. Then
  later visits, the photo check, a star rating and "Book again" with pictures.
- **New: customers can cancel a visit** until the provider sets out, from the dashboard or the
  booking page. The API could already do it, but there was no button.
- **New: rate a visit from the dashboard**, instead of finding the provider's profile first.
- **Removed from the dashboard:** the "Warning timeframe" setting (it did nothing), the policy box
  (it promised fees that don't exist) and the row of number cards.
- **README:** no longer claims identity checks, background checks or payments. v2 has none of them.

## [#51] Photos are cleaned before upload — 2026-12-22
- **Fixed: photo uploads failed on the live site** (error 403). The firewall in front of it (AWS
  WAF) blocked anything over 8 KB, and mistook the hidden notes inside some photos for a script.
  The first is a setting ([deploy guide](docs/deploy-aws.md), Step 16); this PR fixes the second.
- **The browser redraws each photo before sending it** (photo check and bookings): hidden data such
  as the location is removed, it's turned the right way up, and it's at most 1600 px, so a
  phone photo uploads much faster.
- **Clearer message** when an upload fails for an unknown reason, instead of "HTTP error 403".

## [#50] Content-Security-Policy inside the page — 2026-12-22
- **Our CloudFront plan can't send custom headers** (Business plan only), so the build now writes
  the Content-Security-Policy into `index.html`. Browsers enforce it the same way.
- **The other security headers** come from CloudFront's ready-made `SecurityHeadersPolicy`. The
  [deploy guide](docs/deploy-aws.md) (Step 16) is corrected and shorter.
- **Not covered this way:** `Permissions-Policy`, and `X-Frame-Options` is `SAMEORIGIN` instead of
  `DENY`.

## [#49] Photo check button on the dashboard, clearer errors on Services — 2026-12-22
- **Customers get a floating camera button** on their dashboard, just above the chat button. One
  tap opens the photo check. Hovering or tabbing to it shows "Photo to price".
- Customers only, since providers can't use the photo check. An open chat window covers it.
- **Fixed:** when the server can't be reached, the Services page said "No services found, try
  different words". It now says it couldn't load them and offers "Try again".
- **Fixed:** a local production build (`npm run build`, then `npm run preview`) used the API
  address from `.env`, which the security policy blocks, so its pages were empty. Built sites now
  always use their own address. The live site was never affected.

## [#48] Free photo check without an account — 2026-12-21
- **Visitors can try the photo check before signing up.** The camera button on the landing page
  opens the camera or photo library (or takes a photo dropped onto it), and the photo is ready
  and waiting on the next page.
- **New endpoint** `POST /api/assessments/guest`. Nothing is stored. The customer endpoint still
  needs a login.
- **Limits, because every check is an AI call:** one a day per browser, 3 a day per IP address,
  100 a day for the whole site (`GUEST_CHECKS_PER_DAY`; `0` switches it off), and 10 uploads per
  15 minutes per address. A file that isn't a photo, or a failed check, doesn't use up the
  visitor's free one.
- **When it's used up,** the page offers a free account instead of an error.
- **Signing in no longer loses your place:** a visitor who picks a pro and then logs in or signs
  up comes back to that list of pros.
- **Fixed:** the signed-in photo limit was counted separately by each API instance; it's in Redis
  now, like the others.
- **Tests:** 10 new ones for the limits, including 8 requests at the same moment.

## [#47] New look for the whole app, new landing page — 2026-12-21
- **New brand:** plum, butter yellow and lilac; Gabarito for headings, Figtree for text; a new
  logo (a front door with a ticked price tag) that is also the browser tab icon.
- **Every page gets it at once:** the palette is set in `tailwind.config.js`, so pages written
  with `slate-…` and `teal-…` classes changed without being edited.
- **New landing page:** a video hero with real people, a photo button that looks like a camera
  viewfinder, a clickable walkthrough on sample jobs (price → person → time → follow along),
  service photos with search, booking alerts, filing a complaint by chat, and a call for pros.
  It only describes what the app does today.
- **New top bar** (real buttons, works with a keyboard) and a footer. "Become a pro" opens
  sign-up with Provider already chosen.
- **Video kept light:** phones download one 1.5 MB clip; other screens get the next clip only
  once the one before it plays; nothing downloads with data saver on; paused for people who ask
  for less motion.
- **Fonts, photos and video are served from our own site,** so the security policy (CSP) didn't
  have to be loosened.
- **Fixed:** the login and sign-up boxes used a CSS class that was never defined, so they had no
  visible outline.
- **Checked:** lint, type check and build clean; every page opened as guest, customer, provider
  and admin; no sideways scrolling at phone width; the production build run with the real security headers, with no blocked files.

## [#46] Admin complaints queue — 2026-12-20
- **Complaints filed from the chat had nowhere to go.** Admins now have a support queue.
- **API** (`/api/admin/…`, admins only):
  - `GET /complaints?status=&type=&q=`: "waiting" (open + in progress) by default, most urgent
    first and then oldest; filter by status or type; search by reference, subject, name or email
    (typed text matched literally); counts per status
  - `PATCH /complaints/:id`: status, priority, take or hand back, resolution note. Resolving or
    closing needs a note, since the customer sees it. Starting work assigns it to that admin;
    reopening clears the resolved time. The row is locked while it's changed.
  - every status change sends the customer an in-app notification (the note, once resolved)
- **The chat assistant** now gets the resolution note, so "what happened with CMP-000002?" has
  an answer.
- **Frontend:**
  - "Complaints" page: the list with status tabs and search, plus a detail panel (booking,
    priority, who has it, note, actions)
  - an "Admin" option on the login form; admins land on the queue
  - admins see no notification bell and no chat assistant (both are about your own bookings)
- **Restored** the #42 entries here and in the learning log, which were lost when #41 and #42
  were merged.
- **Checked:**
  - backend 356/356 (11 new: access, filters and order, literal search, validation, the full
    open → in progress → resolved → reopened flow with notifications), both lints clean,
    frontend builds
  - in the browser as the dev admin: resolve without a note refused; started, resolved with a
    note (the customer got both notifications), reopened

## [#42] Dependabot: no major-version updates — 2026-12-20
- Dependabot's first run opened 11 PRs at once, 7 of them major-version jumps (Node 25,
  ESLint 10, helmet 9, google-genai 3, …). Every entry in `.github/dependabot.yml` now ignores
  `version-update:semver-major`; minor and patch updates still come weekly or monthly.
- Major upgrades are done by hand, on their own branch, when there's time to test them.

## [#41] Provider self-serve: "My business" — 2026-12-20
- **Before this, a provider who signed up could never be booked.** Offers, hours and time off
  existed only in the seed data; the endpoints for them answered 501 or didn't exist.
- **API** (`/api/providers/me/…`, providers only):
  - `GET /setup`: everything the page needs in one call, including a checklist (has a service
    on, has hours, bookable)
  - `PUT /services/:id`: add or change an offer (price, duration in 15-minute steps, note,
    on/off). Off hides it from customers; it's never deleted, since past bookings point at it.
    Offering a service in a new trade adds the trade.
  - `PUT /hours`: replaces the whole week in one transaction; several ranges a day (lunch
    break); overlaps refused with a clear message ("Wednesday: two ranges overlap")
  - `POST /time-off`, `DELETE /time-off/:id`: refused while open bookings fall inside it (409,
    listing them), or if it overlaps other time off
  - every change clears the cached catalog and search results, so customers see it at once
- **No race between time off and a new booking:** adding time off locks the provider row
  (`FOR UPDATE`); creating a booking now takes `FOR SHARE` on it, so the two take turns.
- **"My business" page** with three tabs:
  - Services & prices: grouped by trade, with on/off switches
  - Weekly hours: per day, add a range for a break, "Copy Monday to Tue–Fri"
  - Time off: all day or hours, in the provider's time zone, listing any bookings in the way
- **Navbar for providers:** Dashboard · Bookings · My business.
- **Dashboard:** "Customers can't book you yet: …" with what's missing, or a "Manage my
  business" card. This replaces the "More dashboard tools" placeholder.
- **Checked:**
  - backend 345/345 (14 new integration tests: a brand-new provider from sign-up to being
    booked, validation, time off vs bookings, access rules), both lints clean, frontend builds
  - in the browser as Pat: offered a new service, the hours overlap message, time off refused
    over a booking (listed), then saved on a free day

## [#29] CI fixed and switched back on — 2026-12-19
- **The CI workflow runs again** (it had been switched off on GitHub). Fixes:
  - the VDA job installed `requirements.txt` only, so `pytest` was missing → `requirements-dev.txt`
  - Python 3.12 → 3.13 and Node 24, the same versions as the Dockerfiles
  - the frontend builds the way production does (API on the same address)
  - actions updated to their current versions; a "Run workflow" button
- **Now also checked on every PR:**
  - the queue tests, against an SQS stand-in (ElasticMQ). They were silently skipped before.
  - `npm audit` of production dependencies (high severity fails the build)
  - the three production Docker images build, the nginx config passes `nginx -t`, both Compose
    files are valid
  - **secret scan** of the whole git history (gitleaks); known false positives are listed one
    by one in `.gitleaksignore`
- **Dependabot** (`.github/dependabot.yml`): weekly grouped update PRs for npm and pip, monthly
  for GitHub Actions and Docker base images.
- **Dependency fixes:** `npm audit fix` in backend and frontend (body-parser, compression,
  ip-address, nanoid, postcss) and nodemailer 10 → latest. Production dependencies: 0 known
  vulnerabilities.
- **Found by the secret scan:** a Resend API key committed in April (`ai-services/.env.example`,
  removed from the file Apr 19, still in the history). It must be revoked before the repo is
  made public.
- **Checked:** backend 331/331 after the updates, frontend builds, gitleaks clean with the ignore
  list, both Compose files valid in a clean checkout; then the workflow itself on this PR.

## [#28] Hardening — 2026-12-19
- **Deadlock retries.** `withTransaction` runs a transaction again (up to 2 more times, after a
  short random wait) when PostgreSQL aborts it as a deadlock (`40P01`) or serialization failure
  (`40001`). The outbox relay and photo upload opt out (`retries: 0`): they send a message or
  write a file inside, which a retry would repeat.
- **Idempotency keys** on `POST /api/bookings` and `POST /api/complaints`. With an
  `Idempotency-Key` header, sending the same request again returns the first answer (header
  `Idempotent-Replayed: true`) instead of creating a second booking. Same key + different body →
  422. Keys are per user and kept 24 h (migration **0012**, `idempotency_keys`). The booking form
  and the chat's "File complaint" send one.
- **API:**
  - every answer has an `X-Request-Id`, also in the log line and in 500 answers
  - unknown `/api` paths answer JSON 404
  - broken JSON → 400, bodies over 100 kB → 413, other websites → 403 (all were 500 before)
  - production 500s never show the internal message or stack
  - CORS preflight cached 10 min
  - production logs: one line per request, health checks skipped
- **Website security headers** (CSP, `X-Frame-Options`, `nosniff`, `Referrer-Policy`,
  `Permissions-Policy`): in `vite.config.ts` for `npm run preview`, in the Docker nginx, and on
  CloudFront ([deploy guide](docs/deploy-aws.md) **Step 16**, a console step).
- **Error pages:** a crash page instead of a blank white screen (React error boundary) and a real
  "Page not found" (was "Page Coming Soon"). The tab title is "ServiceHub" (was "frontend").
- **Checked:** backend 331/331 (16 new integration tests, including a real deadlock and two
  simultaneous requests with one key), both lints clean, nginx config valid; the production
  build under the strict CSP: signed in, booked (key saved with the 201), 404 page, no CSP
  violations.

## [#27] Chat assistant on Gemini, with complaint filing — 2026-12-19
- **`POST /api/chatbot/message`** rebuilt on PostgreSQL + Gemini Flash-Lite (it was old Groq /
  Supabase code answering 501). Signed-in users only; 30 messages an hour per account (Redis).
- **Function calling.** The model can call five tools, all read-only and all limited to the
  signed-in user: `list_my_bookings`, `get_booking_details`, `find_services` (price ranges),
  `list_my_complaints` and `draft_complaint`. Providers get the first three.
- **Complaints: the assistant drafts, the customer files.** `draft_complaint` only checks the
  booking is the customer's and returns a draft; the chat shows it as a card. Pressing "File
  complaint" calls **`POST /api/complaints`**, which checks everything again and saves it with a
  reference (`CMP-000123`), a type and a priority from the category (damage → incident, high).
- The browser keeps the conversation (sessionStorage) and sends the last messages each time; the
  server stores nothing. At most 4 tool rounds per answer; a busy model gives a friendly 503.
- **New chat widget** (`Chatbot.tsx`, 705 → ~330 lines, no dummy data): suggestions, the complaint
  card, errors, "Start a new conversation". `features.chatbot` is on.
- Uses the existing `GEMINI_API_KEY` (already passed to the API on AWS); optional `CHAT_MODEL`.
- **Checked:** backend 315/315 (13 new integration tests with a fake model), both lints clean,
  frontend builds; in the browser as Maya, reported a problem in two messages, filed it
  (CMP-000006) and asked for its status.

## [#26] Edit profile — 2026-12-19
- **`PUT /api/users/me`** rebuilt on PostgreSQL (it was old Supabase code answering 501).
  - Everyone: full name, phone, date of birth. Providers also: business name, "about your
    business" and years of experience, saved in the same transaction.
  - Only the fields sent change; an empty value clears an optional one. It answers with the
    fresh profile.
  - Validation with zod, one clear message per field (`{ errors: { phone: "…" } }`). The phone
    is stored in E.164 (`+19735550123`) whatever way it's typed; you must be 18 or older.
  - Email and role can't be changed (400, not silently ignored); customers can't send business
    fields (403).
- **Edit Profile page switched on**, with a "Your business" section for providers. The phone
  shows as (973) 555-0123. The customer "Bio" field is gone: there's no column for it, and it
  wasn't shown anywhere.
- Removed the old Supabase user functions; the old test file now tests the new rules.
- **Checked:** backend 302/302 (16 new unit tests, 10 new integration tests), both lints clean,
  frontend builds; edited Pat's profile in the browser (bad phone → message; saved → shown on
  the profile).

## [#25] Book again, job details + price estimate, saved addresses — 2026-12-19
- **Job details:** each service now asks 1–3 short questions in the booking form (bedrooms and
  bathrooms for cleaning, number of outlets, how bad the leak is…).
  - The questions are stored per service as `jsonb` (`services.job_questions`, migration 0011),
    with how each answer changes the price.
  - The answers are copied onto the booking (`bookings.job_details`), so the provider sees them
    and later catalog edits never change a past booking.
- **Price estimate:** worked out on the server from the provider's price and the answers.
  - New endpoint `POST /api/bookings/estimate` gives the questions and the estimate; the form
    shows it live, with a breakdown ("Drains to clear: 2 extra +$100").
  - Creating a booking runs the same function, so the preview and the booking always agree. A
    price sent by the browser is ignored.
  - Stored as `bookings.estimate_cents`; booking pages and dashboard totals use it.
- **Saved addresses** (moved off Supabase onto Postgres):
  - The booking form lists the customer's saved addresses, with the default picked.
  - A typed address can be saved ("Save this address for next time"); the first one becomes the
    default. Saving the same address twice keeps one row (a unique index on the normalized
    address).
  - `GET /api/addresses` and `DELETE /api/addresses/:id`. Past bookings keep their own copy.
- **Book again:** on the customer dashboard and on finished bookings' tracking pages. It opens
  the booking form for the same provider and service with the address, notes and job details
  filled in. Only the time is left to pick, and the price is the provider's current one.
- **Checked:** backend 296/296 (29 new tests), both lints clean, frontend builds; booked again,
  changed answers, saved a new address, and saw the details as the provider, in the browser.

## [#24] Remove ID verification, the support form and password reset — 2026-12-19
- Removed the ID verification feature (the `ai-services/` Python service, its backend routes and
  the `/verify` page), the support/complaint form and the password reset page.
- **Why:** storing ID photos and selfies is a privacy risk for a public demo; the background
  check scraped a government site; face matching was a paid AWS call; and none of it was needed
  for the grant. Complaints move into the chatbot (planned).
- Kept: the "Verified" badges (filled from the database) and the `complaints` table.

## [#23] Cleanup: remove dead files and packages — 2026-12-19
- **Removed files nothing used:**
  - backend seed scripts for MongoDB and Supabase (the database is seeded by `db/seeds/*.sql`
    now), and the old `npm run setup` script that called them
  - the Supabase reminder and auto-complete jobs, and an unused Cloudinary config
  - frontend: `BookingFilters`, `BookingsList`, `Logo`, `ProvidersList`, `UsersList`, and the
    shadcn helper `lib/utils.ts` with its `components.json`
- **Removed packages:**
  - backend: `cloudinary`, `node-cron`, `jsonwebtoken`, `pino`, `pino-pretty`, and the `supabase`
    CLI
  - frontend: `clsx`, `tailwind-merge`
  - That's 63 backend and 35 frontend packages fewer, counting their dependencies.
- **Kept on purpose:**
  - Saved addresses, edit profile and password reset will be fixed rather than removed.
  - Chatbot, support/complaints and ID verification (`ai-services/`) wait for a decision.
  - `emailService.js` stays for password reset emails.
- **Checked:** backend 270/270, both lints clean, frontend builds, dev API healthy.

## [#22] Live booking timeline — 2026-12-19
- **Two new steps** between accepted and done:
  - **On the way:** the provider taps "On my way".
  - **In progress:** the provider taps "Start job".
  - Providers can skip "on the way". Either side can still cancel while the provider is on the
    way. Once work has started, the booking can only be completed.
  - The database enforces the order (migrations 0009 and 0010), and new endpoints
    `PUT /api/bookings/:id/on-the-way` and `/start` drive it.
  - The customer gets a notification at each step.
- **Live updates:** pages change within about a second, with no refresh.
  - **Customer:** the booking page is now a tracking page with a timeline (Requested → Accepted →
    On the way → Working on it → Done) and a heading that matches the current step. Dashboard
    rows open it.
  - **Provider:** the bookings list shows new requests, cancellations and photo assessments as
    they happen.
  - **Both:** the notification bell updates at once (the 30-second poll stays as a fallback).
- **How:** the worker already turns each booking change into notifications. Now it also
  publishes a tiny message (booking id and status only) to Redis on channel `user:<id>`. Each API
  process keeps the open streams (`GET /api/events`, Server-Sent Events) for its own users and
  forwards the message. Pages then reload through the normal API, so permissions are checked as
  usual.
  - A heartbeat every 15 s keeps CloudFront from closing quiet streams.
  - `Cache-Control: no-transform` keeps compression from buffering events.
  - Streams are closed on shutdown, so restarts stay fast. Browsers reconnect and re-sync on
    their own.
  - If Redis is down, the stream answers 503 and pages fall back to polling.
- **One definition of "takes the time slot":** `booking_holds_slot()`, used by the
  no-double-booking constraint, free-slot search and availability. A job in progress keeps its
  slot.
- **Deploy:** the AWS worker gets `REDIS_URL` (in compose; nothing to do in the console).
- **Tests:** 14 new (all steps, refused steps, who may press what, slot still taken, streams:
  headers, login, only your own events, worker → both sides, closed streams forgotten). Backend
  270/270. Checked in the browser: the customer's page updated live, kept working through an API
  restart, and the provider's buttons work.

## [#21] Photo on a booking, assessed in the background for the provider — 2026-12-18
- **Customers** can attach one photo (JPEG/PNG, up to 5 MB) when they book. Optional.
- **Providers** see the photo on the booking card with the AI's assessment: what's wrong, what to
  do, a cost estimate, confidence, and suggested services. They get a bell notification when it's
  ready, a few seconds after booking. The card shows "Analyzing the photo…" until then.
- **How:** uploading doesn't wait for the AI. `POST /api/bookings/:id/photo` stores the photo,
  creates a pending assessment and queues `assessment.requested` in one transaction, then
  answers `202 Accepted`. The worker calls VDA, saves the result, ranks services and notifies the
  provider.
  - Photo checks: real file type from its first bytes, customer's own **pending** booking only,
    one photo per booking (409), 20 uploads per hour per account.
  - `GET /api/bookings/:id/photo`: only that booking's customer and provider (others get 404).
  - Every booking response has a new `assessment` field (null when there's no photo).
- **Safe to deliver twice:** the worker claims the assessment (`processing_started_at`, 3-minute
  lease). A duplicate message finds it done and does nothing: no second AI call, no second
  notification. VDA busy → claim released, queue retries. Photo rejected → marked failed, no retry.
- **Storage:** photos go in Postgres for now (`assessment_images`, migration 0008), so they're in
  the nightly backups. Only `services/photoStore.js` knows that; moving to S3 later changes just
  that file.
- **Queue visibility timeout 30 s → 5 minutes** (local ElasticMQ and guide Step 14), since a photo
  job can take up to ~2 minutes. *Already created the queue on AWS? Edit it to 5 minutes.*
- **Deploy:** the AWS worker now gets `VDA_SERVICE_URL`, `VDA_SERVICE_API_KEY` and
  `GEMINI_API_KEY`.
- **Tests:** 11 new (upload rules, photo access, busy VDA, another worker on it, success,
  duplicate delivery, rejected photo). Backend 256/256, VDA 74/74. Checked in the browser:
  booked as a customer with a photo, saw the assessment as the provider.

## [#20] Photo assessment on Gemini Flash-Lite, with Gemma as backup — 2026-12-18
- **Why:** Gemma (the old model) is badly under-provisioned on the free tier. In testing it
  often answered 503 "high demand", and a request could take over a minute.
- **Measured, same photo, 3 calls each, straight to Google:**
  - Gemini Flash-Lite: 3 of 3 in 1–8 s
  - Gemini Flash: 0 of 3 (503s and 90 s timeouts)
  - Gemma 26B: 2 of 3
- **VDA:** the default model is now `gemini-3.5-flash-lite` (exact name, not a "latest" alias that
  can change underneath us).
  - **Backup:** if it's busy (5xx), rate-limited (429) or slower than 45 s, the backup
    (`gemma-4-26b-a4b`) is tried once. A bad key or a rejected request fails the same on every
    model, so those aren't retried.
  - The per-call timeout went from 120 s to 45 s.
  - New `VDA_FALLBACK_MODEL` setting (`none` turns it off).
- **Service ranking (backend):** also moved from Gemma to Flash-Lite, and now has a 15 s time
  limit. Before, it had none, so one hung call could hold up the whole request.
  - Gemma's ranking was failing (503s, non-JSON answers), so suggestions silently fell back to
    keyword order. Example: "Water heater service" ranked above "Leak repair" for a leaking pipe.
  - New setting name `SERVICE_MATCH_MODEL`; the old `GEMMA_SERVICE_MATCH_MODEL` still works.
- **Result through the real API, 5 runs:** 5 of 5 succeeded in 5–13 s, with Leak repair first
  every time (before: 4 of 5, up to 18 s, odd order). The backup model rescued one request when
  Flash-Lite was busy.
- **Tests:** 11 new.
  - VDA: default model, backup on 503 / 429 / timeout, no retry on a bad key, both busy, no
    backup.
  - Backend: Flash-Lite by default with a time limit, keyword fallback on timeout.
  - Totals: backend 245/245, VDA 74/74.

## [#19] VDA in Docker; photo assessment works without Supabase — 2026-12-18
- **VDA container.** New `visual-damage-assessment/Dockerfile`: Python 3.13 slim, `libmagic1`
  for real file-type checks, runs as a non-root user, health check on `/health`. Image ~300 MB.
- **Leaner requirements.** `requirements.txt` now lists only what the service imports (it had
  ~100 pinned packages, including LangChain, that nothing used). Test tools moved to
  `requirements-dev.txt`.
- **Fixed a false startup warning** ("anti-spoofing may be degraded"). The libmagic self-test
  used only the 8-byte PNG signature, which libmagic 5.4x no longer recognizes. It now probes
  with a complete 1×1 PNG. The file-type check itself was working all along.
- **Catalog matching moved to Postgres.** After the AI assessment, the backend picks matching
  services. That step still read the catalog from Supabase (switched off), so the photo page
  broke after the AI step. It now queries Postgres, and only returns services some active
  provider offers, priced "from" the lowest offer, so every suggestion can be booked.
- **Gemini key in a header.** Service ranking sent the API key in the URL (`?key=`); URLs end up
  in logs. It's now in the `x-goog-api-key` header.
- **Internal HTTP allowed in production**, for one-word Docker hostnames like `http://vda:8000`.
  Outside hosts and `localhost` still need HTTPS.
- **Compose.** `vda` joins the dev stack (port 8000) and the AWS stack (no public port; only the
  API can reach it, limited to 2 model calls at once). `deploy.sh` creates the shared
  `VDA_SERVICE_API_KEY` on the server, and Compose refuses to start without it instead of
  starting a broken API.
- **Guide Step 15:** a free Gemini API key from Google AI Studio.
- **Tests:** 4 new (internal-HTTP rules, API key not in the URL); matching tests now mock
  Postgres. Backend **243/243**, VDA **65/65**.

## [#18] Queue + worker on Amazon SQS, and in-app notifications — 2026-12-18
- **Every booking change is now an event.** A database trigger (migration 0007) turns each
  `booking_events` row into an outbox message (`booking.status_changed`), in the same
  transaction as the change. The booking controller no longer writes to the outbox itself.
- **Worker (`src/worker.js`)**, its own container:
  - The **relay** moves due outbox rows to SQS in batches of 10 (`FOR UPDATE SKIP LOCKED`).
    A failed send is retried with backoff (2, 4, 8 … s, at most 5 min); after 10 attempts
    the row is marked `failed`.
  - The **consumer** long-polls SQS (20 s), runs the handler and deletes the message only
    after success. A message that fails 5 times goes to the **dead-letter queue**.
  - Without `QUEUE_URL` it runs **inline** (no queue, same retries), so local dev and a
    fresh server work before SQS exists.
- **First job: notifications.** New table `notifications` (one per person per event; the
  unique key makes duplicate deliveries harmless). It tells the other side, never the person
  who acted: requested → provider; accepted, declined, completed → customer; cancelled → the
  other party. Times are in the provider's time zone.
- **API:** `GET /api/notifications` (20 newest + unread count) and
  `POST /api/notifications/read`.
- **UI:** a bell in the navbar with an unread badge and a list. It checks every 30 s and when
  you return to the tab, and opening it marks everything read. One bell for all screen sizes.
- **Local SQS:** ElasticMQ (same API as SQS) and the worker in `compose.yaml`; queue setup in
  `docker/elasticmq.conf`, with a dead-letter queue like production.
- **AWS:** the worker joins `deploy/aws/compose.yaml`; guide Step 14 covers the queue, DLQ,
  IAM permissions and the metadata hop limit for containers. The guide also adds the deploy key
  and the "log in again after joining the docker group" step.
- **Cleanup:** migration 0007 closes old `email.*` outbox rows that nothing would ever send.
  The seed no longer creates a pending one.
- **Fixed a time-zone bug in the seed:** it used the UTC date, so between 7 PM and midnight
  New York time bookings landed a day off and a dashboard test failed. The seed now runs in New
  York time.
- **Tests:** 15 new (who gets notified, backoff, trigger, relay, retries, partial batch
  failure, duplicate delivery, unknown topic, notifications API, and against ElasticMQ: SQS
  round trip and dead-letter redrive). Full suite **239/239** with Postgres, Redis and SQS.

## [#17] Fix: home page categories crashed on the live site — 2026-12-18
- **Bug:** on the live site, clicking any category on the home page (e.g. Electrical) showed a
  blank page. Error: `Failed to construct 'URL': Invalid URL`.
- **Cause (introduced in #16):** production now calls the API at a relative address
  (`/api/...`). Two places built the address with `new URL(`${API_BASE}/api/...`)`, and
  `new URL()` rejects a relative address unless it's also given a base. Locally `API_BASE` was
  still `http://localhost:3000`, so it never failed there.
- **Fix:** a new helper `apiUrl(path)` in `lib/session.ts` uses the page's own address as the
  base. It works with a relative or an absolute `API_BASE`. Used in `ServiceCatalogModal` and
  `ProvidersList`.
- **Tested:** in the production rehearsal (same relative `/api` as the live site), the Electrical
  category opens with 4 services, and the search inside it works. Lint and type-check pass. The
  deploy guide's checklist now includes opening a category.

## [#16] Ready for AWS: production fixes, rehearsal and deploy guide — 2026-12-17
- **Server starts without Supabase.** `config/supabase.js` used to crash startup when
  `SUPABASE_URL` was missing; production has no Supabase. It's now optional. Only the
  switched-off features (which answer 501) would use it, and they get a clear error.
- **Migrations run on every start.** The production image runs `migrate.js` before the server
  (the migrator's advisory lock keeps several instances safe). Hosts with no "pre-deploy" step
  still get the schema updated.
- **One API address for the frontend.** 12 files each had their own copy; all now import
  `API_BASE` from `lib/session.ts`. Production builds default to the same site (`/api/...`), so
  the login cookie is first-party.
- **Website container:** `frontend/Dockerfile` (build, then nginx) and `nginx.conf.template`.
  nginx serves the site, forwards `/api/` to the backend, caches hashed assets for a year and
  never caches `index.html`.
- **Production rehearsal:** `docker compose --profile prod up` runs the production images
  locally with production-only settings at http://localhost:8090. Search, login, reload, booking
  and provider accept all passed.
- **AWS deployment kit (`deploy/aws/`):** a Compose file for one EC2 server (API, Postgres,
  Redis; only the API is reachable, and only through CloudFront), `deploy.sh` (pull, rebuild,
  upload the site to S3, refresh CloudFront), `backup.sh` (nightly `pg_dump` streamed to S3),
  `.env.example`.
- **Guide:** [`docs/deploy-aws.md`](docs/deploy-aws.md), every console step with the reason
  behind it. About $17/month, paid from a new account's free credits.
- **Tested locally:** the AWS stack migrated an empty database, loaded the seed, served search,
  and a backup was restored into a scratch database (10 users, 7 bookings back). Backend tests
  218 passed (6 Redis tests skipped without Redis); frontend lint, type-check and build pass.

## [#15] Search, filters and "next available" — 2026-12-15
- **Added `GET /api/search`**: finds bookable offers (provider × service) by text, with typos
  tolerated ("plumbr", "clening", "water heatr"). Matches service, category and provider names
  plus descriptions. Filters: category, price range, minimum rating, available today. Sort: best
  match, price, rating. Paged, cached 30 s in Redis, own rate limit (120/min).
- **Database (migration 0006):** `pg_trgm` extension; generated full-text columns
  (`search_vector`) on services and providers; four GIN indexes.
- **One definition of "free":** slot rules moved into the database function
  `provider_free_slots()`; new `next_available_slot()`. The availability API, "next
  available" and the "available today" filter all use them, so they can't disagree.
- **"Next available"** on search results, provider cards (`/api/providers/by-service`) and the
  provider profile (overall, and per service).
- **UI:** a search box on the home page; Browse has typo-tolerant search with filters and sorting
  (waits for typing to pause, cancels outdated requests) and one-click booking from a result.
  Provider cards show the next opening. The profile's broken Availability section (400 errors)
  now shows the next opening.
- **Measured on 5,000 providers:** uncached searches 47–175 ms, cached about 10 ms. "Available
  today" went from 930 ms to 69 ms after skipping providers who don't work today.
- **Tests:** 14 new integration tests. Full suite: 224/224.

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
