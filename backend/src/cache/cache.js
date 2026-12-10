import { getRedis, isRedisReady } from '../config/redis.js';

// ── Read-through cache ────────────────────────────────────────────────────
// cached(key, ttlSeconds, load):
//   1. Look for `key` in Redis. Found (a "hit") → return it, no database work.
//   2. Not found (a "miss") → run load() against Postgres, store the result in
//      Redis for ttlSeconds, return it.
//
// Only cache data that is the same for every user and fine to be a little
// stale (the catalog). The TTL is the most stale it can ever be; writes that
// change the data call invalidate() so readers see the change at once.
//
// Redis being down never breaks a request: every Redis error is treated as a
// miss and the data comes from Postgres.
//
// Returns { value, cache } where cache is 'HIT', 'MISS' or 'BYPASS' (no Redis),
// which controllers send as an X-Cache header so you can watch it work.

const KEY_PREFIX = 'cache:';

export async function cached(key, ttlSeconds, load) {
  const redis = getRedis();
  if (!redis || !isRedisReady()) {
    return { value: await load(), cache: 'BYPASS' };
  }

  const fullKey = KEY_PREFIX + key;
  try {
    const hit = await redis.get(fullKey);
    if (hit !== null) return { value: JSON.parse(hit), cache: 'HIT' };
  } catch {
    return { value: await load(), cache: 'BYPASS' };
  }

  const value = await load();
  // Don't make the caller wait for the write, and don't fail if it fails.
  redis.set(fullKey, JSON.stringify(value), { EX: ttlSeconds }).catch(() => {});
  return { value, cache: 'MISS' };
}

// Deletes every cached key that starts with `prefix` (e.g. 'catalog:').
// SCAN walks the keyspace in small batches instead of KEYS, which would block
// Redis while it lists everything.
export async function invalidate(prefix) {
  const redis = getRedis();
  if (!redis || !isRedisReady()) return;
  try {
    for await (const keys of redis.scanIterator({ MATCH: `${KEY_PREFIX}${prefix}*`, COUNT: 100 })) {
      if (keys.length) await redis.del(keys);
    }
  } catch (err) {
    console.error('Cache invalidation failed:', err.message);
  }
}
