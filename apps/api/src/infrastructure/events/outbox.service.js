import { v4 as uuid } from 'uuid';
import { QUEUES } from '#shared/constants/index.js';
import { OutboxEvent } from './outbox.model.js';
import { OUTBOX_ROUTES } from './outbox.routes.js';
import { enqueue, jobId } from '../queue/queues.js';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';

const LOCK_MS = 30_000;

/**
 * Inserts an outbox event inside the caller's transaction. Because the event commits
 * atomically with the business change, a crash after commit can never lose it.
 */
export async function recordOutbox(session, { type, aggregateType, aggregateId, payload = {} }) {
  if (!session) throw new Error('recordOutbox requires a transaction session');
  const [doc] = await OutboxEvent.create([{ type, aggregateType, aggregateId: String(aggregateId), payload }], {
    session,
  });
  return doc;
}

async function publishOne(event) {
  const routes = OUTBOX_ROUTES[event.type] || [];
  const data = {
    outboxId: String(event._id),
    type: event.type,
    aggregateId: event.aggregateId,
    payload: event.payload,
    occurredAt: event.createdAt,
  };
  for (const route of routes) {
    const delay = route.delay ? route.delay(event) : 0;
    // Deterministic job id: re-publishing the same outbox event (after a crash between
    // enqueue and the PUBLISHED update) is de-duplicated by BullMQ. Consumers are still
    // idempotent because queue de-duplication is not a correctness guarantee.
    await enqueue(route.queue, event.type, data, { jobId: jobId(route.queue, event._id), delay });
  }
}

function backoffMs(attempts) {
  return Math.min(500 * 2 ** attempts, 60_000);
}

async function publishClaimed(events) {
  let published = 0;
  await Promise.all(
    events.map(async (event) => {
      try {
        await publishOne(event);
        await OutboxEvent.updateOne(
          { _id: event._id, lockedBy: event.lockedBy },
          { $set: { status: 'PUBLISHED', publishedAt: new Date(), lockedBy: null, lockedUntil: null, lastError: null } },
        );
        published += 1;
      } catch (err) {
        const dead = event.attempts >= env.OUTBOX_MAX_ATTEMPTS;
        logger.error({ err: err.message, outboxId: String(event._id), dead }, 'Outbox publish failed');
        await OutboxEvent.updateOne(
          { _id: event._id },
          {
            $set: {
              status: dead ? 'FAILED' : 'PENDING',
              availableAt: new Date(Date.now() + backoffMs(event.attempts)),
              lockedBy: null,
              lockedUntil: null,
              lastError: err.message,
            },
          },
        ).catch(() => {});
        if (dead) {
          await enqueue(QUEUES.DEAD_LETTER, 'outbox', { outboxId: String(event._id), type: event.type, error: err.message }).catch(
            () => {},
          );
        }
      }
    }),
  );
  return published;
}

/**
 * Claims a batch of due events (safe with many concurrent pollers: the claim is a
 * conditional updateMany keyed by a unique lock token) and publishes them to BullMQ.
 */
export async function processOutboxBatch({ limit = env.OUTBOX_BATCH_SIZE, ids } = {}) {
  const now = new Date();
  const due = {
    status: 'PENDING',
    availableAt: { $lte: now },
    $or: [{ lockedUntil: null }, { lockedUntil: { $lt: now } }],
  };
  const filter = ids ? { ...due, _id: { $in: ids } } : due;
  const candidates = await OutboxEvent.find(filter, { _id: 1 }).sort({ createdAt: 1 }).limit(limit).lean();
  if (!candidates.length) return 0;

  const token = uuid();
  await OutboxEvent.updateMany(
    { ...due, _id: { $in: candidates.map((c) => c._id) } },
    { $set: { lockedBy: token, lockedUntil: new Date(Date.now() + LOCK_MS) }, $inc: { attempts: 1 } },
  );
  const claimed = await OutboxEvent.find({ lockedBy: token }).sort({ createdAt: 1 }).lean();
  return publishClaimed(claimed);
}

/**
 * Best-effort low-latency publish right after a transaction commits. If this fails
 * (or the process dies) the background poller delivers the events instead.
 */
export function publishSoon(events) {
  const ids = [].concat(events).filter(Boolean).map((e) => e._id);
  if (!ids.length) return;
  processOutboxBatch({ ids }).catch((err) => logger.warn({ err: err.message }, 'Immediate outbox publish deferred'));
}
