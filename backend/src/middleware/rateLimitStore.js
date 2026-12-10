import { MemoryStore } from 'express-rate-limit';
import RedisStore from 'rate-limit-redis';
import { getRedis, isRedisReady } from '../config/redis.js';

// ── Rate-limit store: Redis, falling back to memory ───────────────────────
// express-rate-limit keeps its counters in a "store". The default store is
// this process's memory, which is wrong once there are several instances:
// behind a load balancer with 3 instances, a client gets 3× the limit, and a
// restart resets every count. With Redis, all instances share one counter.
//
// If Redis is unreachable we don't want to either
//   - block every login (fail closed), or
//   - drop rate limiting entirely (fail open),
// so each request falls back to a per-instance memory counter: weaker, but
// still a limit. When Redis comes back, counting moves back to it.

class RedisWithMemoryFallback {
  constructor(prefix) {
    this.prefix = prefix;   // also tells express-rate-limit the stores are distinct
    this.memory = new MemoryStore();
    const redis = getRedis();
    this.redis = redis
      ? new RedisStore({ prefix, sendCommand: (...args) => redis.sendCommand(args) })
      : null;
  }

  async init(options) {
    this.memory.init(options);
    // Loads the Lua scripts into Redis. If Redis isn't reachable yet, the
    // store reloads them on first use, so a failure here is fine to ignore.
    await this.redis?.init(options).catch(() => {});
  }

  // Runs `op` against Redis when it's connected, otherwise (or if the Redis
  // call fails) against the memory store.
  async #use(op) {
    if (this.redis && isRedisReady()) {
      try {
        return await op(this.redis);
      } catch {
        // Fall through to memory.
      }
    }
    return op(this.memory);
  }

  get(key)       { return this.#use((s) => s.get(key)); }
  increment(key) { return this.#use((s) => s.increment(key)); }
  decrement(key) { return this.#use((s) => s.decrement(key)); }
  resetKey(key)  { return this.#use((s) => s.resetKey(key)); }

  // Stops the memory store's cleanup timer.
  shutdown() { this.memory.shutdown(); }
}

export const rateLimitStore = (name) => new RedisWithMemoryFallback(`rl:${name}:`);
