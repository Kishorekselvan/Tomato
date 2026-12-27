import http from 'node:http';
import { EventEmitter } from 'node:events';
import { io as ioClient } from 'socket.io-client';
import { REDIS_KEYS } from '#shared/constants/index.js';
import { ROOMS, SOCKET_EVENTS } from '#shared/events/index.js';
import { getRedis } from '../src/infrastructure/redis/client.js';
import { initRealtime, closeRealtime, buildOrderSnapshot } from '../src/infrastructure/realtime/socket.js';
import { publishRealtime } from '../src/infrastructure/realtime/publisher.js';
import { trackingController } from '../src/modules/tracking/tracking.controller.js';
import { Order } from '../src/modules/orders/order.model.js';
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

  test('delivers exactly one notification per client across two API instances (no Redis adapter double-broadcast)', async () => {
    const server2 = http.createServer(app);
    await initRealtime(server2);
    await new Promise((resolve) => server2.listen(0, '127.0.0.1', resolve));
    const url2 = `http://127.0.0.1:${server2.address().port}`;

    try {
      const evalRes = await api()
        .post('/api/eval/actors')
        .send({ riders: 0, restaurants: 1, customers: 1, near: { lat: 13.0827, lng: 80.2707 } })
        .expect(201);
      const cust = evalRes.body.customers[0];
      const rest = evalRes.body.restaurants[0];

      const orderRes = await api()
        .post('/api/orders')
        .set('Authorization', `Bearer ${cust.token}`)
        .set('Idempotency-Key', 'cluster-test-1')
        .send({
          restaurant_id: rest.id,
          items: [{ name: 'Idli', price: 100, quantity: 1 }],
          delivery_location: { lat: 13.09, lng: 80.28 },
        })
        .expect(201);
      const orderId = orderRes.body.id;

      const c1 = connectSocket(cust.token);
      const c2 = ioClient(url2, { auth: { token: cust.token }, transports: ['websocket'], forceNew: true });
      await Promise.all([new Promise((r) => c1.on('connect', r)), new Promise((r) => c2.on('connect', r))]);

      try {
        await new Promise((r) => c1.emit('order:subscribe', { orderId }, r));
        await new Promise((r) => c2.emit('order:subscribe', { orderId }, r));

        const c1Events = [];
        const c2Events = [];
        c1.on(SOCKET_EVENTS.ORDER_STATUS_UPDATED, (e) => c1Events.push(e));
        c2.on(SOCKET_EVENTS.ORDER_STATUS_UPDATED, (e) => c2Events.push(e));

        await publishRealtime(ROOMS.order(orderId), SOCKET_EVENTS.ORDER_STATUS_UPDATED, {
          orderId,
          from: 'PLACED',
          to: 'ACCEPTED',
          version: 2,
        });

        await new Promise((r) => setTimeout(r, 200));
        expect(c1Events).toHaveLength(1);
        expect(c2Events).toHaveLength(1);
      } finally {
        c1.close();
        c2.close();
      }
    } finally {
      await new Promise((resolve) => server2.close(() => resolve()));
    }
  });

  test('SSE handles normal, slow backpressured, overflowing disconnected clients, and stale offline rider snapshots', async () => {
    const evalRes = await api()
      .post('/api/eval/actors')
      .send({ riders: 1, restaurants: 1, customers: 1, near: { lat: 13.0827, lng: 80.2707 } })
      .expect(201);
    const cust = evalRes.body.customers[0];
    const rest = evalRes.body.restaurants[0];
    const rider = evalRes.body.riders[0];

    const [order] = await Order.insertMany([
      {
        customerId: cust.id,
        restaurantId: rest.id,
        assignedRiderId: rider.id,
        items: [{ name: 'Dosa', price: 100, quantity: 1 }],
        total: 100,
        status: 'PICKED_UP',
        pickupLocation: { lat: 13.0827, lng: 80.2707 },
        deliveryLocation: { lat: 13.095, lng: 80.285 },
      },
    ]);

    // Stale offline rider -> snapshot must NOT expose stale location as current
    await getRedis().zadd(REDIS_KEYS.RIDER_PRESENCE, Date.now() - 120_000, rider.id);
    const snap = await buildOrderSnapshot(order);
    expect(snap.rider_online).toBe(false);
    expect(snap.rider_location).toBeNull();
    expect(snap.rider_location_stale).toBe(true);

    // Slow backpressured SSE response mock
    const makeMockRes = ({ backpressured = false } = {}) => {
      const ee = new EventEmitter();
      ee.headers = {};
      ee.chunks = [];
      ee.writableEnded = false;
      ee.writableNeedDrain = backpressured;
      ee.setHeader = (k, v) => { ee.headers[k] = v; };
      ee.flushHeaders = () => {};
      ee.write = (chunk) => {
        ee.chunks.push(chunk);
        return !ee.writableNeedDrain;
      };
      ee.end = () => { ee.writableEnded = true; };
      return ee;
    };

    const req1 = new EventEmitter();
    req1.user = { id: cust.id, role: 'CUSTOMER' };
    req1.params = { id: String(order._id) };
    const res1 = makeMockRes({ backpressured: true });

    await trackingController.streamOrder(req1, res1);
    expect(res1.chunks[0]).toContain('event: order.snapshot');

    // Overflowing slow client (> 64 queued chunks) is disconnected cleanly
    for (let i = 0; i < 70; i += 1) {
      await publishRealtime(ROOMS.order(order._id), SOCKET_EVENTS.ORDER_STATUS_UPDATED, {
        orderId: String(order._id),
        to: 'PICKED_UP',
        version: i + 1,
      });
    }
    await new Promise((r) => setTimeout(r, 150));
    expect(res1.writableEnded).toBe(true);
    req1.emit('close');
  });
});
