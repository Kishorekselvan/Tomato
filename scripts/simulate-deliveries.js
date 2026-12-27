import 'dotenv/config';
import crypto from 'node:crypto';
import { haversineKm, stepToward } from '../apps/api/src/shared/geo.js';

const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET || 'whsec_aiopen_r2_test';
function signWebhookPayload(rawBody) {
  const t = Math.floor(Date.now() / 1000);
  const v1 = crypto.createHmac('sha256', WEBHOOK_SECRET).update(`${t}.${rawBody}`).digest('hex');
  return `t=${t},v1=${v1}`;
}

/** Mulberry32 deterministic PRNG so simulations can be replayed with --seed. */
function createRng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomNear(center, radiusKm, rand) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const r = radiusKm * Math.sqrt(rand());
  const theta = rand() * 2 * Math.PI;
  const dLat = (r / 111.32) * Math.cos(theta);
  const dLng = (r / (111.32 * Math.cos(toRad(center.lat)))) * Math.sin(theta);
  return { lat: +(center.lat + dLat).toFixed(6), lng: +(center.lng + dLng).toFixed(6) };
}

function parseArgs(argv) {
  const args = {
    apiUrl: (process.env.API_URL || 'http://localhost:5000').replace(/\/+$/, ''),
    orders: 20,
    riders: 10,
    restaurants: 3,
    capacity: 2,
    pingIntervalMs: 5000,
    prepMs: 1000,
    timeoutMs: 180_000,
    timeoutRate: 0.08,
    rejectRate: 0.05,
    seed: 42,
    lat: 13.0827,
    lng: 80.2707,
    confirmProduction: process.env.CONFIRM_PRODUCTION_SIMULATION === 'true',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const k = argv[i];
    const v = argv[i + 1];
    if (k === '--api-url' && v) args.apiUrl = v.replace(/\/+$/, '');
    if (k === '--orders' && v) args.orders = Number(v);
    if (k === '--riders' && v) args.riders = Number(v);
    if (k === '--restaurants' && v) args.restaurants = Number(v);
    if (k === '--capacity' && v) args.capacity = Number(v);
    if (k === '--ping-interval' && v) args.pingIntervalMs = Number(v);
    if (k === '--prep-ms' && v) args.prepMs = Number(v);
    if (k === '--timeout-ms' && v) args.timeoutMs = Number(v);
    if (k === '--timeout-rate' && v) args.timeoutRate = Number(v);
    if (k === '--reject-rate' && v) args.rejectRate = Number(v);
    if (k === '--seed' && v) args.seed = Number(v);
    if (k === '--confirm-production') args.confirmProduction = true;
  }
  return args;
}

function isLocalUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    return u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  } catch {
    return false;
  }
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

async function provisionActors(cfg, center, rand) {
  try {
    return await httpJson(`${cfg.apiUrl}/api/eval/actors`, {
      method: 'POST',
      body: {
        riders: cfg.riders,
        restaurants: cfg.restaurants,
        customers: cfg.orders,
        near: center,
        rider_capacity: cfg.capacity,
      },
    });
  } catch (err) {
    if (err.status !== 403 && err.status !== 404) throw err;
  }

  // Fallback to standard public /api/auth/register endpoints when /api/eval is disabled.
  const runTag = `${cfg.seed}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const simPass = crypto.randomBytes(16).toString('hex');
  const restaurants = [];
  for (let i = 0; i < cfg.restaurants; i += 1) {
    const res = await httpJson(`${cfg.apiUrl}/api/auth/register`, {
      method: 'POST',
      body: {
        role: 'RESTAURANT',
        email: `sim-rest-${runTag}-${i}@tomato.live`,
        password: simPass,
        name: `Sim Kitchen ${i + 1}`,
        location: randomNear(center, 1.5, rand),
        avgPrepMinutes: 10,
        menu: [{ name: 'Simulator Combo', price: 320 }],
      },
    });
    restaurants.push({ id: res.user.id, token: res.token });
  }

  const riders = [];
  for (let i = 0; i < cfg.riders; i += 1) {
    const res = await httpJson(`${cfg.apiUrl}/api/auth/register`, {
      method: 'POST',
      body: {
        role: 'RIDER',
        email: `sim-rider-${runTag}-${i}@tomato.live`,
        password: simPass,
        name: `Sim Rider ${i + 1}`,
        capacity: cfg.capacity,
      },
    });
    riders.push({ id: res.user.id, token: res.token, capacity: cfg.capacity });
  }

  const customers = [];
  for (let i = 0; i < cfg.orders; i += 1) {
    const res = await httpJson(`${cfg.apiUrl}/api/auth/register`, {
      method: 'POST',
      body: {
        role: 'CUSTOMER',
        email: `sim-cust-${runTag}-${i}@tomato.live`,
        password: simPass,
        name: `Sim Customer ${i + 1}`,
      },
    });
    customers.push({ id: res.user.id, token: res.token });
  }
  return { restaurants, riders, customers };
}

async function run() {
  const cfg = parseArgs(process.argv.slice(2));
  if (!isLocalUrl(cfg.apiUrl) && !cfg.confirmProduction) {
    throw new Error(
      `Refusing to run delivery simulation against non-local API (${cfg.apiUrl}) without --confirm-production.`,
    );
  }

  const rand = createRng(cfg.seed);
  const center = { lat: cfg.lat, lng: cfg.lng };
  const startedAt = Date.now();

  const stats = {
    seed: cfg.seed,
    apiUrl: cfg.apiUrl,
    ordersCreated: 0,
    paymentsSucceeded: 0,
    ordersReady: 0,
    offersGenerated: 0,
    offersAccepted: 0,
    offersRejected: 0,
    offersExpired: 0,
    ordersDelivered: 0,
    failedOperations: 0,
    averageDeliveryDurationSec: 0,
    maxConcurrentRiderOrders: 0,
    capacityViolations: 0,
    doubleAssignments: 0,
    pingsSent: 0,
  };

  // eslint-disable-next-line no-console
  console.log('Starting Tomato Live delivery simulator:', {
    apiUrl: cfg.apiUrl,
    orders: cfg.orders,
    riders: cfg.riders,
    restaurants: cfg.restaurants,
    capacity: cfg.capacity,
    seed: cfg.seed,
  });

  const actors = await provisionActors(cfg, center, rand);
  // eslint-disable-next-line no-console
  console.log(`Provisioned ${actors.restaurants.length} restaurants, ${actors.riders.length} riders, ${actors.customers.length} customers`);

  const riderState = actors.riders.map((r) => ({
    ...r,
    capacity: r.capacity ?? cfg.capacity,
    pos: randomNear(center, 1.8, rand),
    activeOrders: new Map(),
  }));

  const orderState = new Map();
  const seenOffers = new Set();
  const seenTimedOutOffers = new Set();
  const deliveryDurationsMs = [];

  // 1. Create & pay orders in batches of 20
  for (let i = 0; i < cfg.orders; i += 20) {
    const slice = Array.from({ length: Math.min(20, cfg.orders - i) }, (_, j) => i + j);
    await Promise.all(
      slice.map(async (idx) => {
        try {
          const customer = actors.customers[idx % actors.customers.length];
          const restaurant = actors.restaurants[idx % actors.restaurants.length];
          const deliveryLoc = randomNear(center, 2.5, rand);
          const order = await httpJson(`${cfg.apiUrl}/api/orders`, {
            method: 'POST',
            token: customer.token,
            headers: { 'Idempotency-Key': `sim-${cfg.seed}-${startedAt}-${idx}` },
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
            customerToken: customer.token,
            restaurantToken: restaurant.token,
            pickup: order.pickup_location,
            delivery: deliveryLoc,
            status: 'PLACED',
            riderId: null,
            placedAtMs: Date.now(),
          });
        } catch {
          stats.failedOperations += 1;
        }
      }),
    );
  }
  // eslint-disable-next-line no-console
  console.log(`Created & paid ${stats.ordersCreated} orders (${stats.paymentsSucceeded} webhooks succeeded)`);

  // 2. Simulate restaurant preparation: ACCEPTED -> READY
  const allOrders = [...orderState.values()];
  for (let i = 0; i < allOrders.length; i += 20) {
    await Promise.all(
      allOrders.slice(i, i + 20).map(async (o) => {
        try {
          await httpJson(`${cfg.apiUrl}/api/orders/${o.id}/status`, {
            method: 'POST',
            token: o.restaurantToken,
            body: { status: 'ACCEPTED' },
          });
          o.status = 'ACCEPTED';
        } catch {
          stats.failedOperations += 1;
        }
      }),
    );
  }

  await new Promise((r) => setTimeout(r, cfg.prepMs));

  for (let i = 0; i < allOrders.length; i += 20) {
    await Promise.all(
      allOrders.slice(i, i + 20).map(async (o) => {
        try {
          await httpJson(`${cfg.apiUrl}/api/orders/${o.id}/status`, {
            method: 'POST',
            token: o.restaurantToken,
            body: { status: 'READY' },
          });
          o.status = 'READY';
          stats.ordersReady += 1;
        } catch {
          stats.failedOperations += 1;
        }
      }),
    );
  }
  // eslint-disable-next-line no-console
  console.log(`Transitioned ${stats.ordersReady} orders to READY; waiting for worker dispatch...`);

  const pickNextTarget = (rider) => {
    const first = rider.activeOrders.values().next().value;
    if (!first) return randomNear(rider.pos, 0.2, rand);
    return first.status === 'PICKED_UP' ? first.delivery : first.pickup;
  };

  // 3. Periodic GPS ping loop
  const pingLoop = async () => {
    await Promise.all(
      riderState.map(async (r) => {
        const target = pickNextTarget(r);
        r.pos = stepToward(r.pos, target, 0.4);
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

  await pingLoop();
  const pingTimer = setInterval(pingLoop, cfg.pingIntervalMs);

  const deadline = Date.now() + cfg.timeoutMs;
  let lastProgressLog = Date.now();
  try {
    while (stats.ordersDelivered < stats.ordersReady && Date.now() < deadline) {
      await Promise.all(
        riderState.map(async (r) => {
          if (r.activeOrders.size >= r.capacity) return;
          try {
            const { offers } = await httpJson(`${cfg.apiUrl}/api/riders/${r.id}/offers`, { token: r.token });
            for (const off of offers) {
              if (!seenOffers.has(off.offer_id)) {
                seenOffers.add(off.offer_id);
                stats.offersGenerated += 1;
              }
              if (r.activeOrders.size >= r.capacity) break;
              if (seenTimedOutOffers.has(off.offer_id)) continue;

              const roll = rand();
              if (roll < cfg.rejectRate) {
                await httpJson(`${cfg.apiUrl}/api/riders/${r.id}/offers/${off.offer_id}/reject`, {
                  method: 'POST',
                  token: r.token,
                });
                stats.offersRejected += 1;
                continue;
              }
              if (roll < cfg.rejectRate + cfg.timeoutRate) {
                seenTimedOutOffers.add(off.offer_id);
                stats.offersExpired += 1;
                continue;
              }

              await httpJson(`${cfg.apiUrl}/api/riders/${r.id}/offers/${off.offer_id}/accept`, {
                method: 'POST',
                token: r.token,
              });
              stats.offersAccepted += 1;
              const ord = orderState.get(off.order_id);
              if (ord) {
                if (ord.riderId && ord.riderId !== r.id) {
                  stats.doubleAssignments += 1;
                }
                ord.riderId = r.id;
                r.activeOrders.set(ord.id, ord);
                if (r.activeOrders.size > stats.maxConcurrentRiderOrders) {
                  stats.maxConcurrentRiderOrders = r.activeOrders.size;
                }
                if (r.activeOrders.size > r.capacity) {
                  stats.capacityViolations += 1;
                }
              }
            }
          } catch {
            // offer may have expired or rider at capacity
          }
        }),
      );

      for (const r of riderState) {
        for (const ord of r.activeOrders.values()) {
          try {
            if (ord.status === 'READY' && haversineKm(r.pos, ord.pickup) < 0.7) {
              await httpJson(`${cfg.apiUrl}/api/orders/${ord.id}/status`, {
                method: 'POST',
                token: r.token,
                body: { status: 'PICKED_UP' },
              });
              ord.status = 'PICKED_UP';
            } else if (ord.status === 'PICKED_UP' && haversineKm(r.pos, ord.delivery) < 0.7) {
              await httpJson(`${cfg.apiUrl}/api/orders/${ord.id}/status`, {
                method: 'POST',
                token: r.token,
                body: { status: 'DELIVERED' },
              });
              ord.status = 'DELIVERED';
              r.activeOrders.delete(ord.id);
              stats.ordersDelivered += 1;
              deliveryDurationsMs.push(Date.now() - ord.placedAtMs);
            }
          } catch {
            // retry next tick
          }
        }
        if (r.activeOrders.size > 0) {
          r.pos = stepToward(r.pos, pickNextTarget(r), 0.7);
        }
      }

      if (Date.now() - lastProgressLog >= 10_000) {
        lastProgressLog = Date.now();
        // eslint-disable-next-line no-console
        console.log(`Progress: ${stats.ordersDelivered}/${stats.ordersReady} delivered | offers accepted=${stats.offersAccepted}, rejected=${stats.offersRejected}, expired=${stats.offersExpired}`);
      }

      await new Promise((r) => setTimeout(r, 1000));
    }
  } finally {
    clearInterval(pingTimer);
  }

  // 4. Verify final order states via API
  let verifiedDelivered = 0;
  for (const ord of allOrders) {
    try {
      const latest = await httpJson(`${cfg.apiUrl}/api/orders/${ord.id}`, { token: ord.customerToken });
      if (latest.status === 'DELIVERED') verifiedDelivered += 1;
    } catch {
      stats.failedOperations += 1;
    }
  }
  stats.ordersDelivered = Math.max(stats.ordersDelivered, verifiedDelivered);
  stats.averageDeliveryDurationSec =
    deliveryDurationsMs.length > 0
      ? +(deliveryDurationsMs.reduce((a, b) => a + b, 0) / deliveryDurationsMs.length / 1000).toFixed(2)
      : 0;

  const elapsedSec = +((Date.now() - startedAt) / 1000).toFixed(2);
  // eslint-disable-next-line no-console
  console.log('Simulation complete:', JSON.stringify({ elapsedSec, ...stats }, null, 2));

  if (stats.capacityViolations > 0 || stats.doubleAssignments > 0) {
    process.exit(1);
  }
}

run().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(err.message || err);
  process.exit(1);
});
