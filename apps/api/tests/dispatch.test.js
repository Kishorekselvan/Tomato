import { Offer } from '../src/modules/dispatch/offer.model.js';
import { Order } from '../src/modules/orders/order.model.js';
import { Rider } from '../src/modules/riders/rider.model.js';
import { dispatchService } from '../src/modules/dispatch/dispatch.service.js';
import { signWebhookPayload } from '../src/modules/payments/payment.service.js';
import { Restaurant } from '../src/modules/restaurants/restaurant.model.js';
import { api, setupTestEnv, resetTestState, teardownTestEnv } from './setup.js';

beforeAll(setupTestEnv);
beforeEach(resetTestState);
afterAll(teardownTestEnv);

async function createReadyOrder({ riderCount = 2, capacity = 2 } = {}) {
  const evalRes = await api()
    .post('/api/eval/actors')
    .send({ riders: riderCount, restaurants: 1, customers: 1, near: { lat: 13.0827, lng: 80.2707 }, rider_capacity: capacity })
    .expect(201);
  const { riders, restaurants, customers } = evalRes.body;

  const orderRes = await api()
    .post('/api/orders')
    .set('Authorization', `Bearer ${customers[0].token}`)
    .set('Idempotency-Key', `dispatch-test-${Date.now()}-${Math.random()}`)
    .send({
      restaurant_id: restaurants[0].id,
      items: [{ name: 'Dosa', price: 200, quantity: 1 }],
      delivery_location: { lat: 13.095, lng: 80.285 },
    })
    .expect(201);

  const raw = JSON.stringify({
    id: `evt_${orderRes.body.id}`,
    type: 'payment.succeeded',
    data: { order_id: orderRes.body.id, amount: 200 },
  });
  await api()
    .post('/api/payments/webhook')
    .set('Content-Type', 'application/json')
    .set('X-Signature', signWebhookPayload(raw))
    .send(raw)
    .expect(200);

  await api()
    .post(`/api/orders/${orderRes.body.id}/status`)
    .set('Authorization', `Bearer ${restaurants[0].token}`)
    .send({ status: 'ACCEPTED' })
    .expect(200);

  await api()
    .post(`/api/orders/${orderRes.body.id}/status`)
    .set('Authorization', `Bearer ${restaurants[0].token}`)
    .send({ status: 'READY' })
    .expect(200);

  return { order: orderRes.body, riders, restaurant: restaurants[0], customer: customers[0] };
}

describe('DISPATCH ENGINE', () => {
  test('selects nearest rider, reserves capacity, and accepts offer atomically', async () => {
    const { order, riders, restaurant } = await createReadyOrder({ riderCount: 2, capacity: 1 });
    const restDoc = await Restaurant.findById(restaurant.id).lean();

    // Place rider 0 right at the restaurant, rider 1 1km away
    await api()
      .post(`/api/riders/${riders[0].id}/location`)
      .set('Authorization', `Bearer ${riders[0].token}`)
      .send({ lat: restDoc.location.lat, lng: restDoc.location.lng })
      .expect(200);
    await api()
      .post(`/api/riders/${riders[1].id}/location`)
      .set('Authorization', `Bearer ${riders[1].token}`)
      .send({ lat: restDoc.location.lat + 0.01, lng: restDoc.location.lng + 0.01 })
      .expect(200);

    const res = await dispatchService.dispatchOrder(order.id, 1);
    expect(res.status).toBe('OFFER_CREATED');
    expect(res.riderId).toBe(riders[0].id);

    // Rider 0 has 1 reserved slot
    const r0Before = await Rider.findById(riders[0].id).lean();
    expect(r0Before.reservedSlots).toBe(1);
    expect(r0Before.activeOrders).toBe(0);

    // GET /api/riders/:id/offers matches exact contract
    const offersRes = await api()
      .get(`/api/riders/${riders[0].id}/offers`)
      .set('Authorization', `Bearer ${riders[0].token}`)
      .expect(200);
    expect(offersRes.body).toEqual({ offers: [{ offer_id: res.offerId, order_id: order.id }] });

    // Accept offer
    const acceptRes = await api()
      .post(`/api/riders/${riders[0].id}/offers/${res.offerId}/accept`)
      .set('Authorization', `Bearer ${riders[0].token}`)
      .expect(200);
    expect(acceptRes.body.accepted).toBe(true);

    const r0After = await Rider.findById(riders[0].id).lean();
    expect(r0After.reservedSlots).toBe(0);
    expect(r0After.activeOrders).toBe(1);

    const updatedOrder = await Order.findById(order.id).lean();
    expect(String(updatedOrder.assignedRiderId)).toBe(riders[0].id);
    expect(updatedOrder.activeOfferId).toBeNull();
  });

  test('handles rejection -> next rider, and rejects late acceptance after expiresAt (409)', async () => {
    const { order, riders } = await createReadyOrder({ riderCount: 2, capacity: 1 });

    const d1 = await dispatchService.dispatchOrder(order.id, 1);
    expect(d1.status).toBe('OFFER_CREATED');
    const firstRider = riders.find((r) => r.id === d1.riderId);
    const secondRider = riders.find((r) => r.id !== d1.riderId);

    // First rider rejects -> reservation released, next dispatch picks second rider
    await api()
      .post(`/api/riders/${firstRider.id}/offers/${d1.offerId}/reject`)
      .set('Authorization', `Bearer ${firstRider.token}`)
      .expect(200);

    const r1AfterReject = await Rider.findById(firstRider.id).lean();
    expect(r1AfterReject.reservedSlots).toBe(0);

    const d2 = await dispatchService.dispatchOrder(order.id, 2);
    expect(d2.status).toBe('OFFER_CREATED');
    expect(d2.riderId).toBe(secondRider.id);

    // Force offer expiry in DB (simulating 30s elapsed before expiry worker runs)
    await Offer.updateOne({ _id: d2.offerId }, { $set: { expiresAt: new Date(Date.now() - 1000) } });

    // Late acceptance must be rejected with 409 even before expiry worker executes
    const lateAccept = await api()
      .post(`/api/riders/${secondRider.id}/offers/${d2.offerId}/accept`)
      .set('Authorization', `Bearer ${secondRider.token}`)
      .expect(409);
    expect(lateAccept.body.error.code).toBe('OFFER_EXPIRED');

    // Expiry processor releases capacity exactly once, even if called twice concurrently
    const [exp1, exp2] = await Promise.all([
      dispatchService.expireOffer(d2.offerId),
      dispatchService.expireOffer(d2.offerId),
    ]);
    expect([exp1.expired, exp2.expired].filter(Boolean)).toHaveLength(1);

    const r2AfterExp = await Rider.findById(secondRider.id).lean();
    expect(r2AfterExp.reservedSlots).toBe(0);
  });

  test('parallel dispatch workers on same order create at most ONE offer', async () => {
    const { order } = await createReadyOrder({ riderCount: 5, capacity: 2 });

    const results = await Promise.all(
      Array.from({ length: 8 }, () => dispatchService.dispatchOrder(order.id, 1)),
    );

    const created = results.filter((r) => r.status === 'OFFER_CREATED');
    expect(created).toHaveLength(1);

    const pendingOffers = await Offer.find({ orderId: order.id, status: 'PENDING' }).lean();
    expect(pendingOffers).toHaveLength(1);
  });
});
