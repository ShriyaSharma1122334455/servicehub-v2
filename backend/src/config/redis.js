import { createClient } from 'redis';

// ── Redis client ──────────────────────────────────────────────────────────
// Redis holds state that every API instance must share: rate-limit counters
// and the catalog cache. Postgres stays the source of truth; Redis only holds
// data we can afford to lose, so the app keeps working (degraded) without it.
//
// One client per process, created on first use. If REDIS_URL is unset (unit
// tests, a quick local run) there is no client and callers fall back:
//   - rate limits are counted in this process's memory
//   - cache reads go straight to Postgres

let client = null;
let lastErrorLogAt = 0;

export function getRedis() {
  if (client || !process.env.REDIS_URL) return client;

  client = createClient({
    url: process.env.REDIS_URL,
    // While disconnected, fail commands immediately instead of queueing them.
    // A queued command would make the request hang until Redis came back;
    // failing fast lets the caller use its fallback right away.
    disableOfflineQueue: true,
    socket: {
      connectTimeout: 3_000,
      // Retry forever with exponential backoff, capped at 2 s, so the client
      // reconnects by itself when Redis comes back.
      reconnectStrategy: (retries) => Math.min(2 ** retries * 50, 2_000),
    },
  });

  // Without an 'error' listener a lost connection would crash the process.
  // The client emits one per reconnect attempt, so log at most every 30 s.
  client.on('error', (err) => {
    const now = Date.now();
    if (now - lastErrorLogAt > 30_000) {
      lastErrorLogAt = now;
      console.error('❌ Redis error (falling back until it reconnects):', err.message);
    }
  });
  client.on('ready', () => console.log('✅ Redis connected'));

  // Connect in the background. Requests made before it's ready use the
  // fallbacks above, so startup never waits on (or fails because of) Redis.
  client.connect().catch(() => { /* reported by the 'error' listener */ });

  return client;
}

// True when commands can be sent right now.
export const isRedisReady = () => Boolean(client?.isReady);

// For /api/health: 'up', 'down', or 'disabled' (no REDIS_URL).
export function redisStatus() {
  if (!process.env.REDIS_URL) return 'disabled';
  return isRedisReady() ? 'up' : 'down';
}

export async function closeRedis() {
  if (!client) return;
  const c = client;
  client = null;
  // close() lets in-flight commands finish; destroy() if we never connected.
  if (c.isOpen) await c.close().catch(() => c.destroy());
  else c.destroy();
}
