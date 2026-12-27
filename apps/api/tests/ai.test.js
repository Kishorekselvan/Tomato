import { REDIS_KEYS } from '#shared/constants/index.js';
import { getRedis } from '../src/infrastructure/redis/client.js';
import { Order } from '../src/modules/orders/order.model.js';
import { senseService } from '../src/modules/analytics/sense.service.js';
import { signWebhookPayload } from '../src/modules/payments/payment.service.js';
import { dispatchService } from '../src/modules/dispatch/dispatch.service.js';
import { classifyIntent, SUPPORT_INTENTS } from '../src/modules/support/intent.classifier.js';
import { supportService } from '../src/modules/support/support.service.js';
import { api, setupTestEnv, resetTestState, teardownTestEnv } from './setup.js';

beforeAll(setupTestEnv);
beforeEach(resetTestState);
afterAll(teardownTestEnv);

describe('TOMATO INTELLIGENCE ENGINE & TOMATO SENSE', () => {
  test('intent classifier handles all 6 intents, variations, and typos deterministically', () => {
    expect(classifyIntent('Where is my order?').intent).toBe(SUPPORT_INTENTS.WHERE_IS_MY_ORDER);
    expect(classifyIntent('Track my food').intent).toBe(SUPPORT_INTENTS.WHERE_IS_MY_ORDER);
    expect(classifyIntent('Has my delivery partner picked up my order?').intent).toBe(SUPPORT_INTENTS.WHERE_IS_MY_ORDER);

    expect(classifyIntent('Why is my food delayed?').intent).toBe(SUPPORT_INTENTS.WHY_IS_MY_ORDER_LATE);
    expect(classifyIntent('Why is my ordr late?').intent).toBe(SUPPORT_INTENTS.WHY_IS_MY_ORDER_LATE);

    expect(classifyIntent('When will it reach me?').intent).toBe(SUPPORT_INTENTS.WHEN_WILL_MY_ORDER_ARRIVE);
    expect(classifyIntent('How long will it take?').intent).toBe(SUPPORT_INTENTS.WHEN_WILL_MY_ORDER_ARRIVE);

    expect(classifyIntent('What is happening with my delivery?').intent).toBe(SUPPORT_INTENTS.WHAT_IS_MY_ORDER_STATUS);
    expect(classifyIntent('Show my order timeline').intent).toBe(SUPPORT_INTENTS.ORDER_TIMELINE);
    expect(classifyIntent('Tell me a random joke about cats').intent).toBe(SUPPORT_INTENTS.UNKNOWN);
  });

  test('validates ownership, missing order, missing location/ETA, and answers with verified facts only', async () => {
    const evalRes = await api()
      .post('/api/eval/actors')
      .send({ riders: 1, restaurants: 1, customers: 2, near: { lat: 13.0827, lng: 80.2707 } })
      .expect(201);
    const [cust1, cust2] = evalRes.body.customers;
    const restaurant = evalRes.body.restaurants[0];
    const rider = evalRes.body.riders[0];

    // Missing order -> 404
    await api()
      .post('/api/support/ask')
      .set('Authorization', `Bearer ${cust1.token}`)
      .send({ question: 'Where is my order?', order_id: '64a1f0c0c0c0c0c0c0c0c0c0' })
      .expect(404);

    const orderRes = await api()
      .post('/api/orders')
      .set('Authorization', `Bearer ${cust1.token}`)
      .set('Idempotency-Key', 'intel-test-1')
      .send({
        restaurant_id: restaurant.id,
        items: [{ name: 'Biryani', price: 300, quantity: 1 }],
        delivery_location: { lat: 13.095, lng: 80.285 },
      })
      .expect(201);
    const orderId = orderRes.body.id;

    // Customer 2 cannot ask about Customer 1's order -> 403
    await api()
      .post('/api/support/ask')
      .set('Authorization', `Bearer ${cust2.token}`)
      .send({ question: 'Where is my order?', order_id: orderId })
      .expect(403);

    // Ask while PENDING_PAYMENT (missing rider location & missing ETA -> never fabricated!)
    const prePay = await api()
      .post('/api/support/ask')
      .set('Authorization', `Bearer ${cust1.token}`)
      .send({ question: 'Where is my order?', order_id: orderId })
      .expect(200);
    expect(prePay.body.success).toBe(true);
    expect(prePay.body.intent).toBe(SUPPORT_INTENTS.WHERE_IS_MY_ORDER);
    expect(prePay.body.tools_used).toEqual(['getOrderStatus', 'getRiderLocation', 'getOrderETA']);
    expect(prePay.body.facts.status).toBe('PENDING_PAYMENT');
    expect(prePay.body.facts.rider_location).toBeNull();
    expect(prePay.body.facts.eta_minutes).toBeNull();
    expect(prePay.body.answer).toContain('unavailable');
    expect(prePay.body.generated_at).toBeTruthy();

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

    await api()
      .post(`/api/riders/${rider.id}/location`)
      .set('Authorization', `Bearer ${rider.token}`)
      .send({ lat: 13.084, lng: 80.272, speed: 22 })
      .expect(200);

    const whereRes = await api()
      .post('/api/support/ask')
      .set('Authorization', `Bearer ${cust1.token}`)
      .send({ question: 'Where is my order?', order_id: orderId })
      .expect(200);
    expect(whereRes.body.facts.rider_location).toBeTruthy();
    expect(whereRes.body.facts.eta_minutes).toBeGreaterThan(0);

    const timelineRes = await api()
      .post('/api/support/ask')
      .set('Authorization', `Bearer ${cust1.token}`)
      .send({ question: 'Show order timeline', order_id: orderId })
      .expect(200);
    expect(timelineRes.body.intent).toBe(SUPPORT_INTENTS.ORDER_TIMELINE);
    expect(timelineRes.body.tools_used).toContain('getOrderTimeline');
    expect(timelineRes.body.facts.timeline_count).toBeGreaterThanOrEqual(4);

    const unknownRes = await api()
      .post('/api/support/ask')
      .set('Authorization', `Bearer ${cust1.token}`)
      .send({ question: 'What is the capital of France?', order_id: orderId })
      .expect(200);
    expect(unknownRes.body.intent).toBe(SUPPORT_INTENTS.UNKNOWN);
  });

  test('handles tool failure gracefully without throwing or fabricating', async () => {
    const evalRes = await api()
      .post('/api/eval/actors')
      .send({ riders: 0, restaurants: 1, customers: 1, near: { lat: 13.0827, lng: 80.2707 } })
      .expect(201);
    const cust = evalRes.body.customers[0];
    const rest = evalRes.body.restaurants[0];

    const orderRes = await api()
      .post('/api/orders')
      .set('Authorization', `Bearer ${cust.token}`)
      .set('Idempotency-Key', 'intel-tool-fail')
      .send({
        restaurant_id: rest.id,
        items: [{ name: 'Idli', price: 100, quantity: 1 }],
        delivery_location: { lat: 13.09, lng: 80.28 },
      })
      .expect(201);

    // Temporarily force senseService.getOrderDelay to throw
    const orig = senseService.getOrderDelay;
    senseService.getOrderDelay = async () => {
      throw new Error('Simulated telemetry timeout');
    };
    try {
      const res = await supportService.ask(
        { id: cust.id, role: 'CUSTOMER' },
        { question: 'Why is my order late?', order_id: orderRes.body.id },
      );
      expect(res.success).toBe(true);
      expect(res.facts.tool_failures).toContain('getDelayReason');
      expect(res.answer).toContain('Delay analysis is temporarily unavailable');
    } finally {
      senseService.getOrderDelay = orig;
    }
  });

  test('Tomato Sense classifies all 7 delay categories with evidence and no fabricated confidence', async () => {
    const evalRes = await api()
      .post('/api/eval/actors')
      .send({ riders: 1, restaurants: 1, customers: 1, near: { lat: 13.0827, lng: 80.2707 } })
      .expect(201);
    const custId = evalRes.body.customers[0].id;
    const restId = evalRes.body.restaurants[0].id;
    const riderId = evalRes.body.riders[0].id;
    const redis = getRedis();

    // 1. RESTAURANT_PREPARATION_DELAY
    const [o1] = await Order.insertMany([
      {
        customerId: custId,
        restaurantId: restId,
        items: [{ name: 'Dosa', price: 100, quantity: 1 }],
        total: 100,
        status: 'ACCEPTED',
        acceptedAt: new Date(Date.now() - 30 * 60_000),
        prepMinutes: 10,
        pickupLocation: { lat: 13.0827, lng: 80.2707 },
        deliveryLocation: { lat: 13.09, lng: 80.28 },
      },
    ]);
    const d1 = await senseService.evaluateOrder(o1);
    expect(d1.delay_detected).toBe(true);
    expect(d1.reason).toBe('RESTAURANT_PREPARATION_DELAY');
    expect(Array.isArray(d1.evidence)).toBe(true);
    expect(d1.confidence).toBeUndefined();

    // 2. DISPATCH_DELAY
    const [o2] = await Order.insertMany([
      {
        customerId: custId,
        restaurantId: restId,
        items: [{ name: 'Dosa', price: 100, quantity: 1 }],
        total: 100,
        status: 'READY',
        readyAt: new Date(Date.now() - 10 * 60_000),
        assignedRiderId: null,
        pickupLocation: { lat: 13.0827, lng: 80.2707 },
        deliveryLocation: { lat: 13.09, lng: 80.28 },
      },
    ]);
    const d2 = await senseService.evaluateOrder(o2);
    expect(d2.delay_detected).toBe(true);
    expect(d2.reason).toBe('DISPATCH_DELAY');

    // 3. RIDER_STATIONARY
    const now = Date.now();
    await redis.zadd(REDIS_KEYS.RIDER_PRESENCE, now, riderId);
    await redis.del(REDIS_KEYS.riderTrail(riderId));
    await redis.lpush(
      REDIS_KEYS.riderTrail(riderId),
      JSON.stringify({ lat: 13.083, lng: 80.271, ts: Math.round(now - 2.6 * 60_000), speed: 0 }),
      JSON.stringify({ lat: 13.08301, lng: 80.27101, ts: now - 1000, speed: 0 }),
    );
    const [o3] = await Order.insertMany([
      {
        customerId: custId,
        restaurantId: restId,
        items: [{ name: 'Dosa', price: 100, quantity: 1 }],
        total: 100,
        status: 'PICKED_UP',
        assignedRiderId: riderId,
        pickupLocation: { lat: 13.0827, lng: 80.2707 },
        deliveryLocation: { lat: 13.09, lng: 80.28 },
      },
    ]);
    const d3 = await senseService.evaluateOrder(o3);
    expect(d3.delay_detected).toBe(true);
    expect(d3.reason).toBe('RIDER_STATIONARY');

    // 4. TRAFFIC_DELAY
    await redis.del(REDIS_KEYS.riderTrail(riderId));
    await redis.hset(REDIS_KEYS.riderLocation(riderId), {
      lat: '13.085',
      lng: '80.273',
      speed: '4',
      ts: String(now),
      receivedAt: String(now),
    });
    const [o4] = await Order.insertMany([
      {
        customerId: custId,
        restaurantId: restId,
        items: [{ name: 'Dosa', price: 100, quantity: 1 }],
        total: 100,
        status: 'PICKED_UP',
        assignedRiderId: riderId,
        promisedDeliveryAt: new Date(now + 5 * 60_000),
        eta: { minutes: 20, driftMinutes: 4 },
        pickupLocation: { lat: 13.0827, lng: 80.2707 },
        deliveryLocation: { lat: 13.09, lng: 80.28 },
      },
    ]);
    const d4 = await senseService.evaluateOrder(o4);
    expect(d4.delay_detected).toBe(true);
    expect(d4.reason).toBe('TRAFFIC_DELAY');

    // 5. RIDER_DISCONNECTED
    await redis.zadd(REDIS_KEYS.RIDER_PRESENCE, now - 180_000, riderId);
    const d5 = await senseService.evaluateOrder(o4);
    expect(d5.delay_detected).toBe(true);
    expect(d5.reason).toBe('RIDER_DISCONNECTED');

    // 6. LONG_DISTANCE
    const [o6] = await Order.insertMany([
      {
        customerId: custId,
        restaurantId: restId,
        items: [{ name: 'Dosa', price: 100, quantity: 1 }],
        total: 100,
        status: 'PLACED',
        promisedDeliveryAt: new Date(now + 15 * 60_000),
        eta: { minutes: 35, driftMinutes: 0 },
        pickupLocation: { lat: 13.0827, lng: 80.2707 },
        deliveryLocation: { lat: 13.2, lng: 80.38 }, // ~17.5 km straight-line
      },
    ]);
    const d6 = await senseService.evaluateOrder(o6);
    expect(d6.delay_detected).toBe(true);
    expect(d6.reason).toBe('LONG_DISTANCE');

    // 7. UNKNOWN (SLA overrun without specific telemetry trigger, and on-time order)
    const [o7] = await Order.insertMany([
      {
        customerId: custId,
        restaurantId: restId,
        items: [{ name: 'Dosa', price: 100, quantity: 1 }],
        total: 100,
        status: 'PLACED',
        promisedDeliveryAt: new Date(now + 10 * 60_000),
        eta: { minutes: 25, driftMinutes: 0 },
        pickupLocation: { lat: 13.0827, lng: 80.2707 },
        deliveryLocation: { lat: 13.09, lng: 80.28 },
      },
    ]);
    const d7 = await senseService.evaluateOrder(o7);
    expect(d7.delay_detected).toBe(true);
    expect(d7.reason).toBe('UNKNOWN');
  });
});
