import { Worker } from 'bullmq';
import { QUEUES } from '#shared/constants/index.js';
import { OutboxEvent } from '../../src/infrastructure/events/outbox.model.js';
import { processOutboxBatch } from '../../src/infrastructure/events/outbox.service.js';
import { createRedisConnection } from '../../src/infrastructure/redis/client.js';
import { Order } from '../../src/modules/orders/order.model.js';
import { Offer } from '../../src/modules/dispatch/offer.model.js';
import { processDispatchJob } from '../../../worker/src/processors/dispatch.processor.js';
import { api, setupTestEnv, resetTestState, teardownTestEnv } from '../setup.js';

beforeAll(setupTestEnv);
beforeEach(resetTestState);
afterAll(teardownTestEnv);

describe('RELIABILITY: TRANSACTIONAL OUTBOX RECOVERY', () => {
  test('recovers READY order after simulated API crash before BullMQ publish via outbox poller -> dispatch worker -> assignment', async () => {
    const evalRes = await api()
      .post('/api/eval/actors')
      .send({ riders: 1, restaurants: 1, customers: 1, near: { lat: 13.0827, lng: 80.2707 }, rider_capacity: 2 })
      .expect(201);
    const rider = evalRes.body.riders[0];

    // Simulate committed transaction where API crashed before enqueueing to BullMQ:
    // Order is READY and OutboxEvent(DISPATCH_REQUESTED) is PENDING in MongoDB.
    const [order] = await Order.insertMany([
      {
        customerId: evalRes.body.customers[0].id,
        restaurantId: evalRes.body.restaurants[0].id,
        items: [{ name: 'Biryani', price: 250, quantity: 1 }],
        total: 250,
        status: 'READY',
        pickupLocation: { lat: 13.0827, lng: 80.2707 },
        deliveryLocation: { lat: 13.095, lng: 80.285 },
        readyAt: new Date(),
      },
    ]);

    const [ob] = await OutboxEvent.insertMany([
      {
        type: 'DISPATCH_REQUESTED',
        aggregateType: 'Order',
        aggregateId: String(order._id),
        payload: { orderId: String(order._id), attempt: 1, delayMs: 0 },
        status: 'PENDING',
      },
    ]);

    const conn = createRedisConnection('test-outbox-worker', { forBullMQ: true });
    const worker = new Worker(QUEUES.DISPATCH, processDispatchJob, { connection: conn, concurrency: 2 });

    try {
      const published = await processOutboxBatch({ limit: 50 });
      expect(published).toBeGreaterThanOrEqual(1);

      const obAfter = await OutboxEvent.findById(ob._id).lean();
      expect(obAfter.status).toBe('PUBLISHED');

      // Wait for worker to create the PENDING offer
      let offer = null;
      const deadline = Date.now() + 10_000;
      while (!offer && Date.now() < deadline) {
        offer = await Offer.findOne({ orderId: order._id, status: 'PENDING' }).lean();
        if (!offer) await new Promise((r) => setTimeout(r, 50));
      }
      expect(offer).toBeTruthy();

      await api()
        .post(`/api/riders/${rider.id}/offers/${offer._id}/accept`)
        .set('Authorization', `Bearer ${rider.token}`)
        .expect(200);

      const assignedOrder = await Order.findById(order._id).lean();
      expect(String(assignedOrder.assignedRiderId)).toBe(rider.id);
    } finally {
      await worker.close();
      await conn.quit().catch(() => {});
    }
  });
});
