import { REDIS_KEYS } from '#shared/constants/index.js';
import { env } from '../../config/env.js';
import { getRedis } from './client.js';

/**
 * Redis-backed rider location index & presence.
 *
 *  - GEO set  (tomato:riders:geo)        latest rider coordinates, queried with GEOSEARCH
 *  - ZSET     (tomato:riders:presence)   member = riderId, score = server receipt time (ms)
 *  - HASH     (tomato:rider:<id>:loc)    latest ping payload (lat,lng,heading,speed,ts,receivedAt)
 *  - LIST     (tomato:rider:<id>:trail)  last N pings used by Tomato Sense movement analysis
 *
 * Redis is NOT used for assignment correctness; MongoDB transactions guard that.
 */

const TRAIL_LENGTH = 60;

/**
 * Atomic Lua script for rider location ingestion.
 * KEYS[1] = GEO set (tomato:riders:geo)
 * KEYS[2] = Presence ZSET (tomato:riders:presence)
 * KEYS[3] = Rider location hash (tomato:rider:<id>:loc)
 * KEYS[4] = Rider trail list (tomato:rider:<id>:trail)
 *
 * ARGV[1] = riderId
 * ARGV[2] = lng (longitude first for Redis GEOADD!)
 * ARGV[3] = lat
 * ARGV[4] = heading ('' if absent)
 * ARGV[5] = speed ('' if absent)
 * ARGV[6] = incoming gpsTs (epoch ms)
 * ARGV[7] = serverReceiptMs (epoch ms)
 * ARGV[8] = trailJson
 * ARGV[9] = trailMaxIdx (TRAIL_LENGTH - 1)
 */
const UPSERT_LOCATION_LUA = `
local prevTsStr = redis.call('HGET', KEYS[3], 'ts')
local incomingTs = tonumber(ARGV[6])
if prevTsStr then
  local prevTs = tonumber(prevTsStr)
  if prevTs then
    if incomingTs < prevTs then
      return {0, prevTsStr}
    end
    if incomingTs == prevTs then
      -- Deterministic equal-timestamp handling: refresh presence, do not overwrite coordinates.
      redis.call('ZADD', KEYS[2], ARGV[7], ARGV[1])
      redis.call('HSET', KEYS[3], 'receivedAt', ARGV[7])
      return {2, prevTsStr}
    end
  end
end

redis.call('GEOADD', KEYS[1], ARGV[2], ARGV[3], ARGV[1])
redis.call('ZADD', KEYS[2], ARGV[7], ARGV[1])
redis.call('HSET', KEYS[3],
  'lat', ARGV[3],
  'lng', ARGV[2],
  'heading', ARGV[4],
  'speed', ARGV[5],
  'ts', ARGV[6],
  'receivedAt', ARGV[7]
)
redis.call('EXPIRE', KEYS[3], 86400)
redis.call('LPUSH', KEYS[4], ARGV[8])
redis.call('LTRIM', KEYS[4], 0, tonumber(ARGV[9]))
redis.call('EXPIRE', KEYS[4], 86400)
return {1, ARGV[6]}
`;

export async function upsertRiderLocation(riderId, ping, redis = getRedis()) {
  const id = String(riderId);
  const ts = Number(ping.ts);
  const serverReceiptMs = Date.now();
  const trailJson = JSON.stringify({
    lat: ping.lat,
    lng: ping.lng,
    ts,
    speed: ping.speed ?? null,
  });

  const [accepted, recordedTs] = await redis.eval(
    UPSERT_LOCATION_LUA,
    4,
    REDIS_KEYS.RIDER_GEO,
    REDIS_KEYS.RIDER_PRESENCE,
    REDIS_KEYS.riderLocation(id),
    REDIS_KEYS.riderTrail(id),
    id,
    String(ping.lng),
    String(ping.lat),
    ping.heading !== undefined && ping.heading !== null ? String(ping.heading) : '',
    ping.speed !== undefined && ping.speed !== null ? String(ping.speed) : '',
    String(ts),
    String(serverReceiptMs),
    trailJson,
    String(TRAIL_LENGTH - 1),
  );

  const code = Number(accepted);
  return {
    accepted: code === 1 || code === 2,
    changed: code === 1,
    duplicate: code === 2,
    ts: Number(recordedTs),
    receivedAt: serverReceiptMs,
  };
}

function parseLocation(h) {
  if (!h || h.lat === undefined) return null;
  return {
    lat: Number(h.lat),
    lng: Number(h.lng),
    heading: h.heading === '' ? null : Number(h.heading),
    speed: h.speed === '' ? null : Number(h.speed),
    ts: Number(h.ts),
    receivedAt: Number(h.receivedAt),
  };
}

export async function getRiderLocation(riderId, redis = getRedis()) {
  return parseLocation(await redis.hgetall(REDIS_KEYS.riderLocation(String(riderId))));
}

export async function getRiderLocations(riderIds, redis = getRedis()) {
  if (!riderIds.length) return new Map();
  const pipe = redis.pipeline();
  riderIds.forEach((id) => pipe.hgetall(REDIS_KEYS.riderLocation(String(id))));
  const res = await pipe.exec();
  const out = new Map();
  riderIds.forEach((id, i) => {
    const loc = parseLocation(res[i][1]);
    if (loc) out.set(String(id), loc);
  });
  return out;
}

export async function getRiderTrail(riderId, redis = getRedis()) {
  const raw = await redis.lrange(REDIS_KEYS.riderTrail(String(riderId)), 0, -1);
  return raw.map((r) => JSON.parse(r));
}

/** Returns last-seen epoch ms for each rider (null when never seen). */
export async function getLastSeen(riderIds, redis = getRedis()) {
  if (!riderIds.length) return new Map();
  const scores = await redis.zmscore(REDIS_KEYS.RIDER_PRESENCE, ...riderIds.map(String));
  const out = new Map();
  riderIds.forEach((id, i) => out.set(String(id), scores[i] === null ? null : Number(scores[i])));
  return out;
}

export function isOnline(lastSeenMs, now = Date.now()) {
  return lastSeenMs !== null && lastSeenMs !== undefined && now - lastSeenMs <= env.RIDER_OFFLINE_AFTER_SEC * 1000;
}

/**
 * Nearest riders around a point, ascending by distance.
 * Uses GEOSEARCH ... FROMLONLAT ... BYRADIUS ... ASC COUNT n WITHDIST WITHCOORD.
 */
export async function searchNearbyRiders({ lat, lng }, radiusKm, count, redis = getRedis()) {
  const res = await redis.call(
    'GEOSEARCH',
    REDIS_KEYS.RIDER_GEO,
    'FROMLONLAT',
    String(lng),
    String(lat),
    'BYRADIUS',
    String(radiusKm),
    'km',
    'ASC',
    'COUNT',
    String(count),
    'WITHDIST',
    'WITHCOORD',
  );
  return res.map(([member, dist, [lngS, latS]]) => ({
    riderId: member,
    distanceKm: Number(dist),
    lat: Number(latS),
    lng: Number(lngS),
  }));
}

export async function listOnlineRiderIds(now = Date.now(), redis = getRedis()) {
  return redis.zrangebyscore(REDIS_KEYS.RIDER_PRESENCE, now - env.RIDER_OFFLINE_AFTER_SEC * 1000, '+inf');
}

/** Removes riders that have been offline for longer than `olderThanSec` from the GEO index. */
export async function pruneStaleRiders(olderThanSec, redis = getRedis()) {
  const cutoff = Date.now() - olderThanSec * 1000;
  const stale = await redis.zrangebyscore(REDIS_KEYS.RIDER_PRESENCE, '-inf', cutoff);
  if (!stale.length) return 0;
  const multi = redis.multi();
  multi.zrem(REDIS_KEYS.RIDER_GEO, ...stale);
  multi.zrem(REDIS_KEYS.RIDER_PRESENCE, ...stale);
  await multi.exec();
  return stale.length;
}

export async function addRiderOrder(riderId, orderId, redis = getRedis()) {
  const key = REDIS_KEYS.riderOrders(String(riderId));
  await redis.multi().sadd(key, String(orderId)).expire(key, 24 * 3600).exec();
}

export async function removeRiderOrder(riderId, orderId, redis = getRedis()) {
  await redis.srem(REDIS_KEYS.riderOrders(String(riderId)), String(orderId));
}

export async function getRiderOrders(riderId, redis = getRedis()) {
  return redis.smembers(REDIS_KEYS.riderOrders(String(riderId)));
}

export async function reconcileSingleRiderOrders(riderId, expectedOrderIds, redis = getRedis()) {
  const key = REDIS_KEYS.riderOrders(String(riderId));
  const current = await redis.smembers(key);
  const currentSet = new Set(current);
  const expectedSet = new Set(expectedOrderIds.map(String));
  const matches = currentSet.size === expectedSet.size && [...expectedSet].every((id) => currentSet.has(id));
  if (matches) return false;
  const pipe = redis.pipeline();
  pipe.del(key);
  if (expectedSet.size > 0) {
    pipe.sadd(key, ...expectedSet);
    pipe.expire(key, 24 * 3600);
  }
  await pipe.exec();
  return true;
}

async function scanKeys(pattern, redis) {
  const keys = [];
  let cursor = '0';
  do {
    const [nextCursor, batch] = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', 200);
    cursor = nextCursor;
    if (batch.length) keys.push(...batch);
  } while (cursor !== '0');
  return keys;
}

/**
 * Rebuilds and repairs Redis rider-order associations from authoritative MongoDB state
 * using non-blocking SCAN (never KEYS). Repairs missing, stale, and partial sets.
 */
export async function reconcileRiderOrderIndex(activeOrdersByRider, redis = getRedis()) {
  const existingKeys = await scanKeys('tomato:rider:*:orders', redis);
  const activeRiderSet = new Set(activeOrdersByRider.keys());
  const pipe = redis.pipeline();
  let repaired = 0;

  for (const key of existingKeys) {
    const m = key.match(/^tomato:rider:([^:]+):orders$/);
    if (m && !activeRiderSet.has(m[1])) {
      pipe.del(key);
      repaired += 1;
    }
  }

  for (const [riderId, orderIds] of activeOrdersByRider.entries()) {
    const key = REDIS_KEYS.riderOrders(riderId);
    const current = await redis.smembers(key);
    const currentSet = new Set(current);
    const expectedSet = new Set(orderIds);
    const matches = currentSet.size === expectedSet.size && [...expectedSet].every((id) => currentSet.has(id));
    if (!matches) {
      pipe.del(key);
      if (orderIds.length) {
        pipe.sadd(key, ...orderIds);
        pipe.expire(key, 24 * 3600);
      }
      repaired += 1;
    }
  }
  if (repaired > 0) await pipe.exec();
  return repaired;
}
