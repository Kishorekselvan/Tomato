import 'dotenv/config';
import { Worker } from 'bullmq';
import { ORDER_STATUS, QUEUES, REDIS_KEYS, ROLES } from '#shared/constants/index.js';
import { connectDatabase, disconnectDatabase, syncIndexes } from '../apps/api/src/config/database.js';
import { closeAllRedis, createRedisConnection, getRedis } from '../apps/api/src/infrastructure/redis/client.js';
import { closeQueues, queueCounts } from '../apps/api/src/infrastructure/queue/queues.js';
import { processOutboxBatch } from '../apps/api/src/infrastructure/events/outbox.service.js';
import { OutboxEvent } from '../apps/api/src/infrastructure/events/outbox.model.js';
import { evalService } from '../apps/api/src/modules/eval/eval.service.js';
import { User } from '../apps/api/src/modules/users/user.model.js';
import { Customer } from '../apps/api/src/modules/customers/customer.model.js';
import { Restaurant } from '../apps/api/src/modules/restaurants/restaurant.model.js';
import { Order } from '../apps/api/src/modules/orders/order.model.js';
import { OrderEvent } from '../apps/api/src/modules/orders/orderEvent.model.js';
import { Offer } from '../apps/api/src/modules/dispatch/offer.model.js';
import { Rider } from '../apps/api/src/modules/riders/rider.model.js';
import { dispatchService } from '../apps/api/src/modules/dispatch/dispatch.service.js';
import { orderStateMachine } from '../apps/api/src/modules/orders/order.stateMachine.js';
import { processDispatchJob } from '../apps/worker/src/processors/dispatch.processor.js';
import { processOfferExpiryJob } from '../apps/worker/src/processors/offerExpiry.processor.js';

const RIDER_COUNT = Number(process.env.BENCH_RIDERS || 100);
const ORDER_COUNT = Number(process.env.BENCH_ORDERS || 300);
const RIDER_CAPACITY = Number(process.env.BENCH_CAPACITY || 2);
const TARGET_MS = Number(process.env.BENCH_DEADLINE_MS || 120_000);

async function cleanupBenchmarkData({ riderIds = [], restaurantIds = [], customerIds = [], orderIds = [] }, redis) {
  const allActorIds = [...riderIds, ...restaurantIds, ...customerIds];
  if (orderIds.length) {
    const offerIds = (await Offer.find({ orderId: { $in: orderIds } }, { _id: 1 }).lean()).map((o) => String(o._id));
    await Promise.all([
      Offer.deleteMany({ orderId: { $in: orderIds } }),
      Order.collection.deleteMany({ _id: { $in: orderIds.map((id) => Order.base.Types.ObjectId.createFromHexString(id)) } }),
      OrderEvent.collection.deleteMany({ orderId: { $in: orderIds.map((id) => Order.base.Types.ObjectId.createFromHexString(id)) } }),
      OutboxEvent.deleteMany({ aggregateId: { $in: [...orderIds, ...offerIds] } }),
    ]);
  }
  if (allActorIds.length) {
    await Promise.all([
      User.deleteMany({ _id: { $in: allActorIds } }),
      Rider.deleteMany({ _id: { $in: riderIds } }),
      Restaurant.deleteMany({ _id: { $in: restaurantIds } }),
      Customer.deleteMany({ _id: { $in: customerIds } }),
    ]);
  }
  if (riderIds.length) {
    const pipe = redis.pipeline();
    pipe.zrem(REDIS_KEYS.RIDER_GEO, ...riderIds);
    pipe.zrem(REDIS_KEYS.RIDER_PRESENCE, ...riderIds);
    for (const rid of riderIds) {
      pipe.del(REDIS_KEYS.riderLocation(rid));
      pipe.del(REDIS_KEYS.riderTrail(rid));
      pipe.del(REDIS_KEYS.riderOrders(rid));
    }
    await pipe.exec();
  }
}

async function runBenchmark() {
  await connectDatabase();
  await syncIndexes();
  const redis = getRedis();
  await redis.ping();

  const startedAt = Date.now();
  let createdIds = { riderIds: [], restaurantIds: [], customerIds: [], orderIds: [] };

  try {
    // 1. Provision isolated benchmark actors (100 riders capacity=2, 10 restaurants, 300 customers)
    const actors = await evalService.createActors({
      riders: RIDER_COUNT,
      restaurants: 10,
      customers: ORDER_COUNT,
      near: { lat: 13.0827, lng: 80.2707 },
      rider_capacity: RIDER_CAPACITY,
    });

    const riderIds = actors.riders.map((r) => r.id);
    const restaurantIds = actors.restaurants.map((r) => r.id);
    const customerIds = actors.customers.map((c) => c.id);
    createdIds = { riderIds, restaurantIds, customerIds, orderIds: [] };

    const restDocs = await Restaurant.find({ _id: { $in: restaurantIds } }).lean();
    const restLocMap = new Map(restDocs.map((r) => [String(r._id), r.location]));

    // 2. Seed 300 READY orders + outbox events across the 10 benchmark restaurants
    const orderDocs = Array.from({ length: ORDER_COUNT }, (_, i) => {
      const restId = restaurantIds[i % restaurantIds.length];
      return {
        customerId: customerIds[i],
        restaurantId: restId,
        items: [{ name: 'Benchmark Biryani', price: 250, quantity: 1 }],
        total: 250,
        status: ORDER_STATUS.READY,
        pickupLocation: restLocMap.get(restId) || { lat: 13.0827, lng: 80.2707 },
        deliveryLocation: { lat: 13.095, lng: 80.285 },
        placedAt: new Date(),
        acceptedAt: new Date(),
        readyAt: new Date(),
      };
    });
    const inserted = await Order.insertMany(orderDocs);
    const orderIds = inserted.map((o) => String(o._id));
    createdIds.orderIds = orderIds;

    await OutboxEvent.insertMany(
      inserted.map((o) => ({
        type: 'DISPATCH_REQUESTED',
        aggregateType: 'Order',
        aggregateId: String(o._id),
        payload: { orderId: String(o._id), attempt: 1, delayMs: 0 },
      })),
    );

    // 3. Start 2 parallel BullMQ dispatch workers + expiry worker + outbox loop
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

    const outboxTimer = setInterval(() => {
      processOutboxBatch({ limit: 500 }).catch(() => {});
    }, 100);
    await processOutboxBatch({ limit: 500 });

    // 4. Realistic capacity turnover loop scoped strictly to benchmark orders
    const deadline = startedAt + TARGET_MS;
    const acceptedOfferIds = new Set();
    let acceptedTotal = 0;
    let deliveredTotal = 0;

    try {
      while (deliveredTotal < ORDER_COUNT && Date.now() < deadline) {
        const pendingOffers = await Offer.find({
          orderId: { $in: orderIds },
          status: 'PENDING',
          expiresAt: { $gt: new Date() },
        })
          .limit(100)
          .lean();

        if (pendingOffers.length) {
          await Promise.all(
            pendingOffers.map(async (off) => {
              const oid = String(off._id);
              if (acceptedOfferIds.has(oid)) return;
              acceptedOfferIds.add(oid);
              try {
                await dispatchService.acceptOffer(
                  { id: String(off.riderId), role: ROLES.RIDER },
                  String(off.riderId),
                  oid,
                );
                acceptedTotal += 1;
              } catch {
                // Offer expired or lost race
              }
            }),
          );
        }

        const assignedReady = await Order.find({
          _id: { $in: orderIds },
          status: ORDER_STATUS.READY,
          assignedRiderId: { $ne: null },
        })
          .limit(80)
          .lean();

        if (assignedReady.length) {
          await Promise.all(
            assignedReady.map((o) =>
              orderStateMachine
                .transitionOrder({
                  orderId: o._id,
                  toStatus: ORDER_STATUS.PICKED_UP,
                  actor: { id: String(o.assignedRiderId), role: ROLES.RIDER },
                })
                .catch(() => {}),
            ),
          );
        }

        const pickedUp = await Order.find({ _id: { $in: orderIds }, status: ORDER_STATUS.PICKED_UP }).limit(80).lean();
        if (pickedUp.length) {
          await Promise.all(
            pickedUp.map(async (o) => {
              try {
                await orderStateMachine.transitionOrder({
                  orderId: o._id,
                  toStatus: ORDER_STATUS.DELIVERED,
                  actor: { id: String(o.assignedRiderId), role: ROLES.RIDER },
                });
                deliveredTotal += 1;
              } catch {
                // ignore concurrent transition
              }
            }),
          );
        }

        if (deliveredTotal < ORDER_COUNT) {
          await new Promise((r) => setTimeout(r, 80));
        }
      }
    } finally {
      clearInterval(outboxTimer);
    }

    const totalElapsedMs = Date.now() - startedAt;

    // 5. Verify all safety invariants scoped to benchmark entities
    const [doubleAssigned, riders, expiredOffersCount, pendingOrders, counts] = await Promise.all([
      Offer.aggregate([
        { $match: { orderId: { $in: inserted.map((o) => o._id) }, status: 'ACCEPTED' } },
        { $group: { _id: '$orderId', count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } },
      ]),
      Rider.find({ _id: { $in: riderIds } }).lean(),
      Offer.countDocuments({ orderId: { $in: orderIds }, status: 'EXPIRED' }),
      Order.countDocuments({ _id: { $in: orderIds }, status: ORDER_STATUS.READY, assignedRiderId: null }),
      queueCounts(),
    ]);

    const capacityViolations = riders.filter((r) => r.activeOrders + r.reservedSlots > r.capacity).length;
    const negativeCounters = riders.filter((r) => r.activeOrders < 0 || r.reservedSlots < 0).length;
    const failedJobs = counts[QUEUES.DISPATCH]?.failed || 0;

    dispatchLatencies.sort((a, b) => a - b);
    const p50 = dispatchLatencies[Math.floor(dispatchLatencies.length * 0.5)] || 0;
    const p95 = dispatchLatencies[Math.floor(dispatchLatencies.length * 0.95)] || 0;
    const avg = dispatchLatencies.length
      ? Math.round(dispatchLatencies.reduce((s, x) => s + x, 0) / dispatchLatencies.length)
      : 0;

    const targetMet = deliveredTotal === ORDER_COUNT && totalElapsedMs <= TARGET_MS;
    const invariantsOk = doubleAssigned.length === 0 && capacityViolations === 0 && negativeCounters === 0;

    const report = {
      riders: RIDER_COUNT,
      orders: ORDER_COUNT,
      rider_capacity: RIDER_CAPACITY,
      target_deadline_ms: TARGET_MS,
      target_120s_met: targetMet,
      successful_assignments: acceptedTotal,
      delivered_orders: deliveredTotal,
      pending_orders: pendingOrders,
      expired_offers: expiredOffersCount,
      total_elapsed_ms: totalElapsedMs,
      throughput_orders_per_sec: +(deliveredTotal / (totalElapsedMs / 1000)).toFixed(2),
      dispatch_latency_ms: { avg, p50, p95 },
      double_assignment_count: doubleAssigned.length,
      capacity_violation_count: capacityViolations,
      negative_counter_count: negativeCounters,
      failed_jobs: failedJobs,
    };

    // eslint-disable-next-line no-console
    console.log('BENCHMARK_REPORT:', JSON.stringify(report, null, 2));

    await Promise.allSettled(workers.map((w) => w.close()));

    if (!invariantsOk || !targetMet) {
      process.exitCode = 1;
    }
  } finally {
    await cleanupBenchmarkData(createdIds, redis).catch(() => {});
    await closeQueues();
    await closeAllRedis();
    await disconnectDatabase();
  }
}

runBenchmark().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(err);
  process.exit(1);
});
