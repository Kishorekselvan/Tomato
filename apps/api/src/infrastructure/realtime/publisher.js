import { v4 as uuid } from 'uuid';
import { REDIS_KEYS } from '#shared/constants/index.js';
import { getRedis } from '../redis/client.js';
import { logger } from '../../config/logger.js';

/**
 * Publishes a realtime event on Redis Pub/Sub. Every API instance subscribes to the
 * channel and forwards the event to its *local* Socket.IO sockets and SSE streams.
 * Workers use this to reach clients without holding Socket.IO servers themselves.
 */
export function buildEvent(type, data = {}) {
  return { eventId: uuid(), type, timestamp: new Date().toISOString(), ...data };
}

export async function publishRealtime(rooms, type, data = {}, redis = getRedis()) {
  const event = buildEvent(type, data);
  const message = JSON.stringify({ rooms: [].concat(rooms), event });
  try {
    await redis.publish(REDIS_KEYS.REALTIME_CHANNEL, message);
  } catch (err) {
    logger.warn({ err: err.message, type }, 'Realtime publish failed');
  }
  return event;
}
