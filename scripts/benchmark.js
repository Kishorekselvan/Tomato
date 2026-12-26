import 'dotenv/config';
import { Worker } from 'bullmq';
import { QUEUES, REDIS_KEYS } from '#shared/constants/index.js';
import { env } from '../apps/api/src/config/env.js';
import { connectDatabase, disconnectDatabase, syncIndexes } from '../apps/api/src/config/database.js';
import { closeAllRedis, createRedisConnection, getRedis } from '../apps/api/src/infrastructure/redis/client.js';
import { closeQueues, getQueue, queueCounts } from '../apps/api/src/infrastructure/queue/queues.js';
import { processOutboxBatch } from '../apps/api/src/infrastructure/events/outbox.service.js';
import { evalService } from '../apps/api/src/modules/eval/eval.service.js';
import { Order } from '../apps/api/src/modules/orders/order.model.js';
import { Offer } from '../apps/api/src/modules/dispatch/offer.model.js';
import { Rider } from '../apps/api/src/modules/riders/rider.model.js';
import { dispatchService } from '../apps/api/src/modules/dispatch/dispatch.service.js';
import { processDispatchJob } from '../apps/worker/src/processors/dispatch.processor.js';
import { processOfferExpiryJob } from '../apps/worker/src/processors/offerExpiry.processor.js';

const RIDER_COUNT = Number(process.env.BENCH_RIDERS || 100);
const ORDER_COUNT = Number(process.env.BENCH_ORDERS || 300);
const RIDER_CAPACITY = Number(process.env.BENCH_CAPACITY || 4); // 100*4=400 slots >= 300 orders

async function runBenchmark() {
  await connectDatabase();
  await syncIndexes();
  const redis = getRedis();
  await redis.ping();

  // Clean state for deterministic benchmark
  await Promise.all([
    Order.deleteMany({}),
    Offer.deleteMany({}),
    Rider.deleteMany({}),
    redis.flushdb(),
  ]);

  const startedAt = Date.now();

  // 1. Provision 100 riders, 10 restaurants, 300 customers
  const actors = await evalService.createActors({
    riders: RIDER_COUNT,
    restaurants: 10,
    customers: ORDER_COUNT,
    near: { lat: 13.0827, lng: 80.2707 },
    rider_capacity: RIDER_CAPACITY,
  });

  // 2. Seed 300 READY orders + outbox events across the 10 restaurants
  const { OutboxEvent } = await import('../apps/api/src/infrastructure/events/outbox.model.js');
  const { Restaurant } = await import('../apps/api/src/modules/restaurants/restaurant.model.js');
  await OutboxEvent.deleteMany({});
  const restDocs = await Restaurant.find({}).lean();
  const restLocMap = new Map(restDocs.map((r) => [String(r._id), r.location]));

  const orderDocs = Array.from({ length: ORDER_COUNT }, (_, i) => {
    const restId = actors.restaurants[i % actors.restaurants.length].id;
    return {
      customerId: actors.customers[i].id,
      restaurantId: restId,
      items: [{ name: 'Benchmark Biryani', price: 250, quantity: 1 }],
      total: 250,
      status: 'READY',
      pickupLocation: restLocMap.get(restId) || { lat: 13.0827, lng: 80.2707 },
      deliveryLocation: { lat: 13.095, lng: 80.285 },
      placedAt: new Date(),
      acceptedAt: new Date(),
      readyAt: new Date(),
    };
  });
  const inserted = await Order.insertMany(orderDocs);

  await OutboxEvent.insertMany(
    inserted.map((o) => ({
      type: 'DISPATCH_REQUESTED',
      aggregateType: 'Order',
      aggregateId: String(o._id),
      payload: { orderId: String(o._id), attempt: 1, delayMs: 0 },
    })),
  );

  // 3. Spin up 2 parallel BullMQ dispatch workers + expiry worker
  const dispatchLatencies = [];
  const workers = [
    new Worker(
      QUEUES.DISPATCH,
      async (job) => {
        const t0 = Date.now();
        const res = await processDispatchJob(job);
        dispatchLatencies.push(Date.now() - t0);
        return res;
      },
      { connection: createRedisConnection('bench-d1', { forBullMQ: true }), concurrency: 16 },
    ),
    new Worker(
      QUEUES.DISPATCH,
      async (job) => {
        const t0 = Date.now();
        const res = await processDispatchJob(job);
        dispatchLatencies.push(Date.now() - t0);
        return res;
      },
      { connection: createRedisConnection('bench-d2', { forBullMQ: true }), concurrency: 16 },
    ),
    new Worker(QUEUES.OFFER_EXPIRY, processOfferExpiryJob, {
      connection: createRedisConnection('bench-exp', { forBullMQ: true }),
      concurrency: 8,
    }),
  ];

  // Flush outbox into BullMQ
  const queueStart = Date.now();
  while ((await processOutboxBatch({ limit: 500 })) > 0) {
    // drain
  }

  // Wait for offers to be created and accept them as riders
  const deadline = Date.now() + 115_000;
  let acceptedTotal = 0;
  const acceptedOfferIds = new Set();

  while (acceptedTotal < ORDER_COUNT && Date.now() < deadline) {
    const pendingOffers = await Offer.find({ status: 'PENDING', expiresAt: { $gt: new Date() } }).lean();
    if (pendingOffers.length) {
      await Promise.all(
        pendingOffers.map(async (off) => {
          const oid = String(off._id);
          if (acceptedOfferIds.has(oid)) return;
          acceptedOfferIds.add(oid);
          try {
            await dispatchService.acceptOffer(
              { id: String(off.riderId), role: 'RIDER' },
              String(off.riderId),
              oid,
            );
            acceptedTotal += 1;
          } catch {
            // ignore if already accepted/expired
          }
        }),
      );
    }
    if (acceptedTotal < ORDER_COUNT) {
      await new Promise((r) => setTimeout(r, 150));
    }
  }

  const queueProcessingMs = Date.now() - queueStart;
  const totalElapsedMs = Date.now() - startedAt;

  // Verify invariants
  const [doubleAssigned, riders, counts] = await Promise.all([
    Offer.aggregate([
      { $match: { status: 'ACCEPTED' } },
      { $group: { _id: '$orderId', count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } },
    ]),
    Rider.find({}).lean(),
    queueCounts(),
  ]);

  const capacityViolations = riders.filter((r) => r.activeOrders + r.reservedSlots > r.capacity).length;
  dispatchLatencies.sort((a, b) => a - b);
  const p50 = dispatchLatencies[Math.floor(dispatchLatencies.length * 0.5)] || 0;
  const p95 = dispatchLatencies[Math.floor(dispatchLatencies.length * 0.95)] || 0;
  const avg = dispatchLatencies.length
    ? Math.round(dispatchLatencies.reduce((s, x) => s + x, 0) / dispatchLatencies.length)
    : 0;

  const report = {
    riders: RIDER_COUNT,
    orders: ORDER_COUNT,
    rider_capacity: RIDER_CAPACITY,
    accepted_orders: acceptedTotal,
    assignment_success_rate_pct: +((acceptedTotal / ORDER_COUNT) * 100).toFixed(2),
    total_elapsed_ms: totalElapsedMs,
    queue_processing_ms: queueProcessingMs,
    throughput_orders_per_sec: +(acceptedTotal / (totalElapsedMs / 1000)).toFixed(2),
    dispatch_latency_ms: { avg, p50, p95 },
    double_assignment_count: doubleAssigned.length,
    capacity_violation_count: capacityViolations,
    failed_jobs: counts[QUEUES.DISPATCH]?.failed || 0,
  };

  // eslint-disable-next-line no-console
  console.log('BENCHMARK_REPORT:', JSON.stringify(report, null, 2));

  await Promise.allSettled(workers.map((w) => w.close()));
  await closeQueues();
  await closeAllRedis();
  await disconnectDatabase();
}

runBenchmark().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(err);
  process.exit(1);
});
