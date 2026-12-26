import 'dotenv/config';
import { signWebhookPayload } from '../apps/api/src/modules/payments/payment.service.js';
import { randomPointNear, stepToward, haversineKm } from '../apps/api/src/shared/geo.js';

function parseArgs(argv) {
  const args = {
    apiUrl: process.env.API_URL || 'http://localhost:5000',
    orders: 200,
    riders: 100,
    restaurants: 10,
    capacity: 2,
    pingIntervalMs: 5000,
    prepMs: 1200,
    timeoutRate: 0.1,
    lat: 13.0827,
    lng: 80.2707,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const k = argv[i];
    const v = argv[i + 1];
    if (k === '--api-url' && v) args.apiUrl = v;
    if (k === '--orders' && v) args.orders = Number(v);
    if (k === '--riders' && v) args.riders = Number(v);
    if (k === '--restaurants' && v) args.restaurants = Number(v);
    if (k === '--capacity' && v) args.capacity = Number(v);
    if (k === '--ping-interval' && v) args.pingIntervalMs = Number(v);
    if (k === '--prep-ms' && v) args.prepMs = Number(v);
    if (k === '--timeout-rate' && v) args.timeoutRate = Number(v);
  }
  return args;
}

async function httpJson(url, { method = 'GET', token, headers = {}, body } = {}) {
  const raw = body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined;
  const res = await fetch(url, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: raw,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status} ${url}: ${JSON.stringify(data)}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

async function run() {
  const cfg = parseArgs(process.argv.slice(2));
  const center = { lat: cfg.lat, lng: cfg.lng };
  const startedAt = Date.now();

  const stats = {
    ordersCreated: 0,
    paymentsSucceeded: 0,
    ordersReady: 0,
    offersAccepted: 0,
    offersTimedOut: 0,
    ordersDelivered: 0,
    pingsSent: 0,
    errors: 0,
  };

  // eslint-disable-next-line no-console
  console.log('Starting Tomato Live delivery simulator with config:', cfg);

  const actors = await httpJson(`${cfg.apiUrl}/api/eval/actors`, {
    method: 'POST',
    body: {
      riders: cfg.riders,
      restaurants: cfg.restaurants,
      customers: cfg.orders,
      near: center,
      rider_capacity: cfg.capacity,
    },
  });

  const riderState = actors.riders.map((r) => ({
    ...r,
    pos: randomPointNear(center, 1.8),
    activeOrder: null,
  }));
  const riderById = new Map(riderState.map((r) => [r.id, r]));

  const orderState = new Map();
  const seenTimedOutOffers = new Set();

  // 1. Create & pay orders in batches of 20
  for (let i = 0; i < cfg.orders; i += 20) {
    const slice = Array.from({ length: Math.min(20, cfg.orders - i) }, (_, j) => i + j);
    await Promise.all(
      slice.map(async (idx) => {
        try {
          const customer = actors.customers[idx];
          const restaurant = actors.restaurants[idx % actors.restaurants.length];
          const deliveryLoc = randomPointNear(center, 2.5);
          const order = await httpJson(`${cfg.apiUrl}/api/orders`, {
            method: 'POST',
            token: customer.token,
            headers: { 'Idempotency-Key': `sim-${startedAt}-${idx}` },
            body: {
              restaurant_id: restaurant.id,
              items: [{ name: 'Simulator Combo', price: 320, quantity: 1 }],
              delivery_location: deliveryLoc,
            },
          });
          stats.ordersCreated += 1;

          const webhookRaw = JSON.stringify({
            id: `sim_evt_${order.id}`,
            type: 'payment.succeeded',
            data: { order_id: order.id, amount: order.total },
          });
          await httpJson(`${cfg.apiUrl}/api/payments/webhook`, {
            method: 'POST',
            headers: { 'X-Signature': signWebhookPayload(webhookRaw) },
            body: webhookRaw,
          });
          stats.paymentsSucceeded += 1;

          orderState.set(order.id, {
            id: order.id,
            restaurantToken: restaurant.token,
            pickup: order.pickup_location,
            delivery: deliveryLoc,
            status: 'PLACED',
            riderId: null,
          });
        } catch {
          stats.errors += 1;
        }
      }),
    );
  }

  // 2. Simulate restaurant preparation: ACCEPTED -> READY
  const allOrders = [...orderState.values()];
  for (let i = 0; i < allOrders.length; i += 20) {
    const batch = allOrders.slice(i, i + 20);
    await Promise.all(
      batch.map(async (o) => {
        try {
          await httpJson(`${cfg.apiUrl}/api/orders/${o.id}/status`, {
            method: 'POST',
            token: o.restaurantToken,
            body: { status: 'ACCEPTED' },
          });
          o.status = 'ACCEPTED';
        } catch {
          stats.errors += 1;
        }
      }),
    );
  }

  await new Promise((r) => setTimeout(r, cfg.prepMs));

  for (let i = 0; i < allOrders.length; i += 20) {
    const batch = allOrders.slice(i, i + 20);
    await Promise.all(
      batch.map(async (o) => {
        try {
          await httpJson(`${cfg.apiUrl}/api/orders/${o.id}/status`, {
            method: 'POST',
            token: o.restaurantToken,
            body: { status: 'READY' },
          });
          o.status = 'READY';
          stats.ordersReady += 1;
        } catch {
          stats.errors += 1;
        }
      }),
    );
  }

  // 3. Periodic 5s rider GPS ping loop + offer polling + delivery progression
  const pingLoop = async () => {
    await Promise.all(
      riderState.map(async (r) => {
        const target = r.activeOrder
          ? r.activeOrder.status === 'PICKED_UP'
            ? r.activeOrder.delivery
            : r.activeOrder.pickup
          : randomPointNear(r.pos, 0.2);

        r.pos = stepToward(r.pos, target, 0.35);
        try {
          await httpJson(`${cfg.apiUrl}/api/riders/${r.id}/location`, {
            method: 'POST',
            token: r.token,
            body: {
              lat: r.pos.lat,
              lng: r.pos.lng,
              speed: 25,
              heading: 90,
              timestamp: new Date().toISOString(),
            },
          });
          stats.pingsSent += 1;
        } catch {
          // ignore transient ping errors
        }
      }),
    );
  };

  // Initial ping
  await pingLoop();
  const pingTimer = setInterval(pingLoop, cfg.pingIntervalMs);

  const deadline = Date.now() + 180_000;
  try {
    while (stats.ordersDelivered < stats.ordersReady && Date.now() < deadline) {
      // Poll offers for riders
      await Promise.all(
        riderState.map(async (r) => {
          try {
            const { offers } = await httpJson(`${cfg.apiUrl}/api/riders/${r.id}/offers`, { token: r.token });
            for (const off of offers) {
              if (seenTimedOutOffers.has(off.offer_id)) continue;
              if (Math.random() < cfg.timeoutRate) {
                seenTimedOutOffers.add(off.offer_id);
                stats.offersTimedOut += 1;
                continue; // let this offer time out naturally
              }
              await httpJson(`${cfg.apiUrl}/api/riders/${r.id}/offers/${off.offer_id}/accept`, {
                method: 'POST',
                token: r.token,
              });
              stats.offersAccepted += 1;
              const ord = orderState.get(off.order_id);
              if (ord) {
                ord.riderId = r.id;
                r.activeOrder = ord;
              }
            }
          } catch {
            // offer may have just expired or rider at capacity
          }
        }),
      );

      // Advance assigned orders: READY -> PICKED_UP -> DELIVERED
      for (const ord of orderState.values()) {
        if (!ord.riderId || ord.status === 'DELIVERED') continue;
        const r = riderById.get(ord.riderId);
        if (!r) continue;
        try {
          if (ord.status === 'READY' && haversineKm(r.pos, ord.pickup) < 0.6) {
            await httpJson(`${cfg.apiUrl}/api/orders/${ord.id}/status`, {
              method: 'POST',
              token: r.token,
              body: { status: 'PICKED_UP' },
            });
            ord.status = 'PICKED_UP';
          } else if (ord.status === 'PICKED_UP' && haversineKm(r.pos, ord.delivery) < 0.6) {
            await httpJson(`${cfg.apiUrl}/api/orders/${ord.id}/status`, {
              method: 'POST',
              token: r.token,
              body: { status: 'DELIVERED' },
            });
            ord.status = 'DELIVERED';
            r.activeOrder = null;
            stats.ordersDelivered += 1;
          } else {
            // Move rider closer between ticks
            const tgt = ord.status === 'PICKED_UP' ? ord.delivery : ord.pickup;
            r.pos = stepToward(r.pos, tgt, 0.7);
          }
        } catch {
          // retry next tick
        }
      }

      await new Promise((r) => setTimeout(r, 1000));
    }
  } finally {
    clearInterval(pingTimer);
  }

  const elapsedSec = +((Date.now() - startedAt) / 1000).toFixed(2);
  // eslint-disable-next-line no-console
  console.log('Simulation complete:', JSON.stringify({ elapsedSec, ...stats }, null, 2));
}

run().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(err);
  process.exit(1);
});
