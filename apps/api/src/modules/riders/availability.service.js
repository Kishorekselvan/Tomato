import { RIDER_STATUS } from '#shared/constants/index.js';
import { env } from '../../config/env.js';
import { getLastSeen, isOnline, searchNearbyRiders } from '../../infrastructure/redis/geo.js';
import { riderRepository } from './rider.repository.js';

const MAX_GEO_CANDIDATES = 2000;

/**
 * Evaluates which riders are eligible to receive a dispatch offer for an order.
 * Uses progressive GEOSEARCH expansion so that if the nearest batch is full or offline,
 * further eligible riders within `radiusKm` are still discovered without loading the
 * entire fleet upfront.
 */
export const availabilityService = {
  async findEligibleNear(
    pickupLocation,
    {
      excludeRiderIds = [],
      radiusKm = env.DISPATCH_RADIUS_KM,
      limit = env.DISPATCH_CANDIDATE_LIMIT,
      minEligible = 5,
    } = {},
  ) {
    const excludeSet = new Set(excludeRiderIds.map(String));
    const eligible = [];
    const evaluated = [];
    const seenIds = new Set();

    let count = Math.max(25, limit);
    let prevTotal = 0;

    while (count <= MAX_GEO_CANDIDATES) {
      const geoHits = await searchNearbyRiders(pickupLocation, radiusKm, count);
      const newHits = geoHits.slice(prevTotal).filter((h) => !seenIds.has(h.riderId));
      for (const h of newHits) seenIds.add(h.riderId);

      if (newHits.length > 0) {
        const riderIds = newHits.map((g) => g.riderId);
        const [riders, lastSeenMap] = await Promise.all([
          riderRepository.findByIds(riderIds),
          getLastSeen(riderIds),
        ]);
        const riderMap = new Map(riders.map((r) => [String(r._id), r]));
        const now = Date.now();

        for (const hit of newHits) {
          const rider = riderMap.get(hit.riderId);
          const lastSeen = lastSeenMap.get(hit.riderId) ?? null;
          const online = isOnline(lastSeen, now);

          if (!rider) {
            evaluated.push({
              riderId: hit.riderId,
              distanceKm: hit.distanceKm,
              online,
              eligible: false,
              reason: 'RIDER_NOT_FOUND',
            });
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
      }

      // Stop if we found enough eligible candidates or if Redis exhausted all riders in radiusKm.
      if (eligible.length >= minEligible || geoHits.length < count) {
        break;
      }

      prevTotal = geoHits.length;
      count = Math.min(MAX_GEO_CANDIDATES, count * 3);
      if (prevTotal >= MAX_GEO_CANDIDATES) break;
    }

    return { eligible, evaluated };
  },
};
