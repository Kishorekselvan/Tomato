import { Offer } from '../../src/modules/dispatch/offer.model.js';
import { Order } from '../../src/modules/orders/order.model.js';
import { Rider } from '../../src/modules/riders/rider.model.js';
import { offerRepository } from '../../src/modules/dispatch/dispatch.repository.js';
import { dispatchService } from '../../src/modules/dispatch/dispatch.service.js';
import { orderRepository } from '../../src/modules/orders/order.repository.js';
import { api, setupTestEnv, resetTestState, teardownTestEnv } from '../setup.js';

beforeAll(setupTestEnv);
beforeEach(resetTestState);
afterAll(teardownTestEnv);

describe('RELIABILITY: WORKER RESTART & SWEEPER RECOVERY', () => {
  test('Scenario H & J: recovers expired offers when expiry worker was down and finds unassigned READY orders', async () => {
    const evalRes = await api()
      .post('/api/eval/actors')
      .send({ riders: 2, restaurants: 1, customers: 1, near: { lat: 13.0827, lng: 80.2707 }, rider_capacity: 1 })
      .expect(201);

    const [order] = await Order.insertMany([
      {
        customerId: evalRes.body.customers[0].id,
        restaurantId: evalRes.body.restaurants[0].id,
        items: [{ name: 'Dosa', price: 150, quantity: 1 }],
        total: 150,
        status: 'READY',
        pickupLocation: { lat: 13.0827, lng: 80.2707 },
        deliveryLocation: { lat: 13.095, lng: 80.285 },
        readyAt: new Date(),
      },
    ]);

    // READY order sweeper discovers unassigned READY order
    const readyUnassigned = await orderRepository.findReadyUnassigned(50);
    expect(readyUnassigned.map((o) => String(o._id))).toContain(String(order._id));

    const d1 = await dispatchService.dispatchOrder(String(order._id), 1);
    expect(d1.status).toBe('OFFER_CREATED');

    // Simulate expiry worker downtime: offer expiresAt is in the past
    await Offer.updateOne({ _id: d1.offerId }, { $set: { expiresAt: new Date(Date.now() - 2000) } });

    // Recovery sweeper finds expired PENDING offers and releases reservation
    const expired = await offerRepository.findExpiredPending(new Date(), 100);
    expect(expired.map((o) => String(o._id))).toContain(d1.offerId);

    for (const o of expired) {
      await dispatchService.expireOffer(o._id);
    }

    const r1 = await Rider.findById(d1.riderId).lean();
    expect(r1.reservedSlots).toBe(0);

    // Order is READY and unassigned again
    const readyAgain = await orderRepository.findReadyUnassigned(50);
    expect(readyAgain.map((o) => String(o._id))).toContain(String(order._id));
  });
});
