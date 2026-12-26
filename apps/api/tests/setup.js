// Set test environment variables BEFORE importing app/config modules.
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-key-at-least-32-chars';
process.env.WEBHOOK_SECRET = process.env.WEBHOOK_SECRET || 'whsec_aiopen_r2_test';
process.env.MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27019/tomato_live_test?replicaSet=rs0';
process.env.REDIS_URL = process.env.REDIS_URL || 'redis://127.0.0.1:6380';
process.env.ENABLE_EVAL_ENDPOINT = 'true';
process.env.BCRYPT_ROUNDS = '4';
process.env.OFFER_TTL_SEC = process.env.OFFER_TTL_SEC || '30';
process.env.AI_PROVIDER = 'none';

import mongoose from 'mongoose';
import request from 'supertest';
import { connectDatabase, disconnectDatabase, syncIndexes } from '../src/config/database.js';
import { closeAllRedis, getRedis } from '../src/infrastructure/redis/client.js';
import { closeQueues } from '../src/infrastructure/queue/queues.js';
import { createApp } from '../src/app.js';

export const app = createApp();
export const api = () => request(app);

export async function setupTestEnv() {
  await connectDatabase();
  await syncIndexes();
  await getRedis().ping();
}

export async function resetTestState() {
  // Use the native MongoDB collection interface for test-only cleanup so
  // OrderEvent's Mongoose pre-deleteMany immutability guard stays intact in production.
  const collections = await mongoose.connection.db.listCollections().toArray();
  await Promise.all(
    collections.map((c) => mongoose.connection.db.collection(c.name).deleteMany({})),
  );
  await getRedis().flushdb();
}

export async function teardownTestEnv() {
  await closeQueues();
  await closeAllRedis();
  await disconnectDatabase();
}
