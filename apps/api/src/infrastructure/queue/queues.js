import { Queue } from 'bullmq';
import { QUEUES } from '#shared/constants/index.js';
import { createRedisConnection } from '../redis/client.js';

const queues = new Map();
let connection;

export const DEFAULT_JOB_OPTIONS = Object.freeze({
  attempts: 5,
  backoff: { type: 'exponential', delay: 1000 },
  removeOnComplete: { age: 3600, count: 5000 },
  removeOnFail: { age: 7 * 24 * 3600 },
});

function getConnection() {
  if (!connection) connection = createRedisConnection('bullmq-producer', { forBullMQ: true });
  return connection;
}

export function getQueue(name) {
  if (!Object.values(QUEUES).includes(name)) throw new Error(`Unknown queue ${name}`);
  if (!queues.has(name)) {
    queues.set(name, new Queue(name, { connection: getConnection(), defaultJobOptions: DEFAULT_JOB_OPTIONS }));
  }
  return queues.get(name);
}

/** BullMQ custom job ids may not contain ':' — normalise deterministic ids. */
export function jobId(...parts) {
  return parts.map((p) => String(p).replace(/:/g, '_')).join('__');
}

export async function enqueue(queueName, jobName, data, opts = {}) {
  return getQueue(queueName).add(jobName, data, opts);
}

export async function closeQueues() {
  await Promise.allSettled([...queues.values()].map((q) => q.close()));
  queues.clear();
  if (connection) {
    await connection.quit().catch(() => connection.disconnect());
    connection = undefined;
  }
}

export async function queueCounts() {
  const out = {};
  for (const name of Object.values(QUEUES)) {
    out[name] = await getQueue(name).getJobCounts('waiting', 'active', 'delayed', 'failed', 'completed');
  }
  return out;
}
