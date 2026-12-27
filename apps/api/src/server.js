import http from 'node:http';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { connectDatabase, disconnectDatabase, syncIndexes } from './config/database.js';
import { closeAllRedis, getRedis } from './infrastructure/redis/client.js';
import { closeQueues } from './infrastructure/queue/queues.js';
import { initRealtime, closeRealtime } from './infrastructure/realtime/socket.js';
import { createApp } from './app.js';

let server;

async function start() {
  await connectDatabase();
  await syncIndexes();
  await getRedis().ping();

  const app = createApp();
  server = http.createServer(app);
  await initRealtime(server);

  await new Promise((resolve) => server.listen(env.PORT, '0.0.0.0', resolve));
  logger.info({ port: env.PORT, host: '0.0.0.0', env: env.NODE_ENV }, 'Tomato Live API listening');
}

async function shutdown(signal) {
  logger.info({ signal }, 'Shutting down API server');
  const forceTimer = setTimeout(() => process.exit(1), 10_000);
  forceTimer.unref();

  try {
    if (server) {
      await new Promise((resolve) => server.close(() => resolve()));
    }
    await closeRealtime();
    await closeQueues();
    await closeAllRedis();
    await disconnectDatabase();
    process.exit(0);
  } catch (err) {
    logger.error({ err }, 'Error during shutdown');
    process.exit(1);
  }
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

start().catch((err) => {
  logger.error({ err }, 'Fatal error starting API');
  process.exit(1);
});
