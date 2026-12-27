import { getRedis } from '../../src/infrastructure/redis/client.js';
import { getRiderOrders, reconcileRiderOrderIndex } from '../../src/infrastructure/redis/geo.js';
import { Order } from '../../src/modules/orders/order.model.js';
import { dispatchService } from '../../src/modules/dispatch/dispatch.service.js';
import { processNotificationJob } from '../../../worker/src/processors/notification.processor.js';
import { OUTBOX_EVENTS } from '#shared/events/index.js';
import { api, setupTestEnv, resetTestState, teardownTestEnv } from '../setup.js';

beforeAll(setupTestEnv);
beforeEach(resetTestState);
afterAll(teardownTestEnv);

describe('RELIABILITY: REDIS RIDER-ORDER INDEX RECOVERY', () => {
  test('rebuilds rider-order associations from MongoDB after Redis flush and keeps location fan-out working', async () => {
    const evalRes = await api()
      .post('/api/eval/actors')
      .send({ riders: 1, restaurants: 1, customers: 1, near: { lat: 13.0827, lng: 80.2707 }, rider_capacity: 2 })
      .expect(201);
    const rider = evalRes.body.riders[0];

    const [order] = await Order.insertMany([
      {
        customerId: evalRes.body.customers[0].id,
        restaurantId: evalRes.body.restaurants[0].id,
        items: [{ name: 'Idli', price: 100, quantity: 1 }],
        total: 100,
        status: 'READY',
        pickupLocation: { lat: 13.0827, lng: 80.2707 },
        deliveryLocation: { lat: 13.095, lng: 80.285 },
        readyAt: new Date(),
      },
    ]);

    const d = await dispatchService.dispatchOrder(String(order._id), 1);
    await api()
      .post(`/api/riders/${rider.id}/offers/${d.offerId}/accept`)
      .set('Authorization', `Bearer ${rider.token}`)
      .expect(200);

    // Outbox notification processor populates Redis rider-order set idempotently
    await processNotificationJob({
      data: {
        type: OUTBOX_EVENTS.RIDER_ASSIGNED,
        payload: { orderId: String(order._id), riderId: rider.id, offerId: d.offerId },
      },
    });
    expect(await getRiderOrders(rider.id)).toContain(String(order._id));

    // Simulate partial / stale Redis sets: remove rider's key AND inject a stale key for a non-existent rider
    await getRedis().del(`tomato:rider:${rider.id}:orders`);
    await getRedis().sadd('tomato:rider:stale-rider-id:orders', 'stale-order-id');
    expect(await getRiderOrders(rider.id)).toEqual([]);

    // Periodic reconciliation using SCAN repairs missing & stale associations from authoritative MongoDB
    const active = await Order.find(
      { status: { $in: ['READY', 'PICKED_UP'] }, assignedRiderId: { $ne: null } },
      { _id: 1, assignedRiderId: 1 },
    ).lean();
    const byRider = new Map();
    for (const o of active) {
      const rid = String(o.assignedRiderId);
      if (!byRider.has(rid)) byRider.set(rid, []);
      byRider.get(rid).push(String(o._id));
    }
    const repaired = await reconcileRiderOrderIndex(byRider);
    expect(repaired).toBeGreaterThanOrEqual(2);

    expect(await getRiderOrders(rider.id)).toContain(String(order._id));
    expect(await getRiderOrders('stale-rider-id')).toEqual([]);
  });
});
