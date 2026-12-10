/**
 * @fileoverview Without Redis (REDIS_URL unset, or Redis down) the app must
 * keep working: the cache is bypassed and rate limits are counted in memory.
 * No Redis needed.
 */

import { describe, test, expect, jest } from '@jest/globals';

delete process.env.REDIS_URL;

const { redisStatus } = await import('../config/redis.js');
const { cached, invalidate } = await import('../cache/cache.js');
const { rateLimitStore } = await import('../middleware/rateLimitStore.js');
const { rateLimit } = await import('express-rate-limit');
const { default: express } = await import('express');
const { default: request } = await import('supertest');

describe('without Redis', () => {
  test('redisStatus() reports disabled', () => {
    expect(redisStatus()).toBe('disabled');
  });

  test('cached() reads straight from the loader every time (BYPASS)', async () => {
    const load = jest.fn().mockResolvedValue('from postgres');

    expect(await cached('k', 60, load)).toEqual({ value: 'from postgres', cache: 'BYPASS' });
    expect(await cached('k', 60, load)).toEqual({ value: 'from postgres', cache: 'BYPASS' });
    expect(load).toHaveBeenCalledTimes(2);
  });

  test('invalidate() is a no-op instead of an error', async () => {
    await expect(invalidate('catalog:')).resolves.toBeUndefined();
  });

  test('rate limits still apply, counted in this process', async () => {
    const app = express();
    app.use(rateLimit({ store: rateLimitStore('fallback'), windowMs: 60_000, limit: 2 }));
    app.get('/', (_req, res) => res.send('ok'));

    const statuses = [];
    for (let i = 0; i < 3; i++) statuses.push((await request(app).get('/')).status);
    expect(statuses).toEqual([200, 200, 429]);
  });
});
