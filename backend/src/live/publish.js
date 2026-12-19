// ── Live updates: the sending side ────────────────────────────────────────
// Tells a user's open pages that something changed, via Redis pub/sub on the
// channel `user:<id>`. Every API instance subscribes to the channels of the
// users connected to it (src/live/hub.js) and forwards the message.
//
// Best effort: the change is already saved in Postgres. If Redis is down,
// pages still catch up on their next refresh or poll.
import { getRedis, isRedisReady } from '../config/redis.js';

export const userChannel = (userId) => `user:${userId}`;

/**
 * @param {string[]} userIds
 * @param {{ type: string } & Record<string, unknown>} event
 *   Ids and a status only: never names, notes or anything private. Pages
 *   reload the details through the normal API, which checks permissions.
 */
export async function publishToUsers(userIds, event) {
  const redis = getRedis();
  if (!redis || !isRedisReady()) return 0;
  const message = JSON.stringify(event);
  const unique = [...new Set(userIds.filter(Boolean))];
  try {
    await Promise.all(unique.map((id) => redis.publish(userChannel(id), message)));
    return unique.length;
  } catch (err) {
    console.error('⚠️  live update not sent:', err.message);
    return 0;
  }
}
