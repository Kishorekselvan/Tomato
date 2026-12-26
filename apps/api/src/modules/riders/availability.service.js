import { RIDER_STATUS } from '#shared/constants/index.js';
import { env } from '../../config/env.js';
import { getLastSeen, isOnline, searchNearbyRiders } from '../../infrastructure/redis/geo.js';
import { riderRepository } from './rider.repository.js';

/**
 * Evaluates which riders are eligible to receive a dispatch offer for an order.
 * Checks:
 *  - Within configured dispatch radius (Redis GEOSEARCH)
 *  - Online (last ping within RIDER_OFFLINE_AFTER_SEC)
 *  - Rider status is ACTIVE (not blocked)
 *  - Available capacity: activeOrders + reservedSlots < capacity
 *  - Not already tried for this order in the current dispatch cycle
 */
export const availabilityService = {
  async findEligibleNear(pickupLocation, { excludeRiderIds = [], radiusKm = env.DISPATCH_RADIUS_KM, limit = env.DISPATCH_CANDIDATE_LIMIT } = {}) {
    // Search a wider pool in Redis GEO so that full/offline nearby riders do not crowd out eligible riders within radiusKm.
    const geoSearchCount = Math.max(limit * 4, 200);
    const geoHits = await searchNearbyRiders(pickupLocation, radiusKm, geoSearchCount);
    if (!geoHits.length) return { eligible: [], evaluated: [] };

    const excludeSet = new Set(excludeRiderIds.map(String));
    const riderIds = geoHits.map((g) => g.riderId);

    const [riders, lastSeenMap] = await Promise.all([
      riderRepository.findByIds(riderIds),
      getLastSeen(riderIds),
    ]);
    const riderMap = new Map(riders.map((r) => [String(r._id), r]));
    const now = Date.now();

    const eligible = [];
    const evaluated = [];

    for (const hit of geoHits) {
      const rider = riderMap.get(hit.riderId);
      const lastSeen = lastSeenMap.get(hit.riderId) ?? null;
      const online = isOnline(lastSeen, now);

      if (!rider) {
        evaluated.push({ riderId: hit.riderId, distanceKm: hit.distanceKm, online, eligible: false, reason: 'RIDER_NOT_FOUND' });
        continue;
      }

      const availableCapacity = Math.max(0, rider.capacity - rider.activeOrders - rider.reservedSlots);
      let reason = 'ELIGIBLE';
      let ok = true;

      if (excludeSet.has(hit.riderId)) {
        ok = false;
        reason = 'ALREADY_TRIED';
      } else if (rider.status !== RIDER_STATUS.ACTIVE) {
        ok = false;
        reason = 'RIDER_BLOCKED';
      } else if (!online) {
        ok = false;
        reason = 'RIDER_OFFLINE';
      } else if (availableCapacity <= 0) {
        ok = false;
        reason = 'NO_CAPACITY';
      }

      const entry = {
        riderId: hit.riderId,
        distanceKm: +hit.distanceKm.toFixed(3),
        availableCapacity,
        capacity: rider.capacity,
        activeOrders: rider.activeOrders,
        reservedSlots: rider.reservedSlots,
        reliability: rider.reliability ?? 1,
        online,
        eligible: ok,
        reason,
        lat: hit.lat,
        lng: hit.lng,
      };
      evaluated.push(entry);
      if (ok) eligible.push(entry);
    }

    return { eligible, evaluated };
  },
};
