import mongoose from 'mongoose';
import { env } from './env.js';
import { logger } from './logger.js';

mongoose.set('strictQuery', true);

let listenersBound = false;

function bindListeners() {
  if (listenersBound) return;
  listenersBound = true;
  const c = mongoose.connection;
  c.on('disconnected', () => logger.warn('MongoDB disconnected; driver will attempt to reconnect'));
  c.on('reconnected', () => logger.info('MongoDB reconnected'));
  c.on('error', (err) => logger.error({ err }, 'MongoDB connection error'));
}

/**
 * Connects to MongoDB with retry/backoff. The driver handles reconnection after the
 * initial connection is established; this loop covers the cold-start case where the
 * replica set is still initialising (e.g. under Docker Compose).
 */
export async function connectDatabase(uri = env.MONGO_URI, { retries = 30, delayMs = 2000 } = {}) {
  bindListeners();
  let attempt = 0;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    try {
      await mongoose.connect(uri, {
        serverSelectionTimeoutMS: 5000,
        maxPoolSize: 50,
        retryWrites: true,
      });
      logger.info({ host: mongoose.connection.host }, 'MongoDB connected');
      return mongoose.connection;
    } catch (err) {
      attempt += 1;
      if (attempt > retries) throw err;
      logger.warn({ attempt, err: err.message }, 'MongoDB connection failed, retrying');
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

export async function syncIndexes() {
  const names = mongoose.modelNames();
  for (const name of names) {
    await mongoose.model(name).syncIndexes();
  }
}

export async function disconnectDatabase() {
  await mongoose.disconnect();
}

export function isDatabaseReady() {
  return mongoose.connection.readyState === 1;
}

/**
 * Runs `fn` inside a MongoDB transaction. Transient errors (write conflicts between
 * concurrent dispatch workers) are retried automatically by `withTransaction`; any
 * error thrown by `fn` aborts the transaction and is re-thrown to the caller.
 */
export async function runInTransaction(fn) {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(
      async () => {
        result = await fn(session);
      },
      {
        readConcern: { level: 'snapshot' },
        writeConcern: { w: 'majority' },
        readPreference: 'primary',
      },
    );
    return result;
  } finally {
    await session.endSession();
  }
}
