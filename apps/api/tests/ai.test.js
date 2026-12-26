import { Order } from '../src/modules/orders/order.model.js';
import { senseService } from '../src/modules/analytics/sense.service.js';
import { signWebhookPayload } from '../src/modules/payments/payment.service.js';
import { dispatchService } from '../src/modules/dispatch/dispatch.service.js';
import { api, setupTestEnv, resetTestState, teardownTestEnv } from './setup.js';

beforeAll(setupTestEnv);
beforeEach(resetTestState);
afterAll(teardownTestEnv);

describe('AI SUPPORT & TOMATO SENSE', () => {
  test('answers customer order questions with grounded tools, validates ownership, and falls back deterministically', async () => {
    const evalRes = await api()
      .post('/api/eval/actors')
      .send({ riders: 1, restaurants: 1, customers: 2, near: { lat: 13.0827, lng: 80.2707 } })
      .expect(201);
    const [cust1, cust2] = evalRes.body.customers;
    const restaurant = evalRes.body.restaurants[0];
    const rider = evalRes.body.riders[0];

    const orderRes = await api()
      .post('/api/orders')
      .set('Authorization', `Bearer ${cust1.token}`)
      .send({
        restaurant_id: restaurant.id,
        items: [{ name: 'Biryani', price: 300, quantity: 1 }],
        delivery_location: { lat: 13.095, lng: 80.285 },
      })
      .expect(201);
    const orderId = orderRes.body.id;

    // Customer 2 cannot ask about Customer 1's order
    await api()
      .post('/api/support/ask')
      .set('Authorization', `Bearer ${cust2.token}`)
      .send({ question: 'Where is my order?', order_id: orderId })
      .expect(403);

    // Pay, accept, ready, dispatch, accept -> rider assigned
    const raw = JSON.stringify({
      id: `evt_ai_${orderId}`,
      type: 'payment.succeeded',
      data: { order_id: orderId, amount: 300 },
    });
    await api()
      .post('/api/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Signature', signWebhookPayload(raw))
      .send(raw)
      .expect(200);
    await api()
      .post(`/api/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${restaurant.token}`)
      .send({ status: 'ACCEPTED' })
      .expect(200);
    await api()
      .post(`/api/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${restaurant.token}`)
      .send({ status: 'READY' })
      .expect(200);

    const d = await dispatchService.dispatchOrder(orderId, 1);
    await api()
      .post(`/api/riders/${rider.id}/offers/${d.offerId}/accept`)
      .set('Authorization', `Bearer ${rider.token}`)
      .expect(200);

    // Update rider location
    await api()
      .post(`/api/riders/${rider.id}/location`)
      .set('Authorization', `Bearer ${rider.token}`)
      .send({ lat: 13.084, lng: 80.272, speed: 22 })
      .expect(200);

    // Ask "Where is my order?"
    const whereRes = await api()
      .post('/api/support/ask')
      .set('Authorization', `Bearer ${cust1.token}`)
      .send({ question: 'Where is my order?', order_id: orderId })
      .expect(200);
    expect(whereRes.body.provider).toBe('deterministic');
    expect(whereRes.body.tools_called).toContain('getOrderStatus');
    expect(whereRes.body.tools_called).toContain('getRiderLocation');
    expect(whereRes.body.data.getRiderLocation.available).toBe(true);
    expect(whereRes.body.answer).toContain(orderId);

    // Simulate restaurant prep delay for Tomato Sense
    await Order.updateOne(
      { _id: orderId },
      { $set: { status: 'ACCEPTED', acceptedAt: new Date(Date.now() - 35 * 60_000), prepMinutes: 10 } },
    );
    const updatedOrder = await Order.findById(orderId).lean();
    const sense = await senseService.evaluateOrder(updatedOrder);
    expect(sense.delay_detected).toBe(true);
    expect(sense.reason).toBe('RESTAURANT_PREPARATION_DELAY');

    const lateRes = await api()
      .post('/api/support/ask')
      .set('Authorization', `Bearer ${cust1.token}`)
      .send({ question: 'Why is my order late?', order_id: orderId })
      .expect(200);
    expect(lateRes.body.tools_called).toContain('getDelayReason');
    expect(lateRes.body.data.getDelayReason.reason).toBe('RESTAURANT_PREPARATION_DELAY');
  });
});
