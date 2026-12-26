import { Offer } from '../src/modules/dispatch/offer.model.js';
import { Order } from '../src/modules/orders/order.model.js';
import { Rider } from '../src/modules/riders/rider.model.js';
import { Restaurant } from '../src/modules/restaurants/restaurant.model.js';
import { dispatchService } from '../src/modules/dispatch/dispatch.service.js';
import { api, setupTestEnv, resetTestState, teardownTestEnv } from './setup.js';

beforeAll(setupTestEnv);
beforeEach(resetTestState);
afterAll(teardownTestEnv);

describe('CRITICAL RACE TEST: 100 RIDERS & 100 READY ORDERS', () => {
  test('zero double assignments, zero capacity violations, zero duplicate active offers under concurrent dispatch', async () => {
    const CAPACITY = 2;
    const RIDER_COUNT = 100;
    const ORDER_COUNT = 100;

    const evalRes = await api()
      .post('/api/eval/actors')
      .send({
        riders: RIDER_COUNT,
        restaurants: 10,
        customers: ORDER_COUNT,
        near: { lat: 13.0827, lng: 80.2707 },
        rider_capacity: CAPACITY,
      })
      .expect(201);

    const { riders, restaurants, customers } = evalRes.body;
    const riderTokenMap = new Map(riders.map((r) => [r.id, r.token]));
    const restDocs = await Restaurant.find({}).lean();
    const restLocMap = new Map(restDocs.map((r) => [String(r._id), r.location]));

    // Seed 100 READY orders across the 10 restaurants
    const orderDocs = Array.from({ length: ORDER_COUNT }, (_, i) => {
      const restId = restaurants[i % restaurants.length].id;
      return {
        customerId: customers[i].id,
        restaurantId: restId,
        items: [{ name: 'Race Meal', price: 250, quantity: 1 }],
        total: 250,
        status: 'READY',
        pickupLocation: restLocMap.get(restId) || { lat: 13.0827, lng: 80.2707 },
        deliveryLocation: { lat: 13.095, lng: 80.285 },
        placedAt: new Date(),
        acceptedAt: new Date(),
        readyAt: new Date(),
      };
    });
    const insertedOrders = await Order.insertMany(orderDocs);
    const orderIds = insertedOrders.map((o) => String(o._id));

    // Launch 200 concurrent dispatch invocations (2x per order -> simulates parallel workers & duplicate jobs)
    const dispatchJobs = [...orderIds, ...orderIds];
    const dispatchResults = await Promise.all(
      dispatchJobs.map((oid) => dispatchService.dispatchOrder(oid, 1)),
    );

    const createdOffers = dispatchResults.filter((r) => r.status === 'OFFER_CREATED');
    expect(createdOffers.length).toBeGreaterThan(0);

    // 1. Verify no order has two simultaneous active (PENDING) offers
    const pendingByOrder = await Offer.aggregate([
      { $match: { status: 'PENDING' } },
      { $group: { _id: '$orderId', count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } },
    ]);
    expect(pendingByOrder).toHaveLength(0);

    // 2. Concurrent acceptance: riders accept all created offers (including duplicate accept calls)
    const acceptPromises = [];
    for (const offer of createdOffers) {
      const token = riderTokenMap.get(offer.riderId);
      // Fire 2 concurrent accept calls for each offer
      acceptPromises.push(
        api().post(`/api/riders/${offer.riderId}/offers/${offer.offerId}/accept`).set('Authorization', `Bearer ${token}`),
        api().post(`/api/riders/${offer.riderId}/offers/${offer.offerId}/accept`).set('Authorization', `Bearer ${token}`),
      );
    }
    const acceptResponses = await Promise.all(acceptPromises);
    const acceptedCount = acceptResponses.filter((r) => r.status === 200).length;
    expect(acceptedCount).toBe(createdOffers.length);

    // 3. Verify all invariants in MongoDB
    const [allOrders, allRiders, acceptedOffers] = await Promise.all([
      Order.find({}).lean(),
      Rider.find({}).lean(),
      Offer.find({ status: 'ACCEPTED' }).lean(),
    ]);

    // No order assigned to more than one rider (and every accepted offer matches order's assignedRiderId)
    const acceptedOrderIds = acceptedOffers.map((o) => String(o.orderId));
    expect(new Set(acceptedOrderIds).size).toBe(acceptedOffers.length);

    const orderMap = new Map(allOrders.map((o) => [String(o._id), o]));
    for (const off of acceptedOffers) {
      const ord = orderMap.get(String(off.orderId));
      expect(String(ord.assignedRiderId)).toBe(String(off.riderId));
      expect(ord.activeOfferId).toBeNull();
    }

    // No rider exceeds capacity and no negative counters
    for (const r of allRiders) {
      expect(r.activeOrders).toBeGreaterThanOrEqual(0);
      expect(r.reservedSlots).toBeGreaterThanOrEqual(0);
      expect(r.activeOrders + r.reservedSlots).toBeLessThanOrEqual(r.capacity);
    }

    // No expired offer can be accepted & no capacity reservation released twice
    const doubleReleased = await Offer.countDocuments({
      reservationReleasedAt: { $ne: null },
      reservationConvertedAt: { $ne: null },
    });
    expect(doubleReleased).toBe(0);
  });
});
