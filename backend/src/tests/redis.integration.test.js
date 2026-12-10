/**
 * @fileoverview Integration tests for Redis: the read-through cache and the
 * shared rate-limit store, against a real Redis.
 *
 * Needs TEST_REDIS_URL (e.g. redis://localhost:6379 with `docker compose up
 * redis`); skipped otherwise. It's a separate variable from REDIS_URL so the
 * other test files, which mock the database, never talk to Redis.
 */

import { describe, test, expect, beforeAll, afterAll, jest } from '@jest/globals';

const REDIS = process.env.TEST_REDIS_URL;
const describeIfRedis = REDIS ? describe : describe.skip;

// Jest runs every test file in one process (--runInBand), so restore
// REDIS_URL afterwards instead of leaking it into the next file.
const previousRedisUrl = process.env.REDIS_URL;
if (REDIS) process.env.REDIS_URL = REDIS;

const { getRedis, isRedisReady, closeRedis } = await import('../config/redis.js');
const { cached, invalidate } = await import('../cache/cache.js');
const { rateLimitStore } = await import('../middleware/rateLimitStore.js');
const { rateLimit } = await import('express-rate-limit');
const { default: express } = await import('express');
const { default: request } = await import('supertest');

// A unique namespace per run, so reruns never see each other's keys.
const RUN = `test-${Date.now()}`;

async function waitForRedis(timeoutMs = 3_000) {
  getRedis();
  const deadline = Date.now() + timeoutMs;
  while (!isRedisReady()) {
    if (Date.now() > deadline) throw new Error(`Redis not reachable at ${REDIS}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

describeIfRedis('Redis (integration)', () => {
  beforeAll(() => waitForRedis());

  afterAll(async () => {
    await invalidate(`${RUN}:`);
    for await (const keys of getRedis().scanIterator({ MATCH: `rl:${RUN}*`, COUNT: 100 })) {
      if (keys.length) await getRedis().del(keys);
    }
    await closeRedis();
    if (previousRedisUrl === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = previousRedisUrl;
  });

  describe('cached()', () => {
    test('first read is a MISS that runs the loader; the second is a HIT that does not', async () => {
      const load = jest.fn().mockResolvedValue([{ id: 1, name: 'Plumbing' }]);
      const key = `${RUN}:categories`;

      const first = await cached(key, 60, load);
      expect(first).toEqual({ value: [{ id: 1, name: 'Plumbing' }], cache: 'MISS' });

      // The write after a miss isn't awaited by cached(); give it a moment.
      await new Promise((r) => setTimeout(r, 50));

      const second = await cached(key, 60, load);
      expect(second).toEqual({ value: [{ id: 1, name: 'Plumbing' }], cache: 'HIT' });
      expect(load).toHaveBeenCalledTimes(1);
    });

    test('entries expire: the key is stored with the requested TTL', async () => {
      const key = `${RUN}:ttl`;
      await cached(key, 30, async () => 'value');
      await new Promise((r) => setTimeout(r, 50));

      const ttl = await getRedis().ttl(`cache:${key}`);
      expect(ttl).toBeGreaterThan(0);
      expect(ttl).toBeLessThanOrEqual(30);
    });

    test('null results are cached too, so missing rows are not re-queried', async () => {
      const load = jest.fn().mockResolvedValue(null);
      const key = `${RUN}:missing`;
      await cached(key, 60, load);
      await new Promise((r) => setTimeout(r, 50));

      const again = await cached(key, 60, load);
      expect(again).toEqual({ value: null, cache: 'HIT' });
      expect(load).toHaveBeenCalledTimes(1);
    });

    test('invalidate(prefix) removes matching entries, so the next read is a MISS', async () => {
      const load = jest.fn().mockResolvedValue('v');
      const key = `${RUN}:inv:a`;
      await cached(key, 60, load);
      await new Promise((r) => setTimeout(r, 50));

      await invalidate(`${RUN}:inv:`);

      const after = await cached(key, 60, load);
      expect(after.cache).toBe('MISS');
      expect(load).toHaveBeenCalledTimes(2);
    });
  });

  describe('rate-limit store', () => {
    // Each call builds a separate Express app with its own limiter: the same
    // as two API containers behind a load balancer.
    const makeInstance = (name) => {
      const app = express();
      app.use(rateLimit({ store: rateLimitStore(name), windowMs: 60_000, limit: 3 }));
      app.get('/', (_req, res) => res.send('ok'));
      return app;
    };

    test('two instances share one counter: the 4th request is blocked on either', async () => {
      const name = `${RUN}-shared`;
      const a = makeInstance(name);
      const b = makeInstance(name);

      // Alternate instances, like a round-robin load balancer would.
      const statuses = [];
      for (const app of [a, b, a, b]) statuses.push((await request(app).get('/')).status);

      // With per-instance memory counters this would be [200, 200, 200, 200]:
      // each instance would only have seen 2 requests.
      expect(statuses).toEqual([200, 200, 200, 429]);
    });

    test('counters are stored in Redis with an expiry, under the limiter prefix', async () => {
      const name = `${RUN}-expiry`;
      await request(makeInstance(name)).get('/');

      const keys = [];
      for await (const batch of getRedis().scanIterator({ MATCH: `rl:${name}:*`, COUNT: 100 })) keys.push(...batch);
      expect(keys).toHaveLength(1);

      const pttl = await getRedis().pTTL(keys[0]);
      expect(pttl).toBeGreaterThan(0);
      expect(pttl).toBeLessThanOrEqual(60_000);
    });
  });
});
