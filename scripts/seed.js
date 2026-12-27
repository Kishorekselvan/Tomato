import 'dotenv/config';
import crypto from 'node:crypto';
import bcrypt from 'bcrypt';
import mongoose from 'mongoose';
import {
  DELAY_REASONS,
  OFFER_STATUS,
  ORDER_STATUS,
  RECOMMENDED_ACTIONS,
  REDIS_KEYS,
  ROLES,
  SYSTEM_ACTOR,
} from '#shared/constants/index.js';
import { env } from '../apps/api/src/config/env.js';
import { connectDatabase, disconnectDatabase, syncIndexes } from '../apps/api/src/config/database.js';
import { closeAllRedis, getRedis } from '../apps/api/src/infrastructure/redis/client.js';
import { addRiderActiveOrder, ingestRiderLocation } from '../apps/api/src/infrastructure/redis/geo.js';
import { randomPointNear } from '../apps/api/src/shared/geo.js';
import { User } from '../apps/api/src/modules/users/user.model.js';
import { Customer } from '../apps/api/src/modules/customers/customer.model.js';
import { Restaurant } from '../apps/api/src/modules/restaurants/restaurant.model.js';
import { Rider } from '../apps/api/src/modules/riders/rider.model.js';
import { Order } from '../apps/api/src/modules/orders/order.model.js';
import { OrderEvent } from '../apps/api/src/modules/orders/orderEvent.model.js';
import { Offer } from '../apps/api/src/modules/dispatch/offer.model.js';
import { DelayAlert } from '../apps/api/src/modules/analytics/delayAlert.model.js';

const CENTER = { lat: 13.0827, lng: 80.2707 };

const RESTAURANT_DEFS = [
  {
    email: 'restaurant1@tomato.live',
    name: 'Spice Garden Kitchen',
    address: '14 Cathedral Road, Gopalapuram, Chennai',
    avgPrepMinutes: 12,
    menu: [
      { name: 'Chicken Biryani', price: 280 },
      { name: 'Paneer Tikka', price: 220 },
      { name: 'Butter Naan', price: 65 },
    ],
  },
  {
    email: 'restaurant2@tomato.live',
    name: 'Madras Dosa Express',
    address: '42 Luz Church Road, Mylapore, Chennai',
    avgPrepMinutes: 8,
    menu: [
      { name: 'Ghee Roast Dosa', price: 140 },
      { name: 'Masala Idli Platter', price: 110 },
      { name: 'Filter Coffee', price: 60 },
    ],
  },
  {
    email: 'restaurant3@tomato.live',
    name: 'Wok & Roll Bistro',
    address: '88 Khader Nawaz Khan Road, Nungambakkam, Chennai',
    avgPrepMinutes: 15,
    menu: [
      { name: 'Hakka Noodles', price: 210 },
      { name: 'Chilli Paneer', price: 240 },
      { name: 'Veg Manchurian', price: 190 },
    ],
  },
];

// 24 demo orders spanning all lifecycle states and recent hours
const ORDER_BLUEPRINTS = [
  // 8 DELIVERED orders across recent hours
  { status: ORDER_STATUS.DELIVERED, hoursAgo: 6, prepMin: 11, deliveryMin: 24, riderIdx: 0 },
  { status: ORDER_STATUS.DELIVERED, hoursAgo: 5, prepMin: 10, deliveryMin: 21, riderIdx: 1 },
  { status: ORDER_STATUS.DELIVERED, hoursAgo: 4, prepMin: 14, deliveryMin: 29, riderIdx: 2 },
  { status: ORDER_STATUS.DELIVERED, hoursAgo: 3, prepMin: 9, deliveryMin: 19, riderIdx: 3 },
  { status: ORDER_STATUS.DELIVERED, hoursAgo: 2, prepMin: 12, deliveryMin: 26, riderIdx: 4 },
  { status: ORDER_STATUS.DELIVERED, hoursAgo: 2, prepMin: 15, deliveryMin: 31, riderIdx: 5 },
  { status: ORDER_STATUS.DELIVERED, hoursAgo: 1, prepMin: 8, deliveryMin: 18, riderIdx: 6 },
  { status: ORDER_STATUS.DELIVERED, hoursAgo: 1, prepMin: 13, deliveryMin: 27, riderIdx: 7 },
  // 5 PICKED_UP orders (active rider assignments; riders 0..4 each take 1)
  { status: ORDER_STATUS.PICKED_UP, hoursAgo: 0.5, prepMin: 10, riderIdx: 0, etaMin: 7 },
  { status: ORDER_STATUS.PICKED_UP, hoursAgo: 0.45, prepMin: 12, riderIdx: 1, etaMin: 9 },
  { status: ORDER_STATUS.PICKED_UP, hoursAgo: 0.4, prepMin: 9, riderIdx: 2, etaMin: 6 },
  { status: ORDER_STATUS.PICKED_UP, hoursAgo: 0.35, prepMin: 14, riderIdx: 3, etaMin: 11 },
  { status: ORDER_STATUS.PICKED_UP, hoursAgo: 0.3, prepMin: 11, riderIdx: 4, etaMin: 8, delayed: 'TRAFFIC' },
  // 4 READY orders (2 assigned to riders 5 & 6, 2 awaiting dispatch)
  { status: ORDER_STATUS.READY, hoursAgo: 0.28, prepMin: 10, riderIdx: 5, etaMin: 12 },
  { status: ORDER_STATUS.READY, hoursAgo: 0.25, prepMin: 12, riderIdx: 6, etaMin: 14 },
  { status: ORDER_STATUS.READY, hoursAgo: 0.22, prepMin: 10, riderIdx: null, delayed: 'DISPATCH' },
  { status: ORDER_STATUS.READY, hoursAgo: 0.15, prepMin: 9, riderIdx: null },
  // 3 ACCEPTED orders (1 with prep delay for Tomato Sense)
  { status: ORDER_STATUS.ACCEPTED, hoursAgo: 0.45, prepMin: 10, riderIdx: null, delayed: 'PREP' },
  { status: ORDER_STATUS.ACCEPTED, hoursAgo: 0.15, prepMin: 12, riderIdx: null },
  { status: ORDER_STATUS.ACCEPTED, hoursAgo: 0.1, prepMin: 15, riderIdx: null },
  // 2 PLACED orders
  { status: ORDER_STATUS.PLACED, hoursAgo: 0.08, riderIdx: null },
  { status: ORDER_STATUS.PLACED, hoursAgo: 0.05, riderIdx: null },
  // 1 PENDING_PAYMENT & 1 CANCELLED
  { status: ORDER_STATUS.PENDING_PAYMENT, hoursAgo: 0.03, riderIdx: null },
  { status: ORDER_STATUS.CANCELLED, hoursAgo: 1.5, riderIdx: null },
];

function buildEventsForOrder(orderId, customerId, restaurantId, riderId, bp, timestamps) {
  const events = [
    {
      orderId,
      type: 'CREATED',
      from: null,
      to: ORDER_STATUS.PENDING_PAYMENT,
      actor: { id: String(customerId), role: ROLES.CUSTOMER },
      at: timestamps.createdAt,
    },
  ];
  if (bp.status === ORDER_STATUS.PENDING_PAYMENT) return events;

  if (bp.status === ORDER_STATUS.CANCELLED) {
    events.push({
      orderId,
      type: 'STATUS_CHANGED',
      from: ORDER_STATUS.PENDING_PAYMENT,
      to: ORDER_STATUS.CANCELLED,
      actor: { id: String(customerId), role: ROLES.CUSTOMER },
      reason: 'Customer cancelled demo order before payment',
      at: timestamps.cancelledAt,
    });
    return events;
  }

  events.push({
    orderId,
    type: 'STATUS_CHANGED',
    from: ORDER_STATUS.PENDING_PAYMENT,
    to: ORDER_STATUS.PLACED,
    actor: SYSTEM_ACTOR,
    reason: 'Payment webhook verified',
    at: timestamps.placedAt,
  });
  if (bp.status === ORDER_STATUS.PLACED) return events;

  events.push({
    orderId,
    type: 'STATUS_CHANGED',
    from: ORDER_STATUS.PLACED,
    to: ORDER_STATUS.ACCEPTED,
    actor: { id: String(restaurantId), role: ROLES.RESTAURANT },
    at: timestamps.acceptedAt,
  });
  if (bp.status === ORDER_STATUS.ACCEPTED) return events;

  events.push({
    orderId,
    type: 'STATUS_CHANGED',
    from: ORDER_STATUS.ACCEPTED,
    to: ORDER_STATUS.READY,
    actor: { id: String(restaurantId), role: ROLES.RESTAURANT },
    at: timestamps.readyAt,
  });

  if (riderId) {
    events.push({
      orderId,
      type: 'RIDER_ASSIGNED',
      from: ORDER_STATUS.READY,
      to: ORDER_STATUS.READY,
      actor: { id: String(riderId), role: ROLES.RIDER },
      data: { riderId: String(riderId) },
      at: timestamps.assignedAt,
    });
  }
  if (bp.status === ORDER_STATUS.READY) return events;

  events.push({
    orderId,
    type: 'STATUS_CHANGED',
    from: ORDER_STATUS.READY,
    to: ORDER_STATUS.PICKED_UP,
    actor: { id: String(riderId), role: ROLES.RIDER },
    at: timestamps.pickedUpAt,
  });
  if (bp.status === ORDER_STATUS.PICKED_UP) return events;

  events.push({
    orderId,
    type: 'STATUS_CHANGED',
    from: ORDER_STATUS.PICKED_UP,
    to: ORDER_STATUS.DELIVERED,
    actor: { id: String(riderId), role: ROLES.RIDER },
    at: timestamps.deliveredAt,
  });
  return events;
}

async function seed() {
  const hasConfirmFlag = process.argv.includes('--confirm-production');
  if (env.NODE_ENV === 'production' && (process.env.ALLOW_PRODUCTION_SEED !== 'true' || !hasConfirmFlag)) {
    throw new Error(
      'Seeding is disabled in production. Pass --confirm-production and set ALLOW_PRODUCTION_SEED=true and SEED_ADMIN_PASSWORD explicitly.',
    );
  }

  const adminEmail = (process.env.SEED_ADMIN_EMAIL || 'admin@tomato.live').toLowerCase();
  const adminPassword = process.env.SEED_ADMIN_PASSWORD;
  if (env.NODE_ENV === 'production' && (!adminPassword || adminPassword.length < 12)) {
    throw new Error('SEED_ADMIN_PASSWORD (min 12 chars) is required when seeding in production.');
  }
  const effectiveAdminPass = adminPassword || crypto.randomBytes(16).toString('hex');
  const samplePass = process.env.SEED_SAMPLE_PASSWORD || crypto.randomBytes(16).toString('hex');

  await connectDatabase();
  await syncIndexes();
  const redis = getRedis();
  await redis.ping();

  const adminHash = await bcrypt.hash(effectiveAdminPass, env.BCRYPT_ROUNDS);
  const sampleHash = await bcrypt.hash(samplePass, env.BCRYPT_ROUNDS);

  // 1. Idempotent Admin user (never overwrites existing password, never prints secret)
  let admin = await User.findOne({ email: adminEmail }).lean();
  let adminCreated = false;
  if (!admin) {
    admin = await User.create({
      email: adminEmail,
      passwordHash: adminHash,
      role: ROLES.ADMIN,
      name: 'Tomato Ops Admin',
    });
    adminCreated = true;
  }

  // 2. Idempotent 3 Restaurants
  const restaurants = [];
  let restaurantsCreated = 0;
  for (const def of RESTAURANT_DEFS) {
    let u = await User.findOne({ email: def.email }).lean();
    let rest;
    if (!u) {
      const id = new mongoose.Types.ObjectId();
      u = await User.create({
        _id: id,
        email: def.email,
        passwordHash: sampleHash,
        role: ROLES.RESTAURANT,
        name: def.name,
      });
      rest = await Restaurant.create({
        _id: id,
        name: def.name,
        address: def.address,
        location: randomPointNear(CENTER, 1.5),
        avgPrepMinutes: def.avgPrepMinutes,
        isOpen: true,
        acceptsOpenItems: true,
        menu: def.menu,
      });
      restaurantsCreated += 1;
    } else {
      rest = await Restaurant.findById(u._id).lean();
    }
    if (rest) restaurants.push(rest);
  }

  // 3. Idempotent 10 Riders with valid locations, Redis GEO, and Redis presence
  const riders = [];
  let ridersCreated = 0;
  const nowMs = Date.now();
  for (let i = 0; i < 10; i += 1) {
    const email = `rider${i + 1}@tomato.live`;
    let u = await User.findOne({ email }).lean();
    let rider;
    if (!u) {
      const id = new mongoose.Types.ObjectId();
      const loc = randomPointNear(CENTER, 2.0);
      u = await User.create({
        _id: id,
        email,
        passwordHash: sampleHash,
        role: ROLES.RIDER,
        name: `Rider ${i + 1}`,
      });
      rider = await Rider.create({
        _id: id,
        name: `Rider ${i + 1}`,
        capacity: 2,
        lastKnownLocation: { ...loc, at: new Date(nowMs), ts: nowMs },
      });
      await ingestRiderLocation(String(id), { lat: loc.lat, lng: loc.lng, speed: 18, heading: 90, ts: nowMs, receivedAt: nowMs });
      ridersCreated += 1;
    } else {
      rider = await Rider.findById(u._id).lean();
      if (rider?.lastKnownLocation?.lat != null && rider?.lastKnownLocation?.lng != null) {
        await ingestRiderLocation(String(rider._id), {
          lat: rider.lastKnownLocation.lat,
          lng: rider.lastKnownLocation.lng,
          speed: 18,
          heading: 90,
          ts: nowMs,
          receivedAt: nowMs,
        });
      }
    }
    if (rider) riders.push(rider);
  }

  // 4. Idempotent 20 Customers
  const customers = [];
  let customersCreated = 0;
  for (let i = 0; i < 20; i += 1) {
    const email = `customer${i + 1}@tomato.live`;
    let u = await User.findOne({ email }).lean();
    let cust;
    if (!u) {
      const id = new mongoose.Types.ObjectId();
      const name = `Demo Customer ${i + 1}`;
      u = await User.create({
        _id: id,
        email,
        passwordHash: sampleHash,
        role: ROLES.CUSTOMER,
        name,
      });
      cust = await Customer.create({
        _id: id,
        name,
        address: randomPointNear(CENTER, 2.2),
      });
      customersCreated += 1;
    } else {
      cust = await Customer.findById(u._id).lean();
    }
    if (cust) customers.push(cust);
  }

  // 5. Idempotent 24 Demo Orders + OrderEvents + Offers + DelayAlerts
  let ordersCreated = 0;
  let eventsCreated = 0;
  for (let idx = 0; idx < ORDER_BLUEPRINTS.length; idx += 1) {
    const bp = ORDER_BLUEPRINTS[idx];
    const customer = customers[idx % customers.length];
    const restaurant = restaurants[idx % restaurants.length];
    const idempotencyKey = `seed-demo-order-${String(idx + 1).padStart(2, '0')}`;

    const existing = await Order.findOne({ customerId: customer._id, idempotencyKey }).lean();
    if (existing) continue;

    const assignedRider = bp.riderIdx != null ? riders[bp.riderIdx % riders.length] : null;
    const menuItem = restaurant.menu[idx % restaurant.menu.length] || { name: 'Chef Special', price: 250 };
    const qty = (idx % 2) + 1;
    const total = menuItem.price * qty;

    const createdAt = new Date(nowMs - bp.hoursAgo * 3600_000);
    const placedAt = new Date(createdAt.getTime() + 15_000);
    const acceptedAt = new Date(placedAt.getTime() + 45_000);
    const prepMs = (bp.prepMin || restaurant.avgPrepMinutes || 12) * 60_000;
    const readyAt = new Date(acceptedAt.getTime() + prepMs);
    const assignedAt = assignedRider ? new Date(readyAt.getTime() + 25_000) : null;
    const pickedUpAt =
      assignedRider && [ORDER_STATUS.PICKED_UP, ORDER_STATUS.DELIVERED].includes(bp.status)
        ? new Date(assignedAt.getTime() + 4 * 60_000)
        : null;
    const deliveredAt =
      assignedRider && bp.status === ORDER_STATUS.DELIVERED
        ? new Date(placedAt.getTime() + (bp.deliveryMin || 25) * 60_000)
        : null;
    const cancelledAt = bp.status === ORDER_STATUS.CANCELLED ? new Date(createdAt.getTime() + 120_000) : null;
    const promisedDeliveryAt = new Date(placedAt.getTime() + 30 * 60_000);

    const orderId = new mongoose.Types.ObjectId();
    const isActiveAssigned =
      assignedRider && [ORDER_STATUS.READY, ORDER_STATUS.PICKED_UP].includes(bp.status);

    await Order.create({
      _id: orderId,
      customerId: customer._id,
      restaurantId: restaurant._id,
      items: [{ name: menuItem.name, price: menuItem.price, quantity: qty }],
      total,
      currency: 'INR',
      status: bp.status,
      version: bp.status === ORDER_STATUS.DELIVERED ? 5 : 2,
      idempotencyKey,
      pickupLocation: restaurant.location,
      deliveryLocation: customer.address || randomPointNear(CENTER, 2.2),
      prepMinutes: restaurant.avgPrepMinutes,
      assignedRiderId: assignedRider ? assignedRider._id : null,
      capacityReleasedAt: bp.status === ORDER_STATUS.DELIVERED ? deliveredAt : null,
      placedAt: bp.status !== ORDER_STATUS.PENDING_PAYMENT && bp.status !== ORDER_STATUS.CANCELLED ? placedAt : undefined,
      acceptedAt: [ORDER_STATUS.ACCEPTED, ORDER_STATUS.READY, ORDER_STATUS.PICKED_UP, ORDER_STATUS.DELIVERED].includes(bp.status)
        ? acceptedAt
        : undefined,
      readyAt: [ORDER_STATUS.READY, ORDER_STATUS.PICKED_UP, ORDER_STATUS.DELIVERED].includes(bp.status) ? readyAt : undefined,
      assignedAt: assignedAt || undefined,
      pickedUpAt: pickedUpAt || undefined,
      deliveredAt: deliveredAt || undefined,
      cancelledAt: cancelledAt || undefined,
      promisedDeliveryAt,
      eta: bp.etaMin != null ? { minutes: bp.etaMin, updatedAt: new Date(nowMs) } : undefined,
      createdAt,
      updatedAt: new Date(nowMs),
    });
    ordersCreated += 1;

    const orderEvents = buildEventsForOrder(orderId, customer._id, restaurant._id, assignedRider?._id, bp, {
      createdAt,
      placedAt,
      acceptedAt,
      readyAt,
      assignedAt,
      pickedUpAt,
      deliveredAt,
      cancelledAt,
    });
    await OrderEvent.insertMany(orderEvents);
    eventsCreated += orderEvents.length;

    if (assignedRider) {
      await Offer.create({
        orderId,
        riderId: assignedRider._id,
        status: OFFER_STATUS.ACCEPTED,
        attempt: 1,
        expiresAt: new Date(readyAt.getTime() + 30_000),
        respondedAt: assignedAt,
        reservationConvertedAt: assignedAt,
        explanation: {
          strategy: 'NEAREST_AVAILABLE_RIDER',
          rank: 1,
          distanceKm: +(0.4 + (idx % 5) * 0.25).toFixed(2),
          availableCapacity: 2,
          etaToPickupMinutes: 4,
          summary: `Assigned nearest eligible rider (${assignedRider.name})`,
        },
      });
    }

    if (isActiveAssigned) {
      await Rider.updateOne(
        { _id: assignedRider._id, $expr: { $lt: [{ $add: ['$activeOrders', '$reservedSlots'] }, '$capacity'] } },
        { $inc: { activeOrders: 1, 'stats.offered': 1, 'stats.accepted': 1 } },
      );
      await addRiderActiveOrder(String(assignedRider._id), String(orderId));
    } else if (assignedRider && bp.status === ORDER_STATUS.DELIVERED) {
      await Rider.updateOne(
        { _id: assignedRider._id },
        { $inc: { 'stats.offered': 1, 'stats.accepted': 1, 'stats.delivered': 1 } },
      );
    }

    if (bp.delayed) {
      const alertMap = {
        PREP: {
          reason: DELAY_REASONS.RESTAURANT_PREPARATION_DELAY,
          predictedDelayMinutes: 12,
          recommendedAction: RECOMMENDED_ACTIONS.NOTIFY_RESTAURANT,
          evidence: ['Restaurant preparation elapsed longer than expected prep SLA'],
        },
        DISPATCH: {
          reason: DELAY_REASONS.DISPATCH_DELAY,
          predictedDelayMinutes: 8,
          recommendedAction: RECOMMENDED_ACTIONS.ALERT_OPERATIONS,
          evidence: ['Order has waited in READY state without an assigned rider'],
        },
        TRAFFIC: {
          reason: DELAY_REASONS.TRAFFIC_DELAY,
          predictedDelayMinutes: 6,
          recommendedAction: RECOMMENDED_ACTIONS.ALERT_CUSTOMER,
          evidence: ['Current ETA exceeds the promised delivery time by 6 minute(s)'],
        },
      };
      const alert = alertMap[bp.delayed];
      if (alert) {
        await DelayAlert.updateOne(
          { orderId },
          {
            $set: {
              orderId,
              delayDetected: true,
              predictedDelayMinutes: alert.predictedDelayMinutes,
              reason: alert.reason,
              evidence: alert.evidence,
              recommendedAction: alert.recommendedAction,
              evaluatedAt: new Date(nowMs),
            },
          },
          { upsert: true },
        );
      }
    }
  }

  // eslint-disable-next-line no-console
  console.log(
    JSON.stringify(
      {
        seeded: true,
        adminEmail,
        adminCreated,
        restaurantsTotal: restaurants.length,
        restaurantsCreated,
        ridersTotal: riders.length,
        ridersCreated,
        customersTotal: customers.length,
        customersCreated,
        ordersCreated,
        eventsCreated,
      },
      null,
      2,
    ),
  );

  await closeAllRedis();
  await disconnectDatabase();
}

seed().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(err.message || err);
  process.exit(1);
});
