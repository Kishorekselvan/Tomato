import { ROLES } from '#shared/constants/index.js';
import { OUTBOX_EVENTS } from '#shared/events/index.js';
import { OutboxEvent } from '../../src/infrastructure/events/outbox.model.js';
import { signAccessToken } from '../../src/middleware/auth.js';
import { Order } from '../../src/modules/orders/order.model.js';
import { Rider } from '../../src/modules/riders/rider.model.js';
import { Offer } from '../../src/modules/dispatch/offer.model.js';
import { dispatchService } from '../../src/modules/dispatch/dispatch.service.js';
import { api, setupTestEnv, resetTestState, teardownTestEnv } from '../setup.js';

beforeAll(setupTestEnv);
beforeEach(resetTestState);
afterAll(teardownTestEnv);

describe('CONCURRENCY: CANCELLATION VS ACCEPTANCE RACE', () => {
  test('Scenario G: admin cancellation and rider acceptance racing never leave order both cancelled and assigned', async () => {
    const evalRes = await api()
      .post('/api/eval/actors')
      .send({ riders: 1, restaurants: 1, customers: 1, near: { lat: 13.0827, lng: 80.2707 }, rider_capacity: 1 })
      .expect(201);
    const rider = evalRes.body.riders[0];
    const adminToken = signAccessToken({ id: '64a1f0c0c0c0c0c0c0c0c0ff', role: ROLES.ADMIN });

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

    const [cancelRes, acceptRes] = await Promise.all([
      api()
        .post(`/api/orders/${order._id}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'CANCELLED', reason: 'Ops cancellation' }),
      api()
        .post(`/api/riders/${rider.id}/offers/${d.offerId}/accept`)
        .set('Authorization', `Bearer ${rider.token}`),
    ]);

    const finalOrder = await Order.findById(order._id).lean();
    const finalRider = await Rider.findById(rider.id).lean();

    if (cancelRes.status === 200 && acceptRes.status !== 200) {
      expect(finalOrder.status).toBe('CANCELLED');
      expect(finalOrder.assignedRiderId).toBeNull();
      expect(finalRider.activeOrders).toBe(0);
      expect(finalRider.reservedSlots).toBe(0);
      const cancelOutbox = await OutboxEvent.findOne({ type: OUTBOX_EVENTS.OFFER_CANCELLED, aggregateId: d.offerId }).lean();
      expect(cancelOutbox).toBeTruthy();
    } else if (acceptRes.status === 200 && cancelRes.status !== 200) {
      expect(finalOrder.status).toBe('READY');
      expect(String(finalOrder.assignedRiderId)).toBe(rider.id);
      expect(finalRider.activeOrders).toBe(1);
      expect(finalRider.reservedSlots).toBe(0);
    } else if (acceptRes.status === 200 && cancelRes.status === 200) {
      // Serialized: accept committed first, then cancel ran after and released rider's active slot!
      expect(finalOrder.status).toBe('CANCELLED');
      expect(finalRider.activeOrders).toBe(0);
      expect(finalRider.reservedSlots).toBe(0);
    } else {
      throw new Error(`Unexpected statuses: cancel=${cancelRes.status}, accept=${acceptRes.status}`);
    }
  });

  test('3-way race: admin cancellation vs rider acceptance vs offer expiration commits exactly one consistent outcome', async () => {
    const evalRes = await api()
      .post('/api/eval/actors')
      .send({ riders: 1, restaurants: 1, customers: 1, near: { lat: 13.0827, lng: 80.2707 }, rider_capacity: 1 })
      .expect(201);
    const rider = evalRes.body.riders[0];
    const adminToken = signAccessToken({ id: '64a1f0c0c0c0c0c0c0c0c0ff', role: ROLES.ADMIN });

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
    await Offer.updateOne({ _id: d.offerId }, { $set: { expiresAt: new Date(Date.now() - 10) } });

    await Promise.all([
      api().post(`/api/orders/${order._id}/status`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'CANCELLED', reason: '3-way race' }),
      api().post(`/api/riders/${rider.id}/offers/${d.offerId}/accept`).set('Authorization', `Bearer ${rider.token}`),
      dispatchService.expireOffer(d.offerId),
    ]);

    const finalRider = await Rider.findById(rider.id).lean();
    expect(finalRider.activeOrders).toBe(0);
    expect(finalRider.reservedSlots).toBe(0);
    const finalOffer = await Offer.findById(d.offerId).lean();
    expect(['CANCELLED', 'EXPIRED']).toContain(finalOffer.status);
  });
});
