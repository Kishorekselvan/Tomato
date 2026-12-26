import { Order } from '../../src/modules/orders/order.model.js';
import { Rider } from '../../src/modules/riders/rider.model.js';
import { dispatchService } from '../../src/modules/dispatch/dispatch.service.js';
import { capacityLedger } from '../../src/modules/riders/capacity.ledger.js';
import { api, setupTestEnv, resetTestState, teardownTestEnv } from '../setup.js';

beforeAll(setupTestEnv);
beforeEach(resetTestState);
afterAll(teardownTestEnv);

describe('CONCURRENCY: CAPACITY INVARIANT (CAPACITY = 2)', () => {
  test('one rider holds 2 active orders simultaneously, deliveries release slots once, and duplicate delivery never double-decrements', async () => {
    const evalRes = await api()
      .post('/api/eval/actors')
      .send({ riders: 1, restaurants: 1, customers: 2, near: { lat: 13.0827, lng: 80.2707 }, rider_capacity: 2 })
      .expect(201);
    const rider = evalRes.body.riders[0];

    const orders = await Order.insertMany(
      evalRes.body.customers.map((c) => ({
        customerId: c.id,
        restaurantId: evalRes.body.restaurants[0].id,
        items: [{ name: 'Meal', price: 250, quantity: 1 }],
        total: 250,
        status: 'READY',
        pickupLocation: { lat: 13.0827, lng: 80.2707 },
        deliveryLocation: { lat: 13.095, lng: 80.285 },
        readyAt: new Date(),
      })),
    );

    for (const o of orders) {
      const d = await dispatchService.dispatchOrder(String(o._id), 1);
      expect(d.status).toBe('OFFER_CREATED');
      await api()
        .post(`/api/riders/${rider.id}/offers/${d.offerId}/accept`)
        .set('Authorization', `Bearer ${rider.token}`)
        .expect(200);
    }

    let r = await Rider.findById(rider.id).lean();
    expect(r.activeOrders).toBe(2);
    expect(r.reservedSlots).toBe(0);

    // Pickup & deliver order 0 (fire concurrent DELIVERED calls to verify no double decrement)
    await api()
      .post(`/api/orders/${orders[0]._id}/status`)
      .set('Authorization', `Bearer ${rider.token}`)
      .send({ status: 'PICKED_UP' })
      .expect(200);

    const delivRes = await Promise.all([
      api().post(`/api/orders/${orders[0]._id}/status`).set('Authorization', `Bearer ${rider.token}`).send({ status: 'DELIVERED' }),
      api().post(`/api/orders/${orders[0]._id}/status`).set('Authorization', `Bearer ${rider.token}`).send({ status: 'DELIVERED' }),
    ]);
    expect(delivRes.filter((res) => res.status === 200)).toHaveLength(1);
    expect(delivRes.filter((res) => res.status === 409)).toHaveLength(1);

    r = await Rider.findById(rider.id).lean();
    expect(r.activeOrders).toBe(1);
    expect(r.stats.delivered).toBe(1);

    // Reconcile reports zero drift
    const rec = await capacityLedger.reconcileRiderCapacity(rider.id, { fix: false });
    expect(rec.drift).toBe(false);
    expect(rec.expected).toEqual({ activeOrders: 1, reservedSlots: 0 });
  });
});
