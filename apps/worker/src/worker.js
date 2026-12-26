import { Worker } from 'bullmq';
import { QUEUES } from '#shared/constants/index.js';
import { env } from '../../api/src/config/env.js';
import { logger } from '../../api/src/config/logger.js';
import { connectDatabase, disconnectDatabase, syncIndexes } from '../../api/src/config/database.js';
import { createRedisConnection, closeAllRedis, getRedis } from '../../api/src/infrastructure/redis/client.js';
import { closeQueues, enqueue } from '../../api/src/infrastructure/queue/queues.js';
import { processDispatchJob } from './processors/dispatch.processor.js';
import { processOfferExpiryJob } from './processors/offerExpiry.processor.js';
import { processPaymentJob } from './processors/payment.processor.js';
import { processNotificationJob } from './processors/notification.processor.js';
import { processEtaJob } from './processors/eta.processor.js';
import { processDelayJob } from './processors/delay.processor.js';
import { startSchedulers } from './schedulers/sweeper.js';

const workers = [];
let stopSchedulers;

function spawnWorker(queueName, processor, concurrency = 8) {
  const connection = createRedisConnection(`worker-${queueName}`, { forBullMQ: true });
  const w = new Worker(queueName, processor, { connection, concurrency });

  w.on('failed', async (job, err) => {
    logger.error({ queue: queueName, jobId: job?.id, attemptsMade: job?.attemptsMade, err: err.message }, 'Job failed');
    if (job && job.attemptsMade >= (job.opts?.attempts || 5)) {
      await enqueue(QUEUES.DEAD_LETTER, 'job-failed', {
        sourceQueue: queueName,
        jobId: job.id,
        data: job.data,
        error: err.message,
      }).catch(() => {});
    }
  });

  w.on('error', (err) => logger.error({ queue: queueName, err: err.message }, 'Worker error'));
  workers.push(w);
  return w;
}

async function start() {
  process.env.SERVICE_NAME = 'tomato-worker';
  await connectDatabase();
  await syncIndexes();
  await getRedis().ping();

  spawnWorker(QUEUES.DISPATCH, processDispatchJob, env.DISPATCH_CONCURRENCY);
  spawnWorker(QUEUES.OFFER_EXPIRY, processOfferExpiryJob, 8);
  spawnWorker(QUEUES.PAYMENT, processPaymentJob, 8);
  spawnWorker(QUEUES.NOTIFICATION, processNotificationJob, 16);
  spawnWorker(QUEUES.ETA, processEtaJob, 8);
  spawnWorker(QUEUES.DELAY, processDelayJob, 4);

  stopSchedulers = startSchedulers();
  logger.info({ concurrency: env.DISPATCH_CONCURRENCY }, 'Tomato Live worker started');
}

async function shutdown(signal) {
  logger.info({ signal }, 'Shutting down worker');
  const force = setTimeout(() => process.exit(1), 10_000);
  force.unref();

  try {
    if (stopSchedulers) stopSchedulers();
    await Promise.allSettled(workers.map((w) => w.close()));
    await closeQueues();
    await closeAllRedis();
    await disconnectDatabase();
    process.exit(0);
  } catch (err) {
    logger.error({ err }, 'Error during worker shutdown');
    process.exit(1);
  }
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

start().catch((err) => {
  logger.error({ err }, 'Fatal error starting worker');
  process.exit(1);
});
