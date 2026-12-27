import Redis from 'ioredis';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';

const connections = new Set();
let shared;

function retryStrategy(times) {
  // Exponential backoff capped at 5s; never give up (connection recovery).
  return Math.min(100 * 2 ** times, 5000);
}

/**
 * Creates a new Redis connection. BullMQ requires `maxRetriesPerRequest: null`
 * on its connections, which is also what we want for pub/sub subscribers.
 */
export function createRedisConnection(name = 'default', { forBullMQ = false } = {}) {
  const isTls = env.REDIS_URL.startsWith('rediss://');
  let servername = env.REDIS_HOST || undefined;
  if (!servername && isTls) {
    try {
      servername = new URL(env.REDIS_URL).hostname;
    } catch {
      servername = undefined;
    }
  }
  const tls = isTls ? { ...(servername ? { servername } : {}) } : undefined;

  const conn = new Redis(env.REDIS_URL, {
    connectionName: `tomato:${name}`,
    maxRetriesPerRequest: forBullMQ ? null : 3,
    enableReadyCheck: true,
    tls,
    retryStrategy,
    reconnectOnError: (err) => err.message.includes('READONLY'),
  });
  conn.on('error', (err) => logger.error({ err: err.message, name }, 'Redis error'));
  conn.on('reconnecting', () => logger.warn({ name }, 'Redis reconnecting'));
  connections.add(conn);
  conn.once('end', () => connections.delete(conn));
  return conn;
}

/** Shared command connection for the current process. */
export function getRedis() {
  if (!shared) shared = createRedisConnection('shared');
  return shared;
}

export async function isRedisReady() {
  try {
    return (await getRedis().ping()) === 'PONG';
  } catch {
    return false;
  }
}

export async function closeAllRedis() {
  const all = [...connections];
  shared = undefined;
  await Promise.allSettled(all.map((c) => c.quit().catch(() => c.disconnect())));
  connections.clear();
}
