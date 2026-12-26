import bcrypt from 'bcrypt';
import mongoose from 'mongoose';
import { v4 as uuid } from 'uuid';
import { REDIS_KEYS, ROLES } from '#shared/constants/index.js';
import { randomPointNear } from '../../shared/geo.js';
import { signAccessToken } from '../../middleware/auth.js';
import { getRedis } from '../../infrastructure/redis/client.js';
import { User } from '../users/user.model.js';
import { Customer } from '../customers/customer.model.js';
import { Restaurant } from '../restaurants/restaurant.model.js';
import { Rider } from '../riders/rider.model.js';

export const evalService = {
  async createActors({ riders = 0, restaurants = 0, customers = 0, near, rider_capacity = 2 }) {
    const batchTag = uuid().slice(0, 8);
    // Low bcrypt cost only for synthetic eval actors so 200+ actors spin up in <100ms
    const passwordHash = await bcrypt.hash(`eval-${batchTag}`, 4);

    const userDocs = [];
    const riderDocs = [];
    const restaurantDocs = [];
    const customerDocs = [];

    const outRiders = [];
    const outRestaurants = [];
    const outCustomers = [];
    const riderGeoPoints = [];

    for (let i = 0; i < riders; i += 1) {
      const id = new mongoose.Types.ObjectId();
      const loc = randomPointNear(near, 1.8);
      userDocs.push({
        _id: id,
        email: `eval-rider-${batchTag}-${i}@tomato.test`,
        passwordHash,
        role: ROLES.RIDER,
        name: `Eval Rider ${i + 1}`,
      });
      riderDocs.push({
        _id: id,
        name: `Eval Rider ${i + 1}`,
        capacity: rider_capacity,
        lastKnownLocation: { ...loc, at: new Date() },
      });
      riderGeoPoints.push({ id: String(id), ...loc });
      outRiders.push({
        id: String(id),
        token: signAccessToken({ id, role: ROLES.RIDER }),
        capacity: rider_capacity,
      });
    }

    for (let i = 0; i < restaurants; i += 1) {
      const id = new mongoose.Types.ObjectId();
      const loc = randomPointNear(near, 1.2);
      userDocs.push({
        _id: id,
        email: `eval-rest-${batchTag}-${i}@tomato.test`,
        passwordHash,
        role: ROLES.RESTAURANT,
        name: `Eval Restaurant ${i + 1}`,
      });
      restaurantDocs.push({
        _id: id,
        name: `Eval Restaurant ${i + 1}`,
        location: loc,
        avgPrepMinutes: 10,
        isOpen: true,
        acceptsOpenItems: true,
        menu: [{ name: 'Eval Combo', price: 250, available: true }],
      });
      outRestaurants.push({
        id: String(id),
        token: signAccessToken({ id, role: ROLES.RESTAURANT }),
      });
    }

    for (let i = 0; i < customers; i += 1) {
      const id = new mongoose.Types.ObjectId();
      const loc = randomPointNear(near, 2.0);
      userDocs.push({
        _id: id,
        email: `eval-cust-${batchTag}-${i}@tomato.test`,
        passwordHash,
        role: ROLES.CUSTOMER,
        name: `Eval Customer ${i + 1}`,
      });
      customerDocs.push({
        _id: id,
        name: `Eval Customer ${i + 1}`,
        address: loc,
      });
      outCustomers.push({
        id: String(id),
        token: signAccessToken({ id, role: ROLES.CUSTOMER }),
      });
    }

    await Promise.all([
      userDocs.length ? User.insertMany(userDocs, { ordered: false }) : null,
      riderDocs.length ? Rider.insertMany(riderDocs, { ordered: false }) : null,
      restaurantDocs.length ? Restaurant.insertMany(restaurantDocs, { ordered: false }) : null,
      customerDocs.length ? Customer.insertMany(customerDocs, { ordered: false }) : null,
    ]);

    if (riderGeoPoints.length) {
      const redis = getRedis();
      const now = Date.now();
      const pipe = redis.pipeline();
      for (const p of riderGeoPoints) {
        pipe.geoadd(REDIS_KEYS.RIDER_GEO, p.lng, p.lat, p.id);
        pipe.zadd(REDIS_KEYS.RIDER_PRESENCE, now, p.id);
        pipe.hset(REDIS_KEYS.riderLocation(p.id), {
          lat: p.lat,
          lng: p.lng,
          heading: 0,
          speed: 20,
          ts: now,
          receivedAt: now,
        });
        pipe.expire(REDIS_KEYS.riderLocation(p.id), 24 * 3600);
      }
      await pipe.exec();
    }

    return {
      riders: outRiders,
      restaurants: outRestaurants,
      customers: outCustomers,
    };
  },
};
