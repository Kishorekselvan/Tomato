import { Type } from '@google/genai';
import {
  ACTIVE_ORDER_STATUSES,
  DELAY_REASONS,
  OFFER_STATUS,
  ORDER_STATUS,
  RECOMMENDED_ACTIONS,
} from '#shared/constants/index.js';
import { SOCKET_EVENTS, ROOMS } from '#shared/events/index.js';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { getGeminiClient, isGeminiConfigured, withGeminiTimeout } from '../../infrastructure/ai/gemini.client.js';
import { haversineKm } from '../../shared/geo.js';
import {
  getLastSeen,
  getRiderLocation,
  getRiderLocations,
  getRiderTrail,
  isOnline,
  listOnlineRiderIds,
} from '../../infrastructure/redis/geo.js';
import { publishRealtime } from '../../infrastructure/realtime/publisher.js';
import { Order } from '../orders/order.model.js';
import { Rider } from '../riders/rider.model.js';
import { Offer } from '../dispatch/offer.model.js';
import { DelayAlert } from './delayAlert.model.js';

let scanInProgress = false;

/**
 * TOMATO SENSE: Deterministic Predictive Delivery Intelligence
 * Evaluates active orders using configurable rules and real telemetry
 * (restaurant prep duration, dispatch wait, rider presence, GPS trail movement,
 * ETA drift, and promised delivery SLA) — without fabricated confidence scores.
 */
export const senseService = {
  async evaluateOrder(order) {
    const now = Date.now();
    const promisedMs = order.promisedDeliveryAt ? new Date(order.promisedDeliveryAt).getTime() : null;
    const etaMin = order.eta?.minutes ?? null;
    const etaDriftMin = order.eta?.driftMinutes ?? 0;
    const predictedArrivalMs = etaMin !== null ? now + etaMin * 60_000 : null;
    const slaOverrunMin =
      promisedMs && predictedArrivalMs ? Math.round((predictedArrivalMs - promisedMs) / 60_000) : 0;

    let reason = DELAY_REASONS.UNKNOWN;
    let predictedDelayMinutes = Math.max(0, slaOverrunMin);
    let recommendedAction = RECOMMENDED_ACTIONS.NONE;
    const evidence = [];

    const metrics = {
      orderStatus: order.status,
      etaMinutes: etaMin,
      etaDriftMinutes: etaDriftMin,
      promisedDeliveryAt: order.promisedDeliveryAt ?? null,
      slaOverrunMin,
      dispatchAttempts: order.dispatch?.attempts ?? 0,
    };

    if (slaOverrunMin >= env.DELAY_THRESHOLD_MIN) {
      evidence.push(`Current ETA exceeds the promised delivery time by ${slaOverrunMin} minute(s)`);
    }
    if (etaDriftMin >= 3) {
      evidence.push(`Estimated arrival drifted upward by +${etaDriftMin} minute(s)`);
    }

    // 1. Restaurant preparation delay
    if (order.status === ORDER_STATUS.ACCEPTED && order.acceptedAt) {
      const prepElapsedMin = (now - new Date(order.acceptedAt).getTime()) / 60_000;
      const expectedPrepMin = order.prepMinutes || 15;
      metrics.prepElapsedMin = +prepElapsedMin.toFixed(1);
      metrics.expectedPrepMin = expectedPrepMin;
      if (prepElapsedMin > expectedPrepMin + env.DELAY_THRESHOLD_MIN) {
        const overrun = Math.round(prepElapsedMin - expectedPrepMin);
        reason = DELAY_REASONS.RESTAURANT_PREPARATION_DELAY;
        predictedDelayMinutes = Math.max(predictedDelayMinutes, overrun);
        recommendedAction = RECOMMENDED_ACTIONS.NOTIFY_RESTAURANT;
        evidence.push(
          `Restaurant preparation elapsed ${metrics.prepElapsedMin} min vs expected ${expectedPrepMin} min`,
        );
      }
    }

    // 2. Dispatch delay (READY without an assigned rider)
    if (order.status === ORDER_STATUS.READY && !order.assignedRiderId && order.readyAt) {
      const waitMin = (now - new Date(order.readyAt).getTime()) / 60_000;
      metrics.dispatchWaitMin = +waitMin.toFixed(1);
      if (waitMin >= env.DISPATCH_DELAY_THRESHOLD_MIN) {
        reason = DELAY_REASONS.DISPATCH_DELAY;
        predictedDelayMinutes = Math.max(predictedDelayMinutes, Math.round(waitMin));
        recommendedAction = RECOMMENDED_ACTIONS.ALERT_OPERATIONS;
        evidence.push(`Order has waited ${metrics.dispatchWaitMin} min for rider assignment`);
      }
    }

    // 3. Rider telemetry checks (when rider is assigned)
    if (order.assignedRiderId && [ORDER_STATUS.READY, ORDER_STATUS.PICKED_UP].includes(order.status)) {
      const riderId = String(order.assignedRiderId);
      const [lastSeenMap, trail, loc] = await Promise.all([
        getLastSeen([riderId]),
        getRiderTrail(riderId),
        getRiderLocation(riderId),
      ]);
      const lastSeen = lastSeenMap.get(riderId) ?? null;
      const online = isOnline(lastSeen, now);
      metrics.riderOnline = online;
      metrics.riderLastSeenSecAgo = lastSeen ? Math.round((now - lastSeen) / 1000) : null;

      if (!online) {
        reason = DELAY_REASONS.RIDER_DISCONNECTED;
        predictedDelayMinutes = Math.max(predictedDelayMinutes, 10);
        recommendedAction = RECOMMENDED_ACTIONS.ALERT_OPERATIONS;
        evidence.push(`Assigned rider has been offline for ${metrics.riderLastSeenSecAgo ?? '60+'} seconds`);
      } else if (trail.length >= 2) {
        const cutoff = now - env.STATIONARY_THRESHOLD_MIN * 60_000;
        const recentPings = trail.filter((p) => p.ts >= cutoff);
        if (recentPings.length >= 2) {
          const anchor = recentPings[0];
          const maxDriftM = Math.max(...recentPings.map((p) => haversineKm(anchor, p) * 1000));
          const spanMin = (recentPings[0].ts - recentPings[recentPings.length - 1].ts) / 60_000;
          metrics.maxDriftMeters = +maxDriftM.toFixed(1);
          metrics.stationarySpanMin = +spanMin.toFixed(1);

          if (maxDriftM <= env.STATIONARY_RADIUS_M && spanMin >= env.STATIONARY_THRESHOLD_MIN * 0.8) {
            reason = DELAY_REASONS.RIDER_STATIONARY;
            predictedDelayMinutes = Math.max(predictedDelayMinutes, Math.round(spanMin) + 5);
            recommendedAction = RECOMMENDED_ACTIONS.ALERT_OPERATIONS;
            evidence.push(
              `Rider has not moved significantly (${metrics.maxDriftMeters}m over ${metrics.stationarySpanMin} min)`,
            );
          }
        }
      }

      if (
        reason === DELAY_REASONS.UNKNOWN &&
        loc &&
        typeof loc.speed === 'number' &&
        loc.speed > 0 &&
        loc.speed < env.TRAFFIC_SPEED_THRESHOLD_KMPH &&
        (slaOverrunMin >= env.DELAY_THRESHOLD_MIN || etaDriftMin >= 3)
      ) {
        reason = DELAY_REASONS.TRAFFIC_DELAY;
        recommendedAction = RECOMMENDED_ACTIONS.NOTIFY_CUSTOMER;
        evidence.push(`Rider speed is ${loc.speed} km/h (below ${env.TRAFFIC_SPEED_THRESHOLD_KMPH} km/h traffic threshold)`);
      }
    }

    // 4. Long distance check
    if (reason === DELAY_REASONS.UNKNOWN && order.pickupLocation && order.deliveryLocation) {
      const straightKm = haversineKm(order.pickupLocation, order.deliveryLocation);
      metrics.straightDistanceKm = +straightKm.toFixed(2);
      if (straightKm >= env.LONG_DISTANCE_KM && slaOverrunMin >= env.DELAY_THRESHOLD_MIN) {
        reason = DELAY_REASONS.LONG_DISTANCE;
        recommendedAction = RECOMMENDED_ACTIONS.NOTIFY_CUSTOMER;
        evidence.push(`Long delivery distance (${metrics.straightDistanceKm} km straight-line)`);
      }
    }

    const delayDetected = predictedDelayMinutes >= env.DELAY_THRESHOLD_MIN || reason !== DELAY_REASONS.UNKNOWN;
    if (delayDetected && recommendedAction === RECOMMENDED_ACTIONS.NONE) {
      recommendedAction = RECOMMENDED_ACTIONS.ALERT_OPERATIONS;
    }
    if (delayDetected && evidence.length === 0) {
      evidence.push('Order progress is behind expected delivery schedule');
    }

    const payload = {
      order_id: String(order._id),
      delay_detected: delayDetected,
      predicted_delay_minutes: delayDetected ? Math.max(env.DELAY_THRESHOLD_MIN, predictedDelayMinutes) : 0,
      reason: delayDetected ? reason : DELAY_REASONS.UNKNOWN,
      evidence,
      recommended_action: delayDetected ? recommendedAction : RECOMMENDED_ACTIONS.NONE,
    };

    const prev = await DelayAlert.findOne({ orderId: order._id }).lean();
    await DelayAlert.findOneAndUpdate(
      { orderId: order._id },
      {
        $set: {
          delayDetected: payload.delay_detected,
          predictedDelayMinutes: payload.predicted_delay_minutes,
          reason: payload.reason,
          recommendedAction: payload.recommended_action,
          evidence: payload.evidence,
          metrics,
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

  /**
   * Cursor-paginated scan across ALL active orders, guarded against overlapping runs.
   */
  async scanActiveOrders({ batchSize = 100 } = {}) {
    if (scanInProgress) return { skipped: true, reason: 'SCAN_ALREADY_RUNNING', results: [] };
    scanInProgress = true;
    const results = [];
    try {
      let lastId = null;
      // eslint-disable-next-line no-constant-condition
      while (true) {
        const filter = { status: { $in: ACTIVE_ORDER_STATUSES } };
        if (lastId) filter._id = { $gt: lastId };
        const batch = await Order.find(filter).sort({ _id: 1 }).limit(batchSize).lean();
        if (!batch.length) break;
        for (const order of batch) {
          results.push(await this.evaluateOrder(order));
        }
        lastId = batch[batch.length - 1]._id;
        if (batch.length < batchSize) break;
      }
      return results;
    } finally {
      scanInProgress = false;
    }
  },

  async getOrderDelay(orderId) {
    const existing = await DelayAlert.findOne({ orderId }).lean();
    if (existing) {
      return {
        order_id: String(existing.orderId),
        delay_detected: existing.delayDetected,
        predicted_delay_minutes: existing.predictedDelayMinutes,
        reason: existing.reason,
        evidence: Array.isArray(existing.evidence) ? existing.evidence : [],
        recommended_action: existing.recommendedAction,
        evaluated_at: existing.evaluatedAt,
      };
    }
    const order = await Order.findById(orderId).lean();
    if (!order) return null;
    return this.evaluateOrder(order);
  },

  async classifyDelayWithAI(orderId) {
    const delayData = await this.getOrderDelay(orderId);
    if (!delayData) return null;

    const ALLOWED_CATEGORIES = [
      'RESTAURANT_PREPARATION_DELAY',
      'RIDER_ASSIGNMENT_DELAY',
      'RIDER_TRAVEL_DELAY',
      'CUSTOMER_UNAVAILABLE',
      'PAYMENT_DELAY',
      'UNKNOWN',
    ];

    const fallbackCategory = (() => {
      if (!delayData.delay_detected) return 'UNKNOWN';
      if (delayData.reason === DELAY_REASONS.RESTAURANT_PREPARATION_DELAY) return 'RESTAURANT_PREPARATION_DELAY';
      if (delayData.reason === DELAY_REASONS.DISPATCH_DELAY) return 'RIDER_ASSIGNMENT_DELAY';
      if (
        [
          DELAY_REASONS.RIDER_STATIONARY,
          DELAY_REASONS.TRAFFIC_DELAY,
          DELAY_REASONS.LONG_DISTANCE,
          DELAY_REASONS.RIDER_DISCONNECTED,
        ].includes(delayData.reason)
      ) {
        return 'RIDER_TRAVEL_DELAY';
      }
      return 'UNKNOWN';
    })();

    const client = getGeminiClient();
    if (!client || !isGeminiConfigured()) {
      return {
        order_id: delayData.order_id,
        delay_detected: Boolean(delayData.delay_detected),
        delay_category: fallbackCategory,
        explanation: delayData.delay_detected
          ? `Delay detected (${fallbackCategory}) based on operational telemetry.`
          : 'No operational delay detected for this order.',
        evidence: delayData.evidence,
        confidence: delayData.delay_detected ? 0.75 : 0.9,
      };
    }

    try {
      const response = await withGeminiTimeout(
        client.models.generateContent({
          model: env.GEMINI_MODEL,
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text:
                    'Classify the operational delay from the following verified Tomato Sense telemetry. ' +
                    'Do not invent evidence. Only summarize the provided evidence.\n' +
                    JSON.stringify({
                      delay_detected: delayData.delay_detected,
                      reason: delayData.reason,
                      predicted_delay_minutes: delayData.predicted_delay_minutes,
                      evidence: delayData.evidence,
                    }),
                },
              ],
            },
          ],
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                delay_category: { type: Type.STRING, enum: ALLOWED_CATEGORIES },
                explanation: { type: Type.STRING },
                confidence: { type: Type.NUMBER },
              },
              required: ['delay_category', 'explanation', 'confidence'],
            },
          },
        }),
      );

      const parsed = JSON.parse(response?.text || '{}');
      const category = ALLOWED_CATEGORIES.includes(parsed.delay_category) ? parsed.delay_category : fallbackCategory;
      const confidence =
        typeof parsed.confidence === 'number' && parsed.confidence >= 0 && parsed.confidence <= 1
          ? +parsed.confidence.toFixed(2)
          : 0.75;

      return {
        order_id: delayData.order_id,
        delay_detected: Boolean(delayData.delay_detected),
        delay_category: category,
        explanation: String(parsed.explanation || 'Operational telemetry evaluated.'),
        evidence: delayData.evidence,
        confidence,
      };
    } catch (err) {
      logger.warn({ err: err.message, orderId }, 'Gemini delay classification failed; using telemetry fallback');
      return {
        order_id: delayData.order_id,
        delay_detected: Boolean(delayData.delay_detected),
        delay_category: fallbackCategory,
        explanation: delayData.delay_detected
          ? `Delay detected (${fallbackCategory}) based on operational telemetry.`
          : 'No operational delay detected for this order.',
        evidence: delayData.evidence,
        confidence: 0.7,
      };
    }
  },

  async getDashboardOverview({ ordersLimit = 100, ridersLimit = 200 } = {}) {
    const [
      totalOrdersCount,
      activeOrdersCount,
      deliveredOrdersCount,
      awaitingAssignmentCount,
      activeOrders,
      recentOrders,
      riders,
      onlineRiderIds,
      pendingOffers,
      delayedAlerts,
      recentOffers,
      deliveredStats,
      offerStats,
      statusAgg,
      hourlyAgg,
    ] = await Promise.all([
      Order.countDocuments({}),
      Order.countDocuments({ status: { $in: ACTIVE_ORDER_STATUSES } }),
      Order.countDocuments({ status: ORDER_STATUS.DELIVERED }),
      Order.countDocuments({ status: ORDER_STATUS.READY, assignedRiderId: null }),
      Order.find({ status: { $in: ACTIVE_ORDER_STATUSES } }).sort({ createdAt: -1 }).limit(ordersLimit).lean(),
      Order.find({}).sort({ createdAt: -1 }).limit(ordersLimit).lean(),
      Rider.find({}).limit(ridersLimit).lean(),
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
      Order.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
      Order.aggregate([
        { $match: { createdAt: { $gte: new Date(Date.now() - 24 * 3600 * 1000) } } },
        {
          $group: {
            _id: { $dateToString: { format: '%H:00', date: '$createdAt' } },
            orders: { $sum: 1 },
            delivered: { $sum: { $cond: [{ $eq: ['$status', ORDER_STATUS.DELIVERED] }, 1, 0] } },
          },
        },
        { $sort: { _id: 1 } },
      ]),
    ]);

    const onlineSet = new Set(onlineRiderIds);
    const riderLocations = await getRiderLocations(onlineRiderIds.slice(0, ridersLimit));

    let totalCapacity = 0;
    let availableCapacity = 0;
    let busyRiders = 0;
    const riderNameMap = new Map();
    const riderList = riders.map((r) => {
      const id = String(r._id);
      riderNameMap.set(id, r.name);
      const free = Math.max(0, r.capacity - r.activeOrders - r.reservedSlots);
      totalCapacity += r.capacity;
      if (onlineSet.has(id)) {
        availableCapacity += free;
        if (r.activeOrders > 0) busyRiders += 1;
      }
      const loc = riderLocations.get(id) ?? null;
      return {
        id,
        name: r.name,
        online: onlineSet.has(id),
        capacity: r.capacity,
        active_orders: r.activeOrders,
        reserved_slots: r.reservedSlots,
        available_capacity: free,
        stats: r.stats || {},
        location: loc,
        last_known_location: r.lastKnownLocation ?? null,
      };
    });

    const offerCountMap = Object.fromEntries(offerStats.map((s) => [s._id, s.count]));
    const acceptedOffers = offerCountMap[OFFER_STATUS.ACCEPTED] || 0;
    const totalResolvedOffers =
      acceptedOffers +
      (offerCountMap[OFFER_STATUS.EXPIRED] || 0) +
      (offerCountMap[OFFER_STATUS.REJECTED] || 0);

    const avgDeliveryMinutes = deliveredStats[0]?.avgMs ? +(deliveredStats[0].avgMs / 60_000).toFixed(1) : null;
    const statusDistribution = Object.fromEntries(statusAgg.map((s) => [s._id, s.count]));

    const mapOrder = (o) => ({
      id: String(o._id),
      status: o.status,
      total: o.total,
      currency: o.currency || 'INR',
      customer_id: o.customerId ? String(o.customerId) : null,
      restaurant_id: o.restaurantId ? String(o.restaurantId) : null,
      rider_id: o.assignedRiderId ? String(o.assignedRiderId) : null,
      rider_name: o.assignedRiderId ? riderNameMap.get(String(o.assignedRiderId)) || null : null,
      eta_minutes: o.eta?.minutes ?? null,
      pickup_location: o.pickupLocation,
      delivery_location: o.deliveryLocation,
      created_at: o.createdAt,
      updated_at: o.updatedAt,
    });

    return {
      metrics: {
        total_orders: totalOrdersCount,
        active_orders: activeOrdersCount,
        delivered_orders: deliveredOrdersCount,
        awaiting_assignment: awaitingAssignmentCount,
        online_riders: onlineRiderIds.length,
        available_riders: riderList.filter((r) => r.online && r.available_capacity > 0).length,
        busy_riders: busyRiders,
        total_riders: riders.length,
        total_capacity: totalCapacity,
        available_capacity: availableCapacity,
        pending_offers: pendingOffers.length,
        delayed_orders: delayedAlerts.length,
        assignment_success_rate:
          totalResolvedOffers > 0 ? +((acceptedOffers / totalResolvedOffers) * 100).toFixed(1) : null,
        average_delivery_minutes: avgDeliveryMinutes,
      },
      status_distribution: statusDistribution,
      orders_over_time: hourlyAgg.map((h) => ({ hour: h._id, orders: h.orders, delivered: h.delivered })),
      orders: activeOrders.map(mapOrder),
      recent_orders: recentOrders.map(mapOrder),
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
        evidence: Array.isArray(d.evidence) ? d.evidence : [],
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
