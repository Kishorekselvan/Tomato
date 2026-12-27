import http from 'node:http';
import { io as ioClient } from 'socket.io-client';
import { initRealtime, closeRealtime } from '../src/infrastructure/realtime/socket.js';
import { publishRealtime } from '../src/infrastructure/realtime/publisher.js';
import { ROOMS, SOCKET_EVENTS } from '#shared/events/index.js';
import { app, api, setupTestEnv, resetTestState, teardownTestEnv } from './setup.js';

let server;
let baseUrl;

beforeAll(async () => {
  await setupTestEnv();
  server = http.createServer(app);
  await initRealtime(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;
});

beforeEach(resetTestState);

afterAll(async () => {
  await closeRealtime();
  await new Promise((resolve) => server.close(() => resolve()));
  await teardownTestEnv();
});

function connectSocket(token) {
  return ioClient(baseUrl, { auth: { token }, transports: ['websocket'], forceNew: true });
}

describe('LIVE TRACKING (SOCKET.IO)', () => {
  test('authorizes owner subscription, blocks non-owner, delivers location updates, and supports resync', async () => {
    const evalRes = await api()
      .post('/api/eval/actors')
      .send({ riders: 1, restaurants: 1, customers: 2, near: { lat: 13.0827, lng: 80.2707 } })
      .expect(201);
    const [cust1, cust2] = evalRes.body.customers;
    const restaurant = evalRes.body.restaurants[0];

    const orderRes = await api()
      .post('/api/orders')
      .set('Authorization', `Bearer ${cust1.token}`)
      .set('Idempotency-Key', 'tracking-test-1')
      .send({
        restaurant_id: restaurant.id,
        items: [{ name: 'Idli', price: 100, quantity: 1 }],
        delivery_location: { lat: 13.09, lng: 80.28 },
      })
      .expect(201);
    const orderId = orderRes.body.id;

    const s1 = connectSocket(cust1.token);
    const s2 = connectSocket(cust2.token);
    await Promise.all([
      new Promise((r) => s1.on('connect', r)),
      new Promise((r) => s2.on('connect', r)),
    ]);

    try {
      // Unauthorized customer rejected
      const unauthAck = await new Promise((r) => s2.emit('order:subscribe', { orderId }, r));
      expect(unauthAck.ok).toBe(false);
      expect(unauthAck.error).toBe('FORBIDDEN');

      // Authorized customer subscribes and gets snapshot
      const authAck = await new Promise((r) => s1.emit('order:subscribe', { orderId }, r));
      expect(authAck.ok).toBe(true);
      expect(authAck.snapshot.order.id).toBe(orderId);

      // Receives newer realtime location event (version=2000), drops stale (version=1000) and duplicate (version=2000)
      const received = [];
      s1.on(SOCKET_EVENTS.RIDER_LOCATION_UPDATED, (ev) => received.push(ev));

      await publishRealtime(ROOMS.order(orderId), SOCKET_EVENTS.RIDER_LOCATION_UPDATED, {
        orderId,
        riderId: 'r1',
        lat: 13.085,
        lng: 80.275,
        version: 2000,
      });
      await publishRealtime(ROOMS.order(orderId), SOCKET_EVENTS.RIDER_LOCATION_UPDATED, {
        orderId,
        riderId: 'r1',
        lat: 13.081,
        lng: 80.271,
        version: 1000, // stale: must be dropped by gateway
      });
      await publishRealtime(ROOMS.order(orderId), SOCKET_EVENTS.RIDER_LOCATION_UPDATED, {
        orderId,
        riderId: 'r1',
        lat: 13.085,
        lng: 80.275,
        version: 2000, // equal: must be dropped by gateway
      });

      await new Promise((r) => setTimeout(r, 150));
      expect(received).toHaveLength(1);
      expect(received[0].lat).toBe(13.085);
      expect(received[0].version).toBe(2000);
      expect(received[0].eventId).toBeTruthy();

      // Reconnection / resync
      s1.disconnect();
      s1.connect();
      await new Promise((r) => s1.on('connect', r));
      const resyncAck = await new Promise((r) => s1.emit('order:resync', { orderId }, r));
      expect(resyncAck.ok).toBe(true);
      expect(resyncAck.snapshot.order.id).toBe(orderId);
    } finally {
      s1.close();
      s2.close();
    }
  });
});
