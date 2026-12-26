import { getRiderLocation } from '../../src/infrastructure/redis/geo.js';
import { api, setupTestEnv, resetTestState, teardownTestEnv } from '../setup.js';

beforeAll(setupTestEnv);
beforeEach(resetTestState);
afterAll(teardownTestEnv);

describe('CONCURRENCY: ATOMIC LOCATION ORDERING (REDIS LUA)', () => {
  test('simultaneous out-of-order GPS pings always converge to the newest GPS timestamp', async () => {
    const evalRes = await api()
      .post('/api/eval/actors')
      .send({ riders: 1, restaurants: 0, customers: 0, near: { lat: 13.0827, lng: 80.2707 } })
      .expect(201);
    const rider = evalRes.body.riders[0];

    const now = Date.now();
    // Fire 5 concurrent pings with staggered timestamps (newest is now + 4000ms, lat=13.0999; all within 10s future tolerance)
    const pings = [
      { ts: now + 1_000, lat: 13.0811, lng: 80.2711 },
      { ts: now + 4_000, lat: 13.0999, lng: 80.2999 }, // newest
      { ts: now + 2_000, lat: 13.0855, lng: 80.2755 },
      { ts: now + 500, lat: 13.0801, lng: 80.2701 },
      { ts: now + 3_000, lat: 13.0877, lng: 80.2777 },
    ];

    const responses = await Promise.all(
      pings.map((p) =>
        api()
          .post(`/api/riders/${rider.id}/location`)
          .set('Authorization', `Bearer ${rider.token}`)
          .send({ lat: p.lat, lng: p.lng, speed: 25, timestamp: new Date(p.ts).toISOString() }),
      ),
    );

    expect(responses.some((r) => r.status === 200)).toBe(true);
    const stored = await getRiderLocation(rider.id);
    expect(stored.ts).toBe(now + 4_000);
    expect(stored.lat).toBeCloseTo(13.0999, 4);
    expect(stored.lng).toBeCloseTo(80.2999, 4);
  });
});
