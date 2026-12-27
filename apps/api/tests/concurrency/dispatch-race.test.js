import { Offer } from '../../src/modules/dispatch/offer.model.js';
import { Order } from '../../src/modules/orders/order.model.js';
import { Rider } from '../../src/modules/riders/rider.model.js';
import { dispatchService } from '../../src/modules/dispatch/dispatch.service.js';
import { api, setupTestEnv, resetTestState, teardownTestEnv } from '../setup.js';

beforeAll(setupTestEnv);
beforeEach(resetTestState);
afterAll(teardownTestEnv);

describe('CONCURRENCY: DISPATCH & ACCEPTANCE RACES', () => {
  test('Scenario A & B: two orders racing for one capacity-2 rider never exceed capacity; parallel dispatchers create at most 1 offer per order', async () => {
    const evalRes = await api()
      .post('/api/eval/actors')
      .send({ riders: 1, restaurants: 1, customers: 3, near: { lat: 13.0827, lng: 80.2707 }, rider_capacity: 2 })
      .expect(201);
    const rider = evalRes.body.riders[0];
    const restId = evalRes.body.restaurants[0].id;

    const orders = await Order.insertMany(
      evalRes.body.customers.map((c) => ({
        customerId: c.id,
        restaurantId: restId,
        items: [{ name: 'Meal', price: 200, quantity: 1 }],
        total: 200,
        status: 'READY',
        pickupLocation: { lat: 13.0827, lng: 80.2707 },
        deliveryLocation: { lat: 13.095, lng: 80.285 },
        readyAt: new Date(),
      })),
    );

    // 2 parallel dispatchers per order (6 concurrent dispatch calls for 3 orders, 1 rider capacity=2)
    await Promise.all(
      orders.flatMap((o) => [
        dispatchService.dispatchOrder(String(o._id), 1),
        dispatchService.dispatchOrder(String(o._id), 1),
      ]),
    );

    const pendingOffers = await Offer.find({ status: 'PENDING' }).lean();
    expect(pendingOffers).toHaveLength(2);
    expect(new Set(pendingOffers.map((o) => String(o.orderId))).size).toBe(2);

    const r = await Rider.findById(rider.id).lean();
    expect(r.reservedSlots).toBe(2);
    expect(r.activeOrders + r.reservedSlots).toBeLessThanOrEqual(r.capacity);
  });

  test('Scenario C: simultaneous acceptance requests for the same offer succeed exactly once', async () => {
    const evalRes = await api()
      .post('/api/eval/actors')
      .send({ riders: 1, restaurants: 1, customers: 1, near: { lat: 13.0827, lng: 80.2707 }, rider_capacity: 2 })
      .expect(201);
    const rider = evalRes.body.riders[0];
    const [order] = await Order.insertMany([
      {
        customerId: evalRes.body.customers[0].id,
        restaurantId: evalRes.body.restaurants[0].id,
        items: [{ name: 'Meal', price: 200, quantity: 1 }],
        total: 200,
        status: 'READY',
        pickupLocation: { lat: 13.0827, lng: 80.2707 },
        deliveryLocation: { lat: 13.095, lng: 80.285 },
        readyAt: new Date(),
      },
    ]);

    const d = await dispatchService.dispatchOrder(String(order._id), 1);
    expect(d.status).toBe('OFFER_CREATED');

    const responses = await Promise.all(
      Array.from({ length: 6 }, () =>
        api().post(`/api/riders/${rider.id}/offers/${d.offerId}/accept`).set('Authorization', `Bearer ${rider.token}`),
      ),
    );
    const successes = responses.filter((r) => r.status === 200);
    const conflicts = responses.filter((r) => r.status === 409);
    expect(successes).toHaveLength(1);
    expect(conflicts).toHaveLength(5);

    const r = await Rider.findById(rider.id).lean();
    expect(r.activeOrders).toBe(1);
    expect(r.reservedSlots).toBe(0);
  });

  test('scheduleRetry skips enqueuing and counter increments when order is assigned, has active offer, or is non-READY', async () => {
    const evalRes = await api()
      .post('/api/eval/actors')
      .send({ riders: 1, restaurants: 1, customers: 1, near: { lat: 13.0827, lng: 80.2707 }, rider_capacity: 2 })
      .expect(201);
    const rider = evalRes.body.riders[0];
    const [order] = await Order.insertMany([
      {
        customerId: evalRes.body.customers[0].id,
        restaurantId: evalRes.body.restaurants[0].id,
        items: [{ name: 'Meal', price: 200, quantity: 1 }],
        total: 200,
        status: 'READY',
        assignedRiderId: rider.id, // already assigned!
        pickupLocation: { lat: 13.0827, lng: 80.2707 },
        deliveryLocation: { lat: 13.095, lng: 80.285 },
        readyAt: new Date(),
      },
    ]);

    const res = await dispatchService.scheduleRetry(order, 1, false);
    expect(res.status).toBe('RETRY_SKIPPED_NOT_DISPATCHABLE');
    const unchanged = await Order.findById(order._id).lean();
    expect(unchanged.dispatch?.retries || 0).toBe(0);
  });
});
