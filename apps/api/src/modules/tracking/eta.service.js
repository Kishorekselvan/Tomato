import { ORDER_STATUS, REDIS_KEYS } from '#shared/constants/index.js';
import { SOCKET_EVENTS, ROOMS } from '#shared/events/index.js';
import { env } from '../../config/env.js';
import { haversineKm } from '../../shared/geo.js';
import { getRedis } from '../../infrastructure/redis/client.js';
import { getRiderLocation } from '../../infrastructure/redis/geo.js';
import { publishRealtime } from '../../infrastructure/realtime/publisher.js';
import { Order } from '../orders/order.model.js';

const PHASE_RANK = Object.freeze({
  PREPARING: 1,
  TO_RESTAURANT: 2,
  TO_CUSTOMER: 3,
});

/**
 * Routing-provider interface with Haversine + detour factor fallback.
 * External road-routing adapters (e.g. OSRM/Google Maps) can implement
 * `estimateRoute(from, to) -> { routeKm, straightKm, method }`.
 */
export const haversineRoutingProvider = {
  name: 'haversine-detour',
  async estimateRoute(from, to) {
    const straightKm = haversineKm(from, to);
    // Explicitly apply road-detour factor rather than treating straight-line as road distance.
    return {
      routeKm: +(straightKm * env.ROUTE_DETOUR_FACTOR).toFixed(3),
      straightKm: +straightKm.toFixed(3),
      method: 'haversine-detour',
    };
  },
};

export const etaService = {
  routingProvider: haversineRoutingProvider,

  /**
   * Computes raw & smoothed ETA in minutes given origin, destination, optional rider speed (km/h),
   * and optional previous ETA for exponential smoothing.
   */
  async computeEta({ from, to, speedKmph = null, handoffBufferMin = env.HANDOFF_BUFFER_MIN, prevEtaMin = null }) {
    const { routeKm, straightKm, method } = await this.routingProvider.estimateRoute(from, to);

    const baseSpeed =
      typeof speedKmph === 'number' && speedKmph > 3
        ? 0.6 * Math.min(speedKmph, 60) + 0.4 * env.AVG_URBAN_SPEED_KMPH
        : env.AVG_URBAN_SPEED_KMPH;

    const effectiveSpeed = Math.max(5, baseSpeed / env.TRAFFIC_MULTIPLIER);
    const travelMin = (routeKm / effectiveSpeed) * 60;
    const rawMinutes = Math.max(1, travelMin + handoffBufferMin);

    const smoothed =
      typeof prevEtaMin === 'number' && prevEtaMin > 0
        ? env.ETA_SMOOTHING_ALPHA * rawMinutes + (1 - env.ETA_SMOOTHING_ALPHA) * prevEtaMin
        : rawMinutes;

    return {
      minutes: Math.max(1, Math.round(smoothed)),
      rawMinutes: +rawMinutes.toFixed(2),
      distanceKm: routeKm,
      straightLineKm: straightKm,
      method,
    };
  },

  async recalculateForOrder(orderId, riderLocOverride = null) {
    const order = await Order.findById(orderId).lean();
    if (!order) return null;
    if ([ORDER_STATUS.DELIVERED, ORDER_STATUS.CANCELLED, ORDER_STATUS.PENDING_PAYMENT].includes(order.status)) {
      return null;
    }

    const riderLoc =
      riderLocOverride || (order.assignedRiderId ? await getRiderLocation(order.assignedRiderId) : null);

    const sourceTs = riderLoc?.ts ? Number(riderLoc.ts) : Date.now();
    let result;
    let phase;

    if (!riderLoc) {
      phase = 'PREPARING';
      const prepLeft = order.status === ORDER_STATUS.READY ? 0 : Math.max(2, order.prepMinutes || 10);
      const est = await this.computeEta({
        from: order.pickupLocation,
        to: order.deliveryLocation,
        handoffBufferMin: env.HANDOFF_BUFFER_MIN + prepLeft,
        prevEtaMin: order.eta?.minutes ?? null,
      });
      result = { ...est, phase };
    } else if (order.status === ORDER_STATUS.PICKED_UP) {
      phase = 'TO_CUSTOMER';
      const est = await this.computeEta({
        from: riderLoc,
        to: order.deliveryLocation,
        speedKmph: riderLoc.speed,
        handoffBufferMin: 1,
        prevEtaMin: order.eta?.minutes ?? null,
      });
      result = { ...est, phase };
    } else {
      phase = 'TO_RESTAURANT';
      const leg1 = await this.computeEta({
        from: riderLoc,
        to: order.pickupLocation,
        speedKmph: riderLoc.speed,
        handoffBufferMin: env.HANDOFF_BUFFER_MIN,
      });
      const leg2 = await this.computeEta({
        from: order.pickupLocation,
        to: order.deliveryLocation,
        handoffBufferMin: 1,
      });
      const rawTotal = leg1.rawMinutes + leg2.rawMinutes;
      const prev = order.eta?.minutes ?? null;
      const smoothed =
        typeof prev === 'number' && prev > 0
          ? env.ETA_SMOOTHING_ALPHA * rawTotal + (1 - env.ETA_SMOOTHING_ALPHA) * prev
          : rawTotal;
      result = {
        minutes: Math.max(1, Math.round(smoothed)),
        rawMinutes: +rawTotal.toFixed(2),
        distanceKm: +(leg1.distanceKm + leg2.distanceKm).toFixed(3),
        straightLineKm: +(leg1.straightLineKm + leg2.straightLineKm).toFixed(3),
        method: leg1.method,
        phase,
      };
    }

    const phaseRank = PHASE_RANK[phase] || 1;
    const prevMinutes = order.eta?.minutes ?? null;
    const driftMinutes = prevMinutes !== null ? +(result.minutes - prevMinutes).toFixed(1) : 0;
    const now = new Date();

    // Monotonic conditional update: never let an older location ping overwrite a newer ETA.
    const updatedOrder = await Order.findOneAndUpdate(
      {
        _id: order._id,
        $or: [
          { 'eta.sourceTs': null },
          { 'eta.sourceTs': { $exists: false } },
          { 'eta.phaseRank': { $lt: phaseRank } },
          { 'eta.phaseRank': phaseRank, 'eta.sourceTs': { $lte: sourceTs } },
        ],
      },
      {
        $set: {
          eta: {
            ...result,
            driftMinutes,
            phaseRank,
            sourceTs,
            updatedAt: now,
          },
        },
      },
      { new: true },
    ).lean();

    if (!updatedOrder) {
      // Stale calculation lost the monotonic race; skip publishing.
      return null;
    }

    const redis = getRedis();
    await redis
      .set(
        REDIS_KEYS.orderEta(String(order._id)),
        JSON.stringify({ ...result, driftMinutes, sourceTs, updatedAt: now.toISOString() }),
        'EX',
        3600,
      )
      .catch(() => {});

    await publishRealtime([ROOMS.order(order._id), ROOMS.OPS], SOCKET_EVENTS.ETA_UPDATED, {
      orderId: String(order._id),
      etaMinutes: result.minutes,
      distanceKm: result.distanceKm,
      straightLineKm: result.straightLineKm,
      phase: result.phase,
      sourceTs,
    });

    return result;
  },
};
