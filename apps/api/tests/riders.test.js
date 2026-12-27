import { REDIS_KEYS } from '#shared/constants/index.js';
import { getRedis } from '../src/infrastructure/redis/client.js';
import { availabilityService } from '../src/modules/riders/availability.service.js';
import { Rider } from '../src/modules/riders/rider.model.js';
import { api, setupTestEnv, resetTestState, teardownTestEnv } from './setup.js';

beforeAll(setupTestEnv);
beforeEach(resetTestState);
afterAll(teardownTestEnv);

describe('RIDERS LOCATION & AVAILABILITY', () => {
  test('ingests valid location pings, rejects invalid coordinates and stale pings', async () => {
    const evalRes = await api()
      .post('/api/eval/actors')
      .send({ riders: 1, restaurants: 0, customers: 0, near: { lat: 13.0827, lng: 80.2707 }, rider_capacity: 2 })
      .expect(201);
    const rider = evalRes.body.riders[0];

    await api()
      .post(`/api/riders/${rider.id}/location`)
      .set('Authorization', `Bearer ${rider.token}`)
      .send({ lat: 13.083, lng: 80.271, heading: 90, speed: 24, timestamp: new Date().toISOString() })
      .expect(200);

    // Invalid coordinates
    await api()
      .post(`/api/riders/${rider.id}/location`)
      .set('Authorization', `Bearer ${rider.token}`)
      .send({ lat: 199, lng: 80.271 })
      .expect(400);

    // Stale ping (> 30s old)
    const stale = await api()
      .post(`/api/riders/${rider.id}/location`)
      .set('Authorization', `Bearer ${rider.token}`)
      .send({ lat: 13.083, lng: 80.271, timestamp: new Date(Date.now() - 120_000).toISOString() })
      .expect(400);
    expect(stale.body.error.code).toBe('STALE_LOCATION');
  });

  test('detects offline riders and enforces capacity in availability service', async () => {
    const evalRes = await api()
      .post('/api/eval/actors')
      .send({ riders: 2, restaurants: 0, customers: 0, near: { lat: 13.0827, lng: 80.2707 }, rider_capacity: 1 })
      .expect(201);
    const [r1, r2] = evalRes.body.riders;

    // Make r1 offline by backdating its presence score > 60s
    await getRedis().zadd(REDIS_KEYS.RIDER_PRESENCE, Date.now() - 120_000, r1.id);
    // Make r2 full capacity
    await Rider.updateOne({ _id: r2.id }, { $set: { activeOrders: 1 } });

    const { eligible, evaluated } = await availabilityService.findEligibleNear({ lat: 13.0827, lng: 80.2707 });
    expect(eligible).toHaveLength(0);
    const reasons = Object.fromEntries(evaluated.map((e) => [e.riderId, e.reason]));
    expect(reasons[r1.id]).toBe('RIDER_OFFLINE');
    expect(reasons[r2.id]).toBe('NO_CAPACITY');
  });

  test('progressive candidate search finds rider #201 when first 200 nearest riders are unavailable', async () => {
    const evalRes = await api()
      .post('/api/eval/actors')
      .send({ riders: 205, restaurants: 0, customers: 0, near: { lat: 13.0827, lng: 80.2707 }, rider_capacity: 1 })
      .expect(201);

    const riders = evalRes.body.riders;
    // Mark the 204 nearest riders full capacity, leaving 1 rider eligible
    const fullIds = riders.slice(0, 204).map((r) => r.id);
    const freeId = riders[204].id;
    await Rider.updateMany({ _id: { $in: fullIds } }, { $set: { activeOrders: 1 } });

    const { eligible } = await availabilityService.findEligibleNear({ lat: 13.0827, lng: 80.2707 }, { minEligible: 1 });
    expect(eligible.length).toBeGreaterThanOrEqual(1);
    expect(eligible.some((e) => e.riderId === freeId)).toBe(true);
  });
});
