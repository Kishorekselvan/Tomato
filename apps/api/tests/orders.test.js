import { api, setupTestEnv, resetTestState, teardownTestEnv } from './setup.js';
import { signWebhookPayload } from '../src/modules/payments/payment.service.js';

beforeAll(setupTestEnv);
beforeEach(resetTestState);
afterAll(teardownTestEnv);

async function seedActors() {
  const evalRes = await api()
    .post('/api/eval/actors')
    .send({ riders: 1, restaurants: 1, customers: 1, near: { lat: 13.0827, lng: 80.2707 }, rider_capacity: 2 })
    .expect(201);
  return {
    rider: evalRes.body.riders[0],
    restaurant: evalRes.body.restaurants[0],
    customer: evalRes.body.customers[0],
  };
}

describe('ORDERS & STATE MACHINE', () => {
  test('creates order in PENDING_PAYMENT and enforces idempotency + conflict on different payload', async () => {
    const { customer, restaurant } = await seedActors();
    const payload = {
      restaurant_id: restaurant.id,
      items: [{ name: 'Masala Dosa', price: 150, quantity: 3 }],
      delivery_location: { lat: 13.09, lng: 80.28 },
    };

    // Missing Idempotency-Key -> 400
    const missingKey = await api()
      .post('/api/orders')
      .set('Authorization', `Bearer ${customer.token}`)
      .send(payload)
      .expect(400);
    expect(missingKey.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');

    // Invalid Idempotency-Key format -> 400
    const badKey = await api()
      .post('/api/orders')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'bad key with spaces!')
      .send(payload)
      .expect(400);
    expect(badKey.body.error.code).toBe('INVALID_IDEMPOTENCY_KEY');

    const first = await api()
      .post('/api/orders')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'idem-order-1')
      .send(payload)
      .expect(201);

    expect(first.body.id).toBeTruthy();
    expect(first.body.status).toBe('PENDING_PAYMENT');
    expect(first.body.total).toBe(450);

    // Same key + same payload -> returns original order (200)
    const replay = await api()
      .post('/api/orders')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'idem-order-1')
      .send(payload)
      .expect(200);
    expect(replay.body.id).toBe(first.body.id);

    // Same key + different payload -> 409
    const conflict = await api()
      .post('/api/orders')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'idem-order-1')
      .send({ ...payload, items: [{ name: 'Idli', price: 80, quantity: 1 }] })
      .expect(409);
    expect(conflict.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
  });

  test('enforces valid transitions and rejects illegal transitions with 409', async () => {
    const { customer, restaurant } = await seedActors();

    const created = await api()
      .post('/api/orders')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'idem-transitions-1')
      .send({
        restaurant_id: restaurant.id,
        items: [{ name: 'Meal', price: 450, quantity: 1 }],
        delivery_location: { lat: 13.09, lng: 80.28 },
      })
      .expect(201);

    // Cannot jump PENDING_PAYMENT -> ACCEPTED directly (must pay first)
    const illegal1 = await api()
      .post(`/api/orders/${created.body.id}/status`)
      .set('Authorization', `Bearer ${restaurant.token}`)
      .send({ status: 'ACCEPTED' })
      .expect(409);
    expect(illegal1.body.error.code).toBe('INVALID_ORDER_TRANSITION');

    // Pay via webhook -> transitions PENDING_PAYMENT -> PLACED
    const webhookBody = {
      id: 'evt_orders_1',
      type: 'payment.succeeded',
      data: { order_id: created.body.id, amount: 450 },
    };
    const raw = JSON.stringify(webhookBody);
    await api()
      .post('/api/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Signature', signWebhookPayload(raw))
      .send(raw)
      .expect(200);

    // Restaurant PLACED -> ACCEPTED -> READY
    const accepted = await api()
      .post(`/api/orders/${created.body.id}/status`)
      .set('Authorization', `Bearer ${restaurant.token}`)
      .send({ status: 'ACCEPTED' })
      .expect(200);
    expect(accepted.body.status).toBe('ACCEPTED');

    // Illegal: ACCEPTED -> DELIVERED
    await api()
      .post(`/api/orders/${created.body.id}/status`)
      .set('Authorization', `Bearer ${restaurant.token}`)
      .send({ status: 'DELIVERED' })
      .expect(409);

    const ready = await api()
      .post(`/api/orders/${created.body.id}/status`)
      .set('Authorization', `Bearer ${restaurant.token}`)
      .send({ status: 'READY' })
      .expect(200);
    expect(ready.body.status).toBe('READY');

    // Timeline has immutable events
    const timeline = await api()
      .get(`/api/orders/${created.body.id}/timeline`)
      .set('Authorization', `Bearer ${customer.token}`)
      .expect(200);
    expect(timeline.body.events.map((e) => e.to)).toEqual(['PENDING_PAYMENT', 'PLACED', 'ACCEPTED', 'READY']);
  });
});
