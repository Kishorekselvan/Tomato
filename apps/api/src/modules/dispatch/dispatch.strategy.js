import { env } from '../../config/env.js';

/**
 * Ranks eligible riders and produces an explainable dispatch decision record.
 * Mandatory `nearest` strategy sorts strictly by Haversine/GEO distance ascending.
 * Optional `enhanced` strategy blends distance, workload, reliability, and ETA to pickup.
 */
export function rankCandidates(eligible, strategy = env.DISPATCH_STRATEGY) {
  const withMetrics = eligible.map((c) => {
    const routeKm = c.distanceKm * env.ROUTE_DETOUR_FACTOR;
    const speedKmph = Math.max(5, env.AVG_URBAN_SPEED_KMPH / env.TRAFFIC_MULTIPLIER);
    const etaToPickupMinutes = +((routeKm / speedKmph) * 60).toFixed(2);
    const workloadRatio = (c.activeOrders + c.reservedSlots) / Math.max(1, c.capacity);

    const score =
      strategy === 'enhanced'
        ? +(c.distanceKm * 1.0 + workloadRatio * 1.5 + (1 - c.reliability) * 2.0).toFixed(4)
        : c.distanceKm;

    return {
      ...c,
      etaToPickupMinutes,
      score,
    };
  });

  withMetrics.sort((a, b) => a.score - b.score || a.distanceKm - b.distanceKm);
  return withMetrics;
}

export function buildExplanation(chosen, ranked, evaluated, strategy) {
  const rank = ranked.findIndex((r) => r.riderId === chosen.riderId) + 1;
  return {
    strategy,
    rank,
    distanceKm: chosen.distanceKm,
    availableCapacity: chosen.availableCapacity,
    etaToPickupMinutes: chosen.etaToPickupMinutes,
    summary:
      strategy === 'nearest'
        ? `Selected nearest eligible rider ${chosen.riderId} at ${chosen.distanceKm} km (free capacity: ${chosen.availableCapacity}, ETA to pickup: ${chosen.etaToPickupMinutes} min).`
        : `Selected top-scored rider ${chosen.riderId} (score ${chosen.score}, distance ${chosen.distanceKm} km, free capacity: ${chosen.availableCapacity}).`,
    candidates: evaluated.slice(0, 10).map((e) => ({
      riderId: e.riderId,
      distanceKm: e.distanceKm,
      availableCapacity: e.availableCapacity,
      online: e.online,
      eligible: e.eligible,
      reason: e.reason,
      score: ranked.find((r) => r.riderId === e.riderId)?.score ?? null,
      etaToPickupMinutes: ranked.find((r) => r.riderId === e.riderId)?.etaToPickupMinutes ?? null,
    })),
  };
}
