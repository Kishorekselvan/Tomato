import { api, setupTestEnv, resetTestState, teardownTestEnv } from './setup.js';
import { signWebhookPayload } from '../src/modules/payments/payment.service.js';

beforeAll(setupTestEnv);
beforeEach(resetTestState);
afterAll(teardownTestEnv);

async function createPendingOrder(total = 450) {
  const evalRes = await api()
    .post('/api/eval/actors')
    .send({ riders: 0, restaurants: 1, customers: 1, near: { lat: 13.0827, lng: 80.2707 } })
    .expect(201);
  const { restaurants, customers } = evalRes.body;

  const orderRes = await api()
    .post('/api/orders')
    .set('Authorization', `Bearer ${customers[0].token}`)
    .set('Idempotency-Key', `pay-test-${Date.now()}-${Math.random()}`)
    .send({
      restaurant_id: restaurants[0].id,
      items: [{ name: 'Thali', price: total, quantity: 1 }],
      delivery_location: { lat: 13.09, lng: 80.28 },
    })
    .expect(201);

  return { order: orderRes.body, customerToken: customers[0].token };
}

describe('PAYMENTS WEBHOOK', () => {
  test('valid signature transitions PENDING_PAYMENT -> PLACED and deduplicates same event ID', async () => {
    const { order, customerToken } = await createPendingOrder(450);
    const body = { id: 'event_123', type: 'payment.succeeded', data: { order_id: order.id, amount: 450 } };
    const raw = JSON.stringify(body);
    const sig = signWebhookPayload(raw);

    const res = await api()
      .post('/api/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Signature', sig)
      .send(raw)
      .expect(200);
    expect(res.body.duplicate).toBe(false);
    expect(res.body.status).toBe('SUCCEEDED');

    const fetched = await api()
      .get(`/api/orders/${order.id}`)
      .set('Authorization', `Bearer ${customerToken}`)
      .expect(200);
    expect(fetched.body.status).toBe('PLACED');

    // Duplicate event ID is handled idempotently
    const dup = await api()
      .post('/api/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Signature', sig)
      .send(raw)
      .expect(200);
    expect(dup.body.duplicate).toBe(true);
  });

  test('rejects missing, malformed, forged signature, expired and future timestamps', async () => {
    const { order } = await createPendingOrder(450);
    const raw = JSON.stringify({ id: 'event_bad', type: 'payment.succeeded', data: { order_id: order.id, amount: 450 } });

    await api().post('/api/payments/webhook').set('Content-Type', 'application/json').send(raw).expect(401);
    await api()
      .post('/api/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Signature', 'malformed-header')
      .send(raw)
      .expect(401);
    await api()
      .post('/api/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Signature', `t=${Math.floor(Date.now() / 1000)},v1=${'0'.repeat(64)}`)
      .send(raw)
      .expect(401);

    const expiredTs = Math.floor(Date.now() / 1000) - 3600;
    await api()
      .post('/api/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Signature', signWebhookPayload(raw, expiredTs))
      .send(raw)
      .expect(401);

    const futureTs = Math.floor(Date.now() / 1000) + 3600;
    await api()
      .post('/api/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Signature', signWebhookPayload(raw, futureTs))
      .send(raw)
      .expect(401);
  });

  test('rejects incorrect currency, unknown event type, and handles concurrent duplicate webhooks', async () => {
    const { order, customerToken } = await createPendingOrder(450);

    const badCurr = JSON.stringify({
      id: 'evt_curr',
      type: 'payment.succeeded',
      data: { order_id: order.id, amount: 450, currency: 'USD' },
    });
    const currRes = await api()
      .post('/api/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Signature', signWebhookPayload(badCurr))
      .send(badCurr)
      .expect(422);
    expect(currRes.body.error.code).toBe('CURRENCY_MISMATCH');

    const badType = JSON.stringify({
      id: 'evt_unknown',
      type: 'payment.refunded',
      data: { order_id: order.id, amount: 450 },
    });
    await api()
      .post('/api/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Signature', signWebhookPayload(badType))
      .send(badType)
      .expect(400);

    // Concurrent duplicate webhooks with same event ID
    const okRaw = JSON.stringify({
      id: 'evt_concurrent_1',
      type: 'payment.succeeded',
      data: { order_id: order.id, amount: 450 },
    });
    const sig = signWebhookPayload(okRaw);
    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        api().post('/api/payments/webhook').set('Content-Type', 'application/json').set('X-Signature', sig).send(okRaw),
      ),
    );
    expect(responses.every((r) => r.status === 200)).toBe(true);
    const fetched = await api().get(`/api/orders/${order.id}`).set('Authorization', `Bearer ${customerToken}`).expect(200);
    expect(fetched.body.status).toBe('PLACED');
  });

  test('payment success racing with customer cancellation never leaves order both cancelled and placed', async () => {
    const { order, customerToken } = await createPendingOrder(450);
    const raw = JSON.stringify({
      id: `evt_cancel_race_${order.id}`,
      type: 'payment.succeeded',
      data: { order_id: order.id, amount: 450 },
    });

    const [payRes, cancelRes] = await Promise.all([
      api().post('/api/payments/webhook').set('Content-Type', 'application/json').set('X-Signature', signWebhookPayload(raw)).send(raw),
      api().post(`/api/orders/${order.id}/status`).set('Authorization', `Bearer ${customerToken}`).send({ status: 'CANCELLED', reason: 'Changed mind' }),
    ]);

    const final = await api().get(`/api/orders/${order.id}`).set('Authorization', `Bearer ${customerToken}`).expect(200);
    expect(['PLACED', 'CANCELLED']).toContain(final.body.status);
    if (final.body.status === 'CANCELLED') {
      expect(cancelRes.status).toBe(200);
    } else {
      expect(payRes.status).toBe(200);
    }
  });

  test('rejects incorrect amount (422) and duplicate payment with different event ID (409)', async () => {
    const { order } = await createPendingOrder(450);

    // Wrong amount
    const wrongAmt = JSON.stringify({
      id: 'event_wrong_amt',
      type: 'payment.succeeded',
      data: { order_id: order.id, amount: 100 },
    });
    const wrongRes = await api()
      .post('/api/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Signature', signWebhookPayload(wrongAmt))
      .send(wrongAmt)
      .expect(422);
    expect(wrongRes.body.error.code).toBe('AMOUNT_MISMATCH');

    // Correct payment
    const okRaw = JSON.stringify({
      id: 'event_ok_1',
      type: 'payment.succeeded',
      data: { order_id: order.id, amount: 450 },
    });
    await api()
      .post('/api/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Signature', signWebhookPayload(okRaw))
      .send(okRaw)
      .expect(200);

    // Second payment with different event ID -> 409
    const dupPayRaw = JSON.stringify({
      id: 'event_ok_2',
      type: 'payment.succeeded',
      data: { order_id: order.id, amount: 450 },
    });
    const dupRes = await api()
      .post('/api/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Signature', signWebhookPayload(dupPayRaw))
      .send(dupPayRaw)
      .expect(409);
    expect(dupRes.body.error.code).toBe('DUPLICATE_PAYMENT');
  });
});
