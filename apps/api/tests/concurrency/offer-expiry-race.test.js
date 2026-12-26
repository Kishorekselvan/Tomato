import { Offer } from '../../src/modules/dispatch/offer.model.js';
import { Order } from '../../src/modules/orders/order.model.js';
import { Rider } from '../../src/modules/riders/rider.model.js';
import { dispatchService } from '../../src/modules/dispatch/dispatch.service.js';
import { api, setupTestEnv, resetTestState, teardownTestEnv } from '../setup.js';

beforeAll(setupTestEnv);
beforeEach(resetTestState);
afterAll(teardownTestEnv);

describe('CONCURRENCY: OFFER EXPIRY & REJECTION RACES', () => {
  test('Scenario E: acceptance vs expiry race — exactly one wins, capacity stays consistent', async () => {
    const evalRes = await api()
      .post('/api/eval/actors')
      .send({ riders: 1, restaurants: 1, customers: 1, near: { lat: 13.0827, lng: 80.2707 }, rider_capacity: 1 })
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

    // Set expiresAt just in the past so expiry is eligible while accept runs concurrently
    await Offer.updateOne({ _id: d.offerId }, { $set: { expiresAt: new Date(Date.now() - 50) } });

    const [acceptRes, expireRes] = await Promise.all([
      api().post(`/api/riders/${rider.id}/offers/${d.offerId}/accept`).set('Authorization', `Bearer ${rider.token}`),
      dispatchService.expireOffer(d.offerId),
    ]);

    // Because expiresAt <= now, accept must be rejected with 409 and expiry must release once
    expect(acceptRes.status).toBe(409);
    expect(expireRes.expired).toBe(true);

    const r = await Rider.findById(rider.id).lean();
    expect(r.reservedSlots).toBe(0);
    expect(r.activeOrders).toBe(0);
  });

  test('Scenario F & I: rejection vs expiry race — exactly one terminal transition wins, and stale activeOfferId is reconciled', async () => {
    const evalRes = await api()
      .post('/api/eval/actors')
      .send({ riders: 2, restaurants: 1, customers: 1, near: { lat: 13.0827, lng: 80.2707 }, rider_capacity: 1 })
      .expect(201);
    const riders = evalRes.body.riders;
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

    const d1 = await dispatchService.dispatchOrder(String(order._id), 1);
    const targetRider = riders.find((r) => r.id === d1.riderId);

    await Offer.updateOne({ _id: d1.offerId }, { $set: { expiresAt: new Date(Date.now() - 50) } });

    const [rejectRes, expireRes] = await Promise.all([
      api().post(`/api/riders/${targetRider.id}/offers/${d1.offerId}/reject`).set('Authorization', `Bearer ${targetRider.token}`),
      dispatchService.expireOffer(d1.offerId),
    ]);

    const rejectWon = rejectRes.status === 200;
    const expireWon = expireRes.expired === true;
    expect(rejectWon !== expireWon).toBe(true); // XOR: exactly one won

    const r = await Rider.findById(targetRider.id).lean();
    expect(r.reservedSlots).toBe(0);

    // Scenario I: simulate stale activeOfferId left on order pointing to an expired offer
    const d2 = await dispatchService.dispatchOrder(String(order._id), 2);
    expect(d2.status).toBe('OFFER_CREATED');
    await Offer.updateOne({ _id: d2.offerId }, { $set: { expiresAt: new Date(Date.now() - 500) } });

    // Without running expireOffer explicitly first, dispatchOrder reconciles the stale activeOfferId
    // and moves on (or schedules retry if no other rider is available)
    const d3 = await dispatchService.dispatchOrder(String(order._id), 3);
    expect(['OFFER_CREATED', 'RETRY_SCHEDULED']).toContain(d3.status);
    const r2 = await Rider.findById(d2.riderId).lean();
    expect(r2.reservedSlots).toBe(0);
  });
});
