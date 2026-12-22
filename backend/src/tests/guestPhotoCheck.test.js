/**
 * @fileoverview The free photo check (POST /api/assessments/guest): works
 * without an account, and can't be used to run up the AI bill.
 * The AI call and the service matching are faked; the limits are real.
 */
import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import express from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.VDA_SERVICE_URL = 'https://vda.test';
process.env.VDA_SERVICE_API_KEY = 'test-key-abc';

jest.unstable_mockModule('../services/catalogMatchmaking.js', () => ({
  matchAssessmentToCatalog: jest.fn().mockResolvedValue({ recommended_services: [] }),
}));

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64)]);
const RESULT = {
  assessment: 'The tap drips from the spout.',
  recommendation: 'Replace the washer.',
  estimated_cost_usd: '$90-$140',
  confidence_score: '88%',
};
const answer = (status, body) => ({
  ok: status < 400, status, text: async () => JSON.stringify(body), headers: { get: () => null },
});

let app;

// A fresh copy of the route for each test, so counters start at zero.
beforeEach(async () => {
  delete process.env.GUEST_CHECKS_PER_DAY;
  global.fetch = jest.fn().mockImplementation(async () => answer(200, RESULT));
  jest.resetModules();
  const { default: routes } = await import('../routes/assessmentRoutes.js');
  app = express();
  app.set('trust proxy', 1);
  app.use(cookieParser());
  app.use('/api/assessments', routes);
});

const check = (ip, { file = JPEG, cookie } = {}) => {
  const req = request(app).post('/api/assessments/guest').set('X-Forwarded-For', ip);
  if (cookie) req.set('Cookie', cookie);
  return req.attach('image', file, { filename: 'tap.jpg', contentType: 'image/jpeg' });
};

describe('POST /api/assessments/guest', () => {
  it('gives a visitor without an account a price', async () => {
    const res = await check('203.0.113.1');
    expect(res.status).toBe(200);
    expect(res.body.data.vda.estimated_cost_usd).toBe('$90-$140');
  });

  it('allows one check a day per browser', async () => {
    const first = await check('203.0.113.2');
    const cookie = first.headers['set-cookie'][0];
    expect(cookie).toMatch(/HttpOnly/i);

    const second = await check('203.0.113.2', { cookie: cookie.split(';')[0] });
    expect(second.status).toBe(429);
    expect(second.body.code).toBe('GUEST_LIMIT');
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('stops someone who clears the cookie after 3 checks, without affecting others', async () => {
    for (let i = 0; i < 3; i++) expect((await check('203.0.113.3')).status).toBe(200);
    const fourth = await check('203.0.113.3');
    expect(fourth.status).toBe(429);
    expect(fourth.body.code).toBe('GUEST_LIMIT');
    expect(global.fetch).toHaveBeenCalledTimes(3);

    expect((await check('203.0.113.4')).status).toBe(200);
  });

  it('holds when many requests arrive at once', async () => {
    const all = await Promise.all(Array.from({ length: 8 }, () => check('203.0.113.5')));
    expect(all.filter((r) => r.status === 200)).toHaveLength(3);
    expect(global.fetch).toHaveBeenCalledTimes(3);
  });

  it('caps the whole site, whatever the address', async () => {
    process.env.GUEST_CHECKS_PER_DAY = '2';
    expect((await check('203.0.113.6')).status).toBe(200);
    expect((await check('203.0.113.7')).status).toBe(200);
    const third = await check('203.0.113.8');
    expect(third.status).toBe(429);
    expect(third.body.code).toBe('GUEST_SITE_LIMIT');
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it('can be switched off with 0', async () => {
    process.env.GUEST_CHECKS_PER_DAY = '0';
    expect((await check('203.0.113.9')).body.code).toBe('GUEST_SITE_LIMIT');
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("doesn't charge the visitor or the site for a file that isn't a photo", async () => {
    process.env.GUEST_CHECKS_PER_DAY = '1';
    for (let i = 0; i < 4; i++) {
      const bad = await check('203.0.113.10', { file: Buffer.from('not a photo') });
      expect(bad.status).toBe(400);
      expect(bad.headers['set-cookie']).toBeUndefined();
    }
    expect((await check('203.0.113.10')).status).toBe(200);
  });

  it('gives the check back when the AI service fails', async () => {
    global.fetch.mockImplementation(async () => answer(503, { detail: 'busy' }));
    for (let i = 0; i < 4; i++) {
      const res = await check('203.0.113.11');
      expect(res.status).toBe(503);
      expect(res.headers['set-cookie']).toBeUndefined();
    }
    global.fetch.mockImplementation(async () => answer(200, RESULT));
    expect((await check('203.0.113.11')).status).toBe(200);
  });

  it('slows down repeated uploads from one address', async () => {
    for (let i = 0; i < 10; i++) await check('203.0.113.12', { file: Buffer.from('x') });
    const res = await check('203.0.113.12');
    expect(res.status).toBe(429);
    expect(res.body.code).toBe('GUEST_TOO_FAST');
  });

  it('leaves the customer route closed to visitors', async () => {
    const res = await request(app).post('/api/assessments/visual').attach('image', JPEG, 'tap.jpg');
    expect(res.status).toBe(401);
  });
});
