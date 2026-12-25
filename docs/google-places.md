# Google Places: real businesses near a customer

"Other plumbers nearby" shows real businesses from Google Maps, next to the pros on ServiceHub. It needs a Google key.
Without one, everything else works and that list says it isn't available.

## What it costs
Ratings and phone numbers are in Google's "Enterprise" group: **1,000 searches a month are free, then $35 per 1,000**
([prices](https://developers.google.com/maps/billing-and-pricing/pricing), checked 2026-12-24). Google requires billing
to be switched on, which means adding a card.

Three things keep it at $0:

| Limit | Where | What it stops |
|---|---|---|
| 30 searches a day | **Google Cloud quota** (step 4) | Everything, even a bug in our code. **The important one** |
| 30 a day for the whole site | Our API (`NEARBY_SEARCHES_PER_DAY`) | The same, with a clear message |
| 10 a day per visitor | Our API | One person using up everybody's searches |

31 days × 30 = 930, under the free 1,000. A budget alert only sends an email; it doesn't stop anything.

## Steps
Menu names at Google change now and then. If one is missing, use the search box at the top of the console.

1. **Project.** Open [console.cloud.google.com](https://console.cloud.google.com), sign in, and create a project called
   `servicehub`. Use it only for this.
2. **Billing.** Open **Billing** and link a billing account to the project. This is where Google asks for a card.
3. **Switch the API on.** Search for **Places API (New)** and click **Enable**. Not the older "Places API". Google may
   show a key it made by itself: close the window, and use that key in step 5 instead of making one.
4. **Set the daily quota, before making a key.**
   - Open **Google Maps Platform** → **Quotas** and choose **Places API (New)**.
   - Find the **per day** limit for **SearchTextRequest** (Text Search).
   - Select it, choose **Edit**, enter **30**, and click **Submit request**.
   - Set the other per-day limits (Nearby Search, Place Details, Photos, Autocomplete) to **0**. We don't use them.
5. **Make the key.** **APIs & Services** → **Credentials** → **Create credentials** → **API key**. Then edit it:
   - **API restrictions:** Restrict key → only **Places API (New)**.
   - **Application restrictions:** IP addresses → the server's Elastic IP. To try it on your laptop, make a second key
     with your own IP address.
6. **Budget email.** **Billing** → **Budgets & caps** → **Create budget** → **Alerts only**, $1 a month, only for this
   project. It's a warning light and stops nothing. Google's other choice, a **Spend cap**, does stop things, but not
   for Places ([list](https://docs.cloud.google.com/billing/docs/how-to/budgets-spend-caps), checked 2026-12-24).
7. **Add the key on the server** (never in chat or on GitHub):
   - `nano ~/servicehub/deploy/aws/.env`
   - add `GOOGLE_PLACES_API_KEY=` followed by the key, save, then run `./deploy.sh`

On the laptop, the line goes in `backend/.env`.

## The map
The map above the list is Google's **Maps Embed API**: [free, with no usage limit](https://developers.google.com/maps/documentation/embed/usage-and-billing).
It needs a **second key**, because everyone can see this one in the browser.

1. In the same project, search for **Maps Embed API** and click **Enable**.
2. **Credentials** → **Create credentials** → **API key**. Edit it:
   - **API restrictions:** only **Maps Embed API**. This matters most: even if someone copies the key, it can't be used
     for paid searches.
   - **Application restrictions:** Websites → `https://dapg4srre2igy.cloudfront.net/*` and `http://localhost:5173/*`
3. Add it:
   - laptop: `VITE_GOOGLE_MAPS_KEY=` in `frontend/.env`, then restart the frontend
   - server: `GOOGLE_MAPS_BROWSER_KEY=` in `deploy/aws/.env`, then `./deploy.sh`

| | Key 1: searches | Key 2: map |
|---|---|---|
| Used by | Our server | The visitor's browser |
| Can people see it? | Never | Yes, that's normal |
| Works for | Places API (New) | Maps Embed API |
| Locked to | The server's IP address | Our website's address |
| Can it cost money? | Yes, after 1,000 a month | No |

The map does its own search, so its pins can differ a little from our list. "Show on map" always shows the right one.
Without key 2 there's no map, only a link to Google Maps.

## Google's rules we follow
- **Nothing is stored.** No cache, no table, and `Cache-Control: no-store` on the answer.
- **"Google Maps" is always shown** with the results, and they're kept apart from our own pros.
- **The key stays on the server.** The browser only talks to our API.

## The recommendation score
`(rating × reviews + 4.0 × 25) ÷ (reviews + 25) − 0.02 × miles`

Every business starts with 25 imaginary reviews of 4.0, so a 5.0 from 2 people doesn't beat a 4.8 from 300. Each mile
takes off 0.02 stars. These numbers are my choice, not something measured. The page shows a short reason ("Closest to
you, with the most reviews"), not the number.
