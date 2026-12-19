// ── Live updates: the receiving side ──────────────────────────────────────
// Keeps this process's open event streams (one per browser tab) and forwards
// Redis messages for their users. One Redis connection subscribes for the
// whole process: a channel per *connected* user, dropped when their last tab
// closes, so an instance only hears about its own users.
import { getRedis } from '../config/redis.js';
import { userChannel } from './publish.js';

const HEARTBEAT_MS = 15_000;     // below CloudFront's 30 s "no data" timeout
const MAX_STREAMS_PER_USER = 5;  // tabs; the oldest is closed past this

/** userId → Set<res> */
const streams = new Map();
let subscriber = null;
let heartbeat = null;

const send = (res, type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);

// One listener for every channel; node-redis calls it with (message, channel).
function onMessage(message, channel) {
  const userId = channel.slice('user:'.length);
  let event;
  try { event = JSON.parse(message); } catch { return; }
  for (const res of streams.get(userId) ?? []) send(res, event.type ?? 'message', event);
}

// Kept as a promise so two tabs connecting at the same moment share one
// connection instead of each creating one.
function getSubscriber() {
  if (subscriber) return subscriber;
  const redis = getRedis();
  if (!redis?.isReady) return Promise.reject(new Error('Redis is not available'));
  // A subscribed connection can't run other commands: it needs its own.
  const sub = redis.duplicate();
  sub.on('error', () => { /* the main client logs Redis errors */ });
  subscriber = sub.connect().then(() => sub, (err) => {
    subscriber = null;   // let the next stream try again
    throw err;
  });
  return subscriber;
}

function startHeartbeat() {
  if (heartbeat) return;
  // A comment line (": …") is ignored by browsers but keeps proxies from
  // closing a quiet connection, and reveals dead connections to us.
  heartbeat = setInterval(() => {
    for (const set of streams.values()) for (const res of set) res.write(': ping\n\n');
  }, HEARTBEAT_MS);
  heartbeat.unref();
}

/**
 * Register an open stream. Resolves once subscribed; throws if Redis is down.
 * @returns {() => Promise<void>} call when the stream closes
 */
export async function addStream(userId, res) {
  const sub = await getSubscriber();
  let set = streams.get(userId);
  if (!set) {
    set = new Set();
    streams.set(userId, set);
    await sub.subscribe(userChannel(userId), onMessage);
  }
  set.add(res);
  if (set.size > MAX_STREAMS_PER_USER) set.values().next().value.end();   // oldest tab
  startHeartbeat();

  return async () => {
    set.delete(res);
    if (set.size === 0 && streams.get(userId) === set) {
      streams.delete(userId);
      await sub.unsubscribe(userChannel(userId), onMessage).catch(() => {});
    }
  };
}

export { send as sendEvent };

/** How many streams are open in this process (for tests and /health). */
export const openStreamCount = () => [...streams.values()].reduce((n, s) => n + s.size, 0);

/**
 * Shutdown: end every stream so the server can close. Browsers reconnect
 * by themselves, to another instance if there is one.
 */
export async function closeAllStreams() {
  for (const set of streams.values()) for (const res of set) res.end();
  streams.clear();
  clearInterval(heartbeat);
  heartbeat = null;
  if (subscriber) {
    const pending = subscriber;
    subscriber = null;
    const s = await pending.catch(() => null);
    if (s) await s.close().catch(() => s.destroy());
  }
}
