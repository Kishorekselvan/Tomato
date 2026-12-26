import { REDIS_KEYS } from '#shared/constants/index.js';
import { env } from '../../config/env.js';
import { getRedis } from './client.js';

/**
 * Redis-backed rider location index & presence.
 *
 *  - GEO set  (tomato:riders:geo)        latest rider coordinates, queried with GEOSEARCH
 *  - ZSET     (tomato:riders:presence)   member = riderId, score = last accepted ping (ms)
 *  - HASH     (tomato:rider:<id>:loc)    latest ping payload (lat,lng,heading,speed,ts)
 *  - LIST     (tomato:rider:<id>:trail)  last N pings used by Tomato Sense movement analysis
 *
 * Redis is NOT used for assignment correctness; MongoDB transactions guard that.
 */

const TRAIL_LENGTH = 60;

export async function upsertRiderLocation(riderId, ping, redis = getRedis()) {
  const id = String(riderId);
  const ts = ping.ts;
  const multi = redis.multi();
  multi.geoadd(REDIS_KEYS.RIDER_GEO, ping.lng, ping.lat, id);
  multi.zadd(REDIS_KEYS.RIDER_PRESENCE, Date.now(), id);
  multi.hset(REDIS_KEYS.riderLocation(id), {
    lat: ping.lat,
    lng: ping.lng,
    heading: ping.heading ?? '',
    speed: ping.speed ?? '',
    ts,
    receivedAt: Date.now(),
  });
  multi.expire(REDIS_KEYS.riderLocation(id), 24 * 3600);
  multi.lpush(REDIS_KEYS.riderTrail(id), JSON.stringify({ lat: ping.lat, lng: ping.lng, ts, speed: ping.speed ?? null }));
  multi.ltrim(REDIS_KEYS.riderTrail(id), 0, TRAIL_LENGTH - 1);
  multi.expire(REDIS_KEYS.riderTrail(id), 24 * 3600);
  await multi.exec();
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
  await redis.sadd(REDIS_KEYS.riderOrders(String(riderId)), String(orderId));
}

export async function removeRiderOrder(riderId, orderId, redis = getRedis()) {
  await redis.srem(REDIS_KEYS.riderOrders(String(riderId)), String(orderId));
}

export async function getRiderOrders(riderId, redis = getRedis()) {
  return redis.smembers(REDIS_KEYS.riderOrders(String(riderId)));
}
