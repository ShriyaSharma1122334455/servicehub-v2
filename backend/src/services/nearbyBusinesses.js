// Real businesses near a ZIP code, from Google Maps (Places API, Text Search).
// They aren't on ServiceHub: we list them, and customers contact them directly.
//
// Google's rules shape this file:
//   - Results may not be stored, so there is no cache and no table.
//   - Asking for ratings or phone numbers makes it an "Enterprise" search:
//     1,000 a month are free, then each one costs money. The limits are in
//     middleware/nearbyLimits.js, plus a daily quota set at Google itself.
import { KM_PER_MILE } from './zipMatching.js';

const ENDPOINT = 'https://places.googleapis.com/v1/places:searchText';
const TIMEOUT_MS = 5_000;
const SEARCH_RADIUS_M = 25_000;
const MAX_MILES = 25;
const SHOWN = 8;

// Only what the page shows. The list also decides the price of a search.
const FIELDS = [
  'id', 'displayName', 'rating', 'userRatingCount', 'nationalPhoneNumber',
  'websiteUri', 'googleMapsUri', 'location', 'businessStatus',
].map((f) => `places.${f}`).join(',');

// Our category → what to search for. Google has a type for plumbers and
// electricians, but none for cleaning or pest control: words only.
const TRADES = {
  plumbing:       { textQuery: 'plumber', includedType: 'plumber', strictTypeFiltering: true },
  electrical:     { textQuery: 'electrician', includedType: 'electrician', strictTypeFiltering: true },
  cleaning:       { textQuery: 'house cleaning service' },
  'pest-control': { textQuery: 'pest control service' },
};
export const hasTrade = (category) => Object.hasOwn(TRADES, category);

const apiKey = () => process.env.GOOGLE_PLACES_API_KEY?.trim();
export const nearbyIsOn = () => Boolean(apiKey());

/** `code` is NEARBY_LIMIT (today's searches are used up) or NEARBY_FAILED. */
export class NearbyError extends Error {
  constructor(code, detail) {
    super(detail);
    this.code = code;
  }
}

const rad = (deg) => (deg * Math.PI) / 180;
function milesBetween(a, b) {
  const h = Math.sin(rad(b.latitude - a.latitude) / 2) ** 2
    + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
  return (12_742 * Math.asin(Math.min(1, Math.sqrt(h)))) / KM_PER_MILE;
}

// ── Recommendation score ──────────────────────────────────────────────────
// 5.0 from 2 reviews says less than 4.8 from 300. So every business starts
// with 25 imaginary reviews of 4.0, and real ones outweigh them as they add up.
// Then 0.02 comes off per mile: 10 miles costs as much as 0.2 stars.
const START_REVIEWS = 25;
const START_RATING = 4;
const PER_MILE = 0.02;
const UNKNOWN_MILES = 10;   // no address on Google: they only travel to customers

export function score({ rating, reviews, miles }) {
  const stars = ((rating ?? 0) * reviews + START_RATING * START_REVIEWS) / (reviews + START_REVIEWS);
  return stars - PER_MILE * (miles ?? UNKNOWN_MILES);
}

// One short, true sentence on why it's where it is in the list.
function reason(b, all) {
  if (!b.reviews) return 'No reviews yet.';
  if (b.reviews < 10) return 'Only a few reviews so far.';
  if (all.length > 1) {
    const only = (test) => all.every((o) => o === b || test(o));
    const mostReviews = only((o) => o.reviews < b.reviews);
    // Can't say "closest" when someone's distance is unknown.
    const closest = b.miles !== null && only((o) => o.miles !== null && o.miles > b.miles);
    const bestRated = only((o) => (o.rating ?? 0) < b.rating);
    if (closest && mostReviews) return 'Closest to you, with the most reviews.';
    if (bestRated && mostReviews) return 'Highest rating and the most reviews.';
    if (bestRated) return 'Highest rating here.';
    if (mostReviews) return 'The most reviews here.';
    if (closest) return 'Closest to you.';
  }
  return b.rating >= 4.5 && b.reviews >= 50 ? 'Highly rated by many customers.' : null;
}

// These become links on our page, so only web addresses get through.
const webLink = (value) => (/^https?:\/\//i.test(value ?? '') ? value : null);

/** Best match first. */
export function rankPlaces(places, near) {
  const found = places
    .filter((p) => p.displayName?.text && (p.businessStatus ?? 'OPERATIONAL') === 'OPERATIONAL')
    .map((p) => ({
      id:       p.id,
      name:     p.displayName.text,
      rating:   p.rating ?? null,
      reviews:  p.rating ? p.userRatingCount ?? 0 : 0,
      miles:    p.location ? milesBetween(near, p.location) : null,
      phone:    p.nationalPhoneNumber ?? null,
      website:  webLink(p.websiteUri),
      maps_url: webLink(p.googleMapsUri),
    }))
    // Google treats our circle as a hint and can answer with places far away.
    .filter((b) => b.miles === null || b.miles <= MAX_MILES)
    .sort((a, b) => score(b) - score(a))
    .slice(0, SHOWN);

  return found.map((b) => {
    const { miles, ...rest } = b;
    return {
      ...rest,
      distance_miles: miles === null ? null : Math.round(miles * 10) / 10,
      reason: reason(b, found),
    };
  });
}

export async function findBusinesses(category, near) {
  let res;
  let body;
  try {
    res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey(),
        'X-Goog-FieldMask': FIELDS,
      },
      body: JSON.stringify({
        ...TRADES[category],
        languageCode: 'en',
        regionCode: 'US',
        pageSize: 20,   // one search costs the same for 1 or 20 results
        includePureServiceAreaBusinesses: true,
        locationBias: {
          circle: { center: { latitude: near.latitude, longitude: near.longitude }, radius: SEARCH_RADIUS_M },
        },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    body = await res.json();
  } catch (err) {
    throw new NearbyError('NEARBY_FAILED', err.name === 'TimeoutError' ? 'timed out' : err.message);
  }
  // 429: the daily quota set in Google Cloud is used up.
  if (!res.ok) {
    throw new NearbyError(res.status === 429 ? 'NEARBY_LIMIT' : 'NEARBY_FAILED', `${res.status} ${body?.error?.status ?? ''}`);
  }
  return rankPlaces(body.places ?? [], near);
}
