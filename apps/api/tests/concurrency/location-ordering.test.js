import { getRiderLocation, getRiderOrders, reconcileSingleRiderOrders } from '../../src/infrastructure/redis/geo.js';
import { riderRepository } from '../../src/modules/riders/rider.repository.js';
import { Rider } from '../../src/modules/riders/rider.model.js';
import { api, setupTestEnv, resetTestState, teardownTestEnv } from '../setup.js';

beforeAll(setupTestEnv);
beforeEach(resetTestState);
afterAll(teardownTestEnv);

describe('CONCURRENCY: ATOMIC LOCATION ORDERING & SNAPSHOT CONSISTENCY', () => {
  test('concurrent out-of-order GPS pings converge to newest timestamp; older ping is rejected; equal timestamp is deterministic', async () => {
    const evalRes = await api()
      .post('/api/eval/actors')
      .send({ riders: 1, restaurants: 0, customers: 0, near: { lat: 13.0827, lng: 80.2707 } })
      .expect(201);
    const rider = evalRes.body.riders[0];

    const now = Date.now();
    // 1. Concurrent out-of-order pings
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

    // 2. New location followed by old location -> rejected 400 OUT_OF_ORDER_PING
    const oldRes = await api()
      .post(`/api/riders/${rider.id}/location`)
      .set('Authorization', `Bearer ${rider.token}`)
      .send({ lat: 13.07, lng: 80.26, timestamp: new Date(now + 2_000).toISOString() })
      .expect(400);
    expect(oldRes.body.error.code).toBe('OUT_OF_ORDER_PING');

    // 3. Equal timestamp with different coords -> deterministic first-write wins (no overwrite)
    const eqRes = await api()
      .post(`/api/riders/${rider.id}/location`)
      .set('Authorization', `Bearer ${rider.token}`)
      .send({ lat: 13.05, lng: 80.25, timestamp: new Date(now + 4_000).toISOString() })
      .expect(200);
    expect(eqRes.body.duplicate).toBe(true);
    const afterEq = await getRiderLocation(rider.id);
    expect(afterEq.lat).toBeCloseTo(13.0999, 4);

    // 4. Delayed MongoDB snapshot write cannot overwrite newer lastKnownLocation.ts
    await riderRepository.updateLastKnownLocation(rider.id, { lat: 13.0999, lng: 80.2999, at: new Date(), ts: now + 4_000 });
    await riderRepository.updateLastKnownLocation(rider.id, { lat: 13.07, lng: 80.26, at: new Date(), ts: now + 1_000 });
    const riderDoc = await Rider.findById(rider.id).lean();
    expect(riderDoc.lastKnownLocation.ts).toBe(now + 4_000);
    expect(riderDoc.lastKnownLocation.lat).toBeCloseTo(13.0999, 4);

    // 5. Same-size swapped Redis rider-order membership is repaired
    await reconcileSingleRiderOrders(rider.id, ['wrong_order_id']);
    expect(await getRiderOrders(rider.id)).toEqual(['wrong_order_id']);
    const repaired = await reconcileSingleRiderOrders(rider.id, ['actual_order_id']);
    expect(repaired).toBe(true);
    expect(await getRiderOrders(rider.id)).toEqual(['actual_order_id']);
  });
});
