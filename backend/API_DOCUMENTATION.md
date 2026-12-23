# ServiceHub API

Base URL: `http://localhost:3000/api` in development, `https://dapg4srre2igy.cloudfront.net/api` live.

## Conventions

- **Login:** send `Authorization: Bearer <access token>`. `POST /auth/login` returns a short-lived access
  token and sets an httpOnly refresh cookie; `POST /auth/refresh` swaps that cookie for a new token.
- **Roles:** `customer`, `provider`, `admin`. A wrong role gets `403`, no login gets `401`.
- **Answers:** `{ "success": true, "data": … }` or `{ "success": false, "error": "…" }`. Some errors add a
  `code` for programs, and `details` with one entry per wrong field.
- **Lists** take `page` and `limit`. Money is in cents where the name ends in `_cents`. Times are ISO 8601.
- **Safe retries:** `POST /bookings` accepts an `Idempotency-Key` header. The same key returns the first
  answer instead of booking twice.
- **`429`** means too many requests: wait and try again.

## Open to everyone

| Endpoint | What it does |
|---|---|
| `GET /health` | Database and Redis status; `503` when the database is down |
| `POST /auth/register`, `/auth/login`, `/auth/refresh`, `/auth/logout` | Accounts and sessions |
| `GET /categories`, `/categories/:id`, `/categories/slug/:slug` | The four trades |
| `GET /services`, `/services/:id` | Catalog with "from" price and rating. `?category=&search=&minPrice=&maxPrice=` |
| `GET /search` | Bookable offers, typos allowed. `?q=&category=&minPrice=&maxPrice=&minRating=&availableToday=&sort=&zip=` |
| `GET /providers/by-service/:id` | Pros for a service. `?zip=07105` keeps those who travel there and adds `distance_miles` |
| `GET /providers/:id` | Public profile |
| `GET /availability/:providerId`, `/availability/:providerId/range` | Free times. `?date=` or `?start=&end=` |
| `GET /reviews/:providerId`, `/reviews/service/:serviceId` | Reviews |
| `POST /assessments/guest` | One free photo check a day |

## Logged in

| Endpoint | Who | What it does |
|---|---|---|
| `POST /auth/logout-all` | anyone | End every session |
| `GET`, `PUT /users/me` | anyone | Own profile |
| `GET /notifications`, `POST /notifications/read` | anyone | The bell |
| `GET /events` | anyone | Live updates (Server-Sent Events) |
| `POST /chatbot/message` | anyone | Ask the assistant |
| `GET /addresses`, `DELETE /addresses/:id` | anyone | Saved addresses |
| `POST /assessments/visual` | anyone | Photo check |
| `GET /bookings`, `/bookings/:id`, `/bookings/:id/photo` | the booking's customer or provider | Read a booking |
| `PUT /bookings/:id/cancel` | the booking's customer or provider | Cancel |
| `POST /bookings/estimate`, `/bookings`, `/bookings/:id/photo` | customer | Price, book, add a photo |
| `POST /reviews`, `POST /complaints` | customer | Review a finished visit, file a complaint |
| `GET /dashboard/customer` | customer | Dashboard |
| `PUT /bookings/:id/accept`, `/reject`, `/on-the-way`, `/start`, `/complete` | provider | Move a booking along. `/on-the-way` takes an optional `{ "eta_minutes": 10, 20 or 30 }` |
| `GET /dashboard/provider` | provider | Dashboard. The street address is there only after accepting |
| `GET /providers/me/setup` | provider | Everything on "My business" |
| `PUT /providers/me/services/:id`, `/hours`, `/area` | provider | Offers, weekly hours, home ZIP and distance |
| `POST /providers/me/time-off`, `DELETE /providers/me/time-off/:id` | provider | Days off |
| `GET /admin/complaints`, `PATCH /admin/complaints/:id` | admin | Complaints queue |

The exact fields each endpoint accepts are in the zod schema at the top of its controller
(`src/controllers/`).
