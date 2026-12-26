import 'dotenv/config';
import bcrypt from 'bcrypt';
import mongoose from 'mongoose';
import { REDIS_KEYS, ROLES } from '#shared/constants/index.js';
import { env } from '../apps/api/src/config/env.js';
import { connectDatabase, disconnectDatabase, syncIndexes } from '../apps/api/src/config/database.js';
import { closeAllRedis, getRedis } from '../apps/api/src/infrastructure/redis/client.js';
import { signAccessToken } from '../apps/api/src/middleware/auth.js';
import { randomPointNear } from '../apps/api/src/shared/geo.js';
import { User } from '../apps/api/src/modules/users/user.model.js';
import { Customer } from '../apps/api/src/modules/customers/customer.model.js';
import { Restaurant } from '../apps/api/src/modules/restaurants/restaurant.model.js';
import { Rider } from '../apps/api/src/modules/riders/rider.model.js';

const CENTER = { lat: 13.0827, lng: 80.2707 };

async function seed() {
  await connectDatabase();
  await syncIndexes();
  const redis = getRedis();
  await redis.ping();

  const passwordHash = await bcrypt.hash('TomatoLive123!', env.BCRYPT_ROUNDS);

  // Idempotent Admin user
  let admin = await User.findOne({ email: 'admin@tomato.live' }).lean();
  if (!admin) {
    admin = await User.create({
      email: 'admin@tomato.live',
      passwordHash,
      role: ROLES.ADMIN,
      name: 'Tomato Ops Admin',
    });
  }

  // Sample Restaurants
  const restaurantDefs = [
    { name: 'Spice Garden Kitchen', avgPrepMinutes: 12, menu: [{ name: 'Chicken Biryani', price: 280 }, { name: 'Paneer Tikka', price: 220 }] },
    { name: 'Madras Dosa Express', avgPrepMinutes: 8, menu: [{ name: 'Ghee Roast Dosa', price: 140 }, { name: 'Filter Coffee', price: 60 }] },
    { name: 'Wok & Roll Bistro', avgPrepMinutes: 15, menu: [{ name: 'Hakka Noodles', price: 210 }, { name: 'Chilli Paneer', price: 240 }] },
  ];

  const restIds = [];
  for (let i = 0; i < restaurantDefs.length; i += 1) {
    const email = `restaurant${i + 1}@tomato.live`;
    let u = await User.findOne({ email }).lean();
    if (!u) {
      const id = new mongoose.Types.ObjectId();
      u = await User.create({ _id: id, email, passwordHash, role: ROLES.RESTAURANT, name: restaurantDefs[i].name });
      await Restaurant.create({
        _id: id,
        name: restaurantDefs[i].name,
        location: randomPointNear(CENTER, 1.5),
        avgPrepMinutes: restaurantDefs[i].avgPrepMinutes,
        isOpen: true,
        acceptsOpenItems: true,
        menu: restaurantDefs[i].menu,
      });
    }
    restIds.push(String(u._id));
  }

  // Sample Riders
  const now = Date.now();
  for (let i = 0; i < 10; i += 1) {
    const email = `rider${i + 1}@tomato.live`;
    let u = await User.findOne({ email }).lean();
    if (!u) {
      const id = new mongoose.Types.ObjectId();
      const loc = randomPointNear(CENTER, 2.0);
      u = await User.create({ _id: id, email, passwordHash, role: ROLES.RIDER, name: `Rider ${i + 1}` });
      await Rider.create({ _id: id, name: `Rider ${i + 1}`, capacity: 2, lastKnownLocation: { ...loc, at: new Date() } });
      await redis.geoadd(REDIS_KEYS.RIDER_GEO, loc.lng, loc.lat, String(id));
      await redis.zadd(REDIS_KEYS.RIDER_PRESENCE, now, String(id));
    }
  }

  // Sample Customer
  let cust = await User.findOne({ email: 'customer1@tomato.live' }).lean();
  if (!cust) {
    const id = new mongoose.Types.ObjectId();
    cust = await User.create({ _id: id, email: 'customer1@tomato.live', passwordHash, role: ROLES.CUSTOMER, name: 'Demo Customer' });
    await Customer.create({ _id: id, name: 'Demo Customer', address: randomPointNear(CENTER, 2.0) });
  }

  const adminToken = signAccessToken({ id: admin._id, role: ROLES.ADMIN });
  // eslint-disable-next-line no-console
  console.log(JSON.stringify({ seeded: true, adminEmail: 'admin@tomato.live', adminToken, restaurants: restIds }, null, 2));

  await closeAllRedis();
  await disconnectDatabase();
}

seed().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(err);
  process.exit(1);
});
