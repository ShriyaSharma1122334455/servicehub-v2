/**
 * @fileoverview "Other businesses nearby" (GET /api/nearby/:serviceId).
 * Google and the database are faked, so no test can cost a search; the
 * limits, the checks and the ranking are real.
 */
import { jest, describe, it, expect, beforeAll, beforeEach, afterAll } from '@jest/globals';
import express from 'express';
import request from 'supertest';

process.env.NODE_ENV = 'test';

const query = jest.fn();
jest.unstable_mockModule('../config/database.js', () => ({ query }));

const NEWARK = { latitude: 40.7223, longitude: -74.1487 };
const CATEGORY = { 101: 'plumbing', 201: 'electrical', 301: 'cleaning', 401: 'pest-control', 900: 'gardening' };

// A place Google could send. `north` is how many miles away it is.
const place = (name, rating, reviews, north, more = {}) => ({
  id: name,
  displayName: { text: name, languageCode: 'en' },
  ...(rating && { rating, userRatingCount: reviews }),
  nationalPhoneNumber: '(555) 010-0100',
  websiteUri: 'https://example.com/',
  googleMapsUri: 'https://maps.google.com/?cid=1',
  businessStatus: 'OPERATIONAL',
  ...(north !== null && { location: { latitude: NEWARK.latitude + north / 69.1, longitude: NEWARK.longitude } }),
  ...more,
});
const google = (status, body) => ({ ok: status < 400, status, json: async () => body });

let app;
const realFetch = global.fetch;
afterAll(() => { global.fetch = realFetch; });

// A new copy of the route, with its counters at zero.
async function freshApp() {
  jest.resetModules();
  const { default: routes } = await import('../routes/nearbyRoutes.js');
  app = express();
  app.set('trust proxy', 1);
  app.use('/api/nearby', routes);
}
beforeAll(freshApp);

// Loading a copy is slow, so only the tests that count searches do it. The
// others share one, with a new visitor each and room for every search.
let visitor = 0;
beforeEach(() => {
  visitor += 1;
  process.env.GOOGLE_PLACES_API_KEY = 'fake-key';
  process.env.NEARBY_SEARCHES_PER_DAY = '1000';
  query.mockReset().mockImplementation(async (sql, [value]) => {
    if (sql.includes('zip_locations')) return { rows: value === '07105' ? [NEWARK] : [] };
    return { rows: CATEGORY[value] ? [{ category: CATEGORY[value] }] : [] };
  });
  global.fetch = jest.fn(async () => google(200, { places: [place('One', 4.5, 80, 2)] }));
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

const near = (ip = `192.0.2.${visitor}`, service = 101, zip = '07105') =>
  request(app).get(`/api/nearby/${service}`).query({ zip }).set('X-Forwarded-For', ip);
const answerWith = (...places) => global.fetch.mockResolvedValue(google(200, { places }));
const names = (res) => res.body.data.map((b) => b.name);

describe('what it answers', () => {
  it('lists businesses with rating, contact details and distance', async () => {
    const res = await near();
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, source: 'Google Maps', zip: '07105', center: NEWARK, count: 1 });
    expect(res.body.data[0]).toEqual({
      id: 'One', name: 'One', rating: 4.5, reviews: 80, distance_miles: 2, phone: '(555) 010-0100',
      website: 'https://example.com/', maps_url: 'https://maps.google.com/?cid=1',
      reason: 'Highly rated by many customers.',
    });
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('asks Google around the ZIP, with the key in a header and never in the answer', async () => {
    const res = await near();
    const [url, { headers, body }] = global.fetch.mock.calls[0];
    expect(url).toBe('https://places.googleapis.com/v1/places:searchText');
    expect(headers['X-Goog-Api-Key']).toBe('fake-key');
    // Reviews or "*" here would move every search to a more expensive price.
    expect(headers['X-Goog-FieldMask']).not.toMatch(/\*|reviews|\s/);
    expect(JSON.parse(body)).toMatchObject({
      textQuery: 'plumber', includedType: 'plumber', locationBias: { circle: { center: NEWARK } },
    });
    expect(JSON.stringify(res.body)).not.toContain('fake-key');
  });

  it.each([[201, 'electrician'], [301, 'house cleaning service'], [401, 'pest control service']])(
    'service %i searches for "%s"', async (service, words) => {
      await near(undefined, service);
      expect(JSON.parse(global.fetch.mock.calls[0][1].body).textQuery).toBe(words);
    });

  it('copes with nobody nearby and with missing details', async () => {
    global.fetch.mockResolvedValueOnce(google(200, {}));
    expect((await near()).body).toMatchObject({ success: true, count: 0, data: [] });

    answerWith({ id: 'x', displayName: { text: 'Only a name' } });
    expect((await near()).body.data[0]).toEqual({
      id: 'x', name: 'Only a name', rating: null, reviews: 0, distance_miles: null,
      phone: null, website: null, maps_url: null, reason: 'No reviews yet.',
    });
  });

  it('leaves out closed and far away businesses, and links that aren’t web addresses', async () => {
    answerWith(
      place('Open', 4.5, 80, 2, { websiteUri: 'javascript:alert(1)' }),
      place('Closed', 5, 900, 1, { businessStatus: 'CLOSED_PERMANENTLY' }),
      place('Resting', 5, 900, 1, { businessStatus: 'CLOSED_TEMPORARILY' }),
      place('Far', 5, 900, 60),
    );
    const res = await near();
    expect(names(res)).toEqual(['Open']);
    expect(res.body.data[0].website).toBeNull();
  });
});

describe('best match first', () => {
  it('trusts many reviews more than a perfect score from a few', async () => {
    answerWith(place('Perfect 2', 5, 2, 3), place('Loved 300', 4.8, 300, 3));
    expect(names(await near())).toEqual(['Loved 300', 'Perfect 2']);
  });

  it('prefers the closer one when the ratings are alike', async () => {
    answerWith(place('Ten miles', 4.7, 200, 10), place('One mile', 4.7, 200, 1));
    expect(names(await near())).toEqual(['One mile', 'Ten miles']);
  });

  it('still puts a much better business ahead of a closer bad one', async () => {
    answerWith(place('Close, bad', 2.5, 200, 1), place('Farther, good', 4.8, 200, 8));
    expect(names(await near())).toEqual(['Farther, good', 'Close, bad']);
  });

  it('says why, and only what is true', async () => {
    answerWith(place('A', 4.8, 312, 1.9), place('B', 4.7, 188, 2.6), place('C', 4.9, 41, 3.4), place('D', 5, 2, 4));
    const why = Object.fromEntries((await near()).body.data.map((b) => [b.name, b.reason]));
    expect(why).toEqual({
      A: 'Closest to you, with the most reviews.',
      B: 'Highly rated by many customers.',
      C: null,   // D has the highest rating
      D: 'Only a few reviews so far.',
    });
  });

  it('doesn’t say "closest" when somebody’s distance is unknown', async () => {
    answerWith(place('Known', 4.2, 30, 1), place('Travels', 4.9, 90, null));
    const res = await near();
    expect(res.body.data.map((b) => b.reason).join()).not.toMatch(/closest/i);
    expect(res.body.data.find((b) => b.name === 'Travels').distance_miles).toBeNull();
  });
});

describe('what a search can cost', () => {
  beforeEach(async () => {
    delete process.env.NEARBY_SEARCHES_PER_DAY;
    await freshApp();
  });

  it('never asks Google when the question is wrong', async () => {
    expect((await near('203.0.113.1', 101, "07105' OR 1=1")).body.code).toBe('ZIP_INVALID');
    expect((await near('203.0.113.1', 101, '00000')).body.code).toBe('ZIP_UNKNOWN');
    expect((await near('203.0.113.1', 'abc')).status).toBe(400);
    expect((await near('203.0.113.1', 555)).status).toBe(404);
    expect((await near('203.0.113.1', 900)).body.code).toBe('NEARBY_OFF');
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('is off without a key', async () => {
    delete process.env.GOOGLE_PLACES_API_KEY;
    const res = await near();
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('NEARBY_OFF');
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('stops one visitor after 10 a day, without affecting others', async () => {
    const all = await Promise.all(Array.from({ length: 14 }, () => near('203.0.113.5')));
    expect(all.filter((r) => r.status === 200)).toHaveLength(10);
    expect(all.find((r) => r.status === 429).body).toMatchObject({ code: 'NEARBY_LIMIT', center: NEWARK });
    expect(global.fetch).toHaveBeenCalledTimes(10);
    expect((await near('203.0.113.6')).status).toBe(200);
  });

  it('stops the whole site after 30 a day, whatever the address', async () => {
    const all = await Promise.all(Array.from({ length: 40 }, (_, i) => near(`198.51.100.${i + 1}`)));
    expect(all.filter((r) => r.status === 200)).toHaveLength(30);
    expect(global.fetch).toHaveBeenCalledTimes(30);
  });

  it('can be switched off with 0', async () => {
    process.env.NEARBY_SEARCHES_PER_DAY = '0';
    expect((await near()).status).toBe(429);
    expect(global.fetch).not.toHaveBeenCalled();
  });
});

describe('when Google has a problem', () => {
  it('says "try tomorrow" when Google’s own daily quota is used up', async () => {
    global.fetch.mockResolvedValue(google(429, { error: { status: 'RESOURCE_EXHAUSTED' } }));
    const res = await near();
    expect(res.status).toBe(429);
    expect(res.body).toMatchObject({ code: 'NEARBY_LIMIT', center: NEWARK });   // the map still works
  });

  it.each([
    ['refuses the key', async () => google(403, { error: { status: 'PERMISSION_DENIED', message: 'secret detail' } })],
    ['is down', async () => { throw new TypeError('fetch failed'); }],
    ['answers with something else', async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('no json'); } })],
    ['is too slow', async () => { throw Object.assign(new Error('late'), { name: 'TimeoutError' }); }],
  ])('answers with a plain message when it %s', async (_what, reply) => {
    global.fetch.mockImplementation(reply);
    const res = await near();
    expect(res.status).toBe(502);
    expect(res.body).toEqual({
      success: false, code: 'NEARBY_FAILED', error: 'We can’t show other businesses right now.', center: NEWARK,
    });
  });
});
