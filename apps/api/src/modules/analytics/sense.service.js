import {
  ACTIVE_ORDER_STATUSES,
  DELAY_REASONS,
  OFFER_STATUS,
  ORDER_STATUS,
  RECOMMENDED_ACTIONS,
} from '#shared/constants/index.js';
import { SOCKET_EVENTS, ROOMS } from '#shared/events/index.js';
import { env } from '../../config/env.js';
import { haversineKm } from '../../shared/geo.js';
import { getLastSeen, getRiderLocation, getRiderLocations, getRiderTrail, isOnline, listOnlineRiderIds } from '../../infrastructure/redis/geo.js';
import { publishRealtime } from '../../infrastructure/realtime/publisher.js';
import { Order } from '../orders/order.model.js';
import { Rider } from '../riders/rider.model.js';
import { Offer } from '../dispatch/offer.model.js';
import { DelayAlert } from './delayAlert.model.js';

/**
 * TOMATO SENSE: Predictive Delivery Intelligence
 * Evaluates active orders using deterministic rules and real telemetry (ETA, SLA,
 * prep duration, rider presence, and GPS trail movement).
 */
export const senseService = {
  async evaluateOrder(order) {
    const now = Date.now();
    const promisedMs = order.promisedDeliveryAt ? new Date(order.promisedDeliveryAt).getTime() : null;
    const etaMin = order.eta?.minutes ?? null;
    const predictedArrivalMs = etaMin !== null ? now + etaMin * 60_000 : null;
    const slaOverrunMin =
      promisedMs && predictedArrivalMs ? Math.round((predictedArrivalMs - promisedMs) / 60_000) : 0;

    let reason = DELAY_REASONS.UNKNOWN;
    let predictedDelayMinutes = Math.max(0, slaOverrunMin);
    let confidence = 0.5;
    let recommendedAction = RECOMMENDED_ACTIONS.NONE;
    const evidence = {
      orderStatus: order.status,
      etaMinutes: etaMin,
      promisedDeliveryAt: order.promisedDeliveryAt ?? null,
      slaOverrunMin,
    };

    // 1. Restaurant preparation delay
    if (order.status === ORDER_STATUS.ACCEPTED && order.acceptedAt) {
      const prepElapsedMin = (now - new Date(order.acceptedAt).getTime()) / 60_000;
      const expectedPrepMin = order.prepMinutes || 15;
      evidence.prepElapsedMin = +prepElapsedMin.toFixed(1);
      evidence.expectedPrepMin = expectedPrepMin;
      if (prepElapsedMin > expectedPrepMin + env.DELAY_THRESHOLD_MIN) {
        reason = DELAY_REASONS.RESTAURANT_PREPARATION_DELAY;
        predictedDelayMinutes = Math.max(predictedDelayMinutes, Math.round(prepElapsedMin - expectedPrepMin));
        confidence = 0.88;
        recommendedAction = RECOMMENDED_ACTIONS.NOTIFY_RESTAURANT;
      }
    }

    // 2. Rider telemetry checks (when rider is assigned)
    if (order.assignedRiderId && [ORDER_STATUS.READY, ORDER_STATUS.PICKED_UP].includes(order.status)) {
      const riderId = String(order.assignedRiderId);
      const [lastSeenMap, trail, loc] = await Promise.all([
        getLastSeen([riderId]),
        getRiderTrail(riderId),
        getRiderLocation(riderId),
      ]);
      const lastSeen = lastSeenMap.get(riderId) ?? null;
      const online = isOnline(lastSeen, now);
      evidence.riderOnline = online;
      evidence.riderLastSeenSecAgo = lastSeen ? Math.round((now - lastSeen) / 1000) : null;

      if (!online) {
        reason = DELAY_REASONS.RIDER_DISCONNECTED;
        predictedDelayMinutes = Math.max(predictedDelayMinutes, 10);
        confidence = 0.93;
        recommendedAction = RECOMMENDED_ACTIONS.ALERT_OPERATIONS;
      } else if (trail.length >= 2) {
        const cutoff = now - env.STATIONARY_THRESHOLD_MIN * 60_000;
        const recentPings = trail.filter((p) => p.ts >= cutoff);
        if (recentPings.length >= 2) {
          const anchor = recentPings[0];
          const maxDriftM = Math.max(...recentPings.map((p) => haversineKm(anchor, p) * 1000));
          const spanMin = (recentPings[0].ts - recentPings[recentPings.length - 1].ts) / 60_000;
          evidence.maxDriftMeters = +maxDriftM.toFixed(1);
          evidence.stationarySpanMin = +spanMin.toFixed(1);

          if (maxDriftM <= env.STATIONARY_RADIUS_M && spanMin >= env.STATIONARY_THRESHOLD_MIN * 0.8) {
            reason = DELAY_REASONS.RIDER_STATIONARY;
            predictedDelayMinutes = Math.max(predictedDelayMinutes, Math.round(spanMin) + 5);
            confidence = 0.91;
            recommendedAction = RECOMMENDED_ACTIONS.ALERT_OPERATIONS;
          }
        }
      }

      // Traffic delay: rider moving slowly or ETA significantly worse than baseline
      if (reason === DELAY_REASONS.UNKNOWN && loc && typeof loc.speed === 'number' && loc.speed > 0 && loc.speed < 8 && slaOverrunMin >= env.DELAY_THRESHOLD_MIN) {
        reason = DELAY_REASONS.TRAFFIC_DELAY;
        confidence = 0.82;
        recommendedAction = RECOMMENDED_ACTIONS.NOTIFY_CUSTOMER;
      }
    }

    // 3. Long distance check
    if (reason === DELAY_REASONS.UNKNOWN && order.pickupLocation && order.deliveryLocation) {
      const straightKm = haversineKm(order.pickupLocation, order.deliveryLocation);
      evidence.straightDistanceKm = +straightKm.toFixed(2);
      if (straightKm >= env.LONG_DISTANCE_KM && slaOverrunMin >= env.DELAY_THRESHOLD_MIN) {
        reason = DELAY_REASONS.LONG_DISTANCE;
        confidence = 0.78;
        recommendedAction = RECOMMENDED_ACTIONS.NOTIFY_CUSTOMER;
      }
    }

    const delayDetected = predictedDelayMinutes >= env.DELAY_THRESHOLD_MIN || reason !== DELAY_REASONS.UNKNOWN;

    const payload = {
      order_id: String(order._id),
      delay_detected: delayDetected,
      predicted_delay_minutes: delayDetected ? Math.max(env.DELAY_THRESHOLD_MIN, predictedDelayMinutes) : 0,
      reason: delayDetected ? reason : DELAY_REASONS.UNKNOWN,
      confidence: delayDetected ? confidence : 0.95,
      recommended_action: delayDetected ? recommendedAction : RECOMMENDED_ACTIONS.NONE,
      evidence,
    };

    const prev = await DelayAlert.findOne({ orderId: order._id }).lean();
    await DelayAlert.findOneAndUpdate(
      { orderId: order._id },
      {
        $set: {
          delayDetected: payload.delay_detected,
          predictedDelayMinutes: payload.predicted_delay_minutes,
          reason: payload.reason,
          confidence: payload.confidence,
          recommendedAction: payload.recommended_action,
          evidence: payload.evidence,
          evaluatedAt: new Date(now),
        },
      },
      { upsert: true },
    );

    if (payload.delay_detected && (!prev || !prev.delayDetected || prev.reason !== payload.reason)) {
      await publishRealtime([ROOMS.order(order._id), ROOMS.OPS], SOCKET_EVENTS.ORDER_DELAYED, payload);
    }

    return payload;
  },

  async scanActiveOrders() {
    const active = await Order.find({ status: { $in: ACTIVE_ORDER_STATUSES } }).limit(500).lean();
    const results = [];
    for (const order of active) {
      results.push(await this.evaluateOrder(order));
    }
    return results;
  },

  async getOrderDelay(orderId) {
    const existing = await DelayAlert.findOne({ orderId }).lean();
    if (existing) {
      return {
        order_id: String(existing.orderId),
        delay_detected: existing.delayDetected,
        predicted_delay_minutes: existing.predictedDelayMinutes,
        reason: existing.reason,
        confidence: existing.confidence,
        recommended_action: existing.recommendedAction,
        evidence: existing.evidence,
        evaluated_at: existing.evaluatedAt,
      };
    }
    const order = await Order.findById(orderId).lean();
    if (!order) return null;
    return this.evaluateOrder(order);
  },

  async getDashboardOverview() {
    const [
      activeOrders,
      riders,
      onlineRiderIds,
      pendingOffers,
      delayedAlerts,
      recentOffers,
      deliveredStats,
      offerStats,
    ] = await Promise.all([
      Order.find({ status: { $in: ACTIVE_ORDER_STATUSES } }).sort({ createdAt: -1 }).limit(100).lean(),
      Rider.find({}).lean(),
      listOnlineRiderIds(),
      Offer.find({ status: OFFER_STATUS.PENDING, expiresAt: { $gt: new Date() } }).sort({ createdAt: -1 }).limit(50).lean(),
      DelayAlert.find({ delayDetected: true }).sort({ evaluatedAt: -1 }).limit(50).lean(),
      Offer.find({ explanation: { $exists: true } }).sort({ createdAt: -1 }).limit(25).lean(),
      Order.aggregate([
        { $match: { status: ORDER_STATUS.DELIVERED, placedAt: { $ne: null }, deliveredAt: { $ne: null } } },
        {
          $group: {
            _id: null,
            count: { $sum: 1 },
            avgMs: { $avg: { $subtract: ['$deliveredAt', '$placedAt'] } },
          },
        },
      ]),
      Offer.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
    ]);

    const onlineSet = new Set(onlineRiderIds);
    const riderLocations = await getRiderLocations(onlineRiderIds.slice(0, 200));

    let totalCapacity = 0;
    let availableCapacity = 0;
    const riderList = riders.map((r) => {
      const id = String(r._id);
      const free = Math.max(0, r.capacity - r.activeOrders - r.reservedSlots);
      totalCapacity += r.capacity;
      if (onlineSet.has(id)) availableCapacity += free;
      return {
        id,
        name: r.name,
        online: onlineSet.has(id),
        capacity: r.capacity,
        active_orders: r.activeOrders,
        reserved_slots: r.reservedSlots,
        available_capacity: free,
        location: riderLocations.get(id) ?? r.lastKnownLocation ?? null,
      };
    });

    const offerCountMap = Object.fromEntries(offerStats.map((s) => [s._id, s.count]));
    const acceptedOffers = offerCountMap[OFFER_STATUS.ACCEPTED] || 0;
    const totalResolvedOffers =
      acceptedOffers +
      (offerCountMap[OFFER_STATUS.EXPIRED] || 0) +
      (offerCountMap[OFFER_STATUS.REJECTED] || 0);

    const avgDeliveryMinutes = deliveredStats[0]?.avgMs ? +(deliveredStats[0].avgMs / 60_000).toFixed(1) : 0;

    return {
      metrics: {
        active_orders: activeOrders.length,
        awaiting_assignment: activeOrders.filter((o) => o.status === ORDER_STATUS.READY && !o.assignedRiderId).length,
        online_riders: onlineRiderIds.length,
        total_riders: riders.length,
        total_capacity: totalCapacity,
        available_capacity: availableCapacity,
        pending_offers: pendingOffers.length,
        delayed_orders: delayedAlerts.length,
        assignment_success_rate:
          totalResolvedOffers > 0 ? +((acceptedOffers / totalResolvedOffers) * 100).toFixed(1) : 100,
        average_delivery_minutes: avgDeliveryMinutes,
      },
      orders: activeOrders.map((o) => ({
        id: String(o._id),
        status: o.status,
        total: o.total,
        rider_id: o.assignedRiderId ? String(o.assignedRiderId) : null,
        eta_minutes: o.eta?.minutes ?? null,
        pickup_location: o.pickupLocation,
        delivery_location: o.deliveryLocation,
        created_at: o.createdAt,
      })),
      riders: riderList,
      pending_offers: pendingOffers.map((o) => ({
        offer_id: String(o._id),
        order_id: String(o.orderId),
        rider_id: String(o.riderId),
        expires_at: o.expiresAt,
      })),
      delayed_orders: delayedAlerts.map((d) => ({
        order_id: String(d.orderId),
        predicted_delay_minutes: d.predictedDelayMinutes,
        reason: d.reason,
        confidence: d.confidence,
        recommended_action: d.recommendedAction,
        evaluated_at: d.evaluatedAt,
      })),
      dispatch_decisions: recentOffers.map((o) => ({
        offer_id: String(o._id),
        order_id: String(o.orderId),
        rider_id: String(o.riderId),
        status: o.status,
        explanation: o.explanation,
        created_at: o.createdAt,
      })),
    };
  },
};
