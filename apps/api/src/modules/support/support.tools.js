import { ROLES } from '#shared/constants/index.js';
import { Errors } from '../../shared/errors.js';
import { getLastSeen, getRiderLocation, isOnline } from '../../infrastructure/redis/geo.js';
import { orderRepository } from '../orders/order.repository.js';
import { presentOrderEvent } from '../orders/order.presenter.js';
import { etaService } from '../tracking/eta.service.js';
import { senseService } from '../analytics/sense.service.js';

export const TOOL_ALLOWLIST = Object.freeze([
  'getOrderStatus',
  'getRiderLocation',
  'getOrderETA',
  'getOrderTimeline',
  'getDelayReason',
]);

/**
 * Verifies that `actor` is allowed to read `orderId` before executing any support tool.
 */
async function loadAuthorizedOrder(actor, orderId) {
  const order = await orderRepository.findById(orderId);
  if (!order) throw Errors.notFound('Order');
  if (actor.role !== ROLES.ADMIN && String(order.customerId) !== String(actor.id)) {
    throw Errors.forbidden('You can only ask support about your own orders.', 'NOT_RESOURCE_OWNER');
  }
  return order;
}

export function createSupportTools(actor, orderId) {
  let cachedOrder = null;
  const ensureOrder = async () => {
    if (!cachedOrder) cachedOrder = await loadAuthorizedOrder(actor, orderId);
    return cachedOrder;
  };

  return {
    async getOrderStatus() {
      const o = await ensureOrder();
      return {
        available: true,
        order_id: String(o._id),
        status: o.status,
        total: o.total,
        assigned_rider_id: o.assignedRiderId ? String(o.assignedRiderId) : null,
      };
    },

    async getRiderLocation() {
      const o = await ensureOrder();
      if (!o.assignedRiderId) return { available: false, reason: 'NO_RIDER_ASSIGNED' };
      const riderId = String(o.assignedRiderId);
      const [loc, lastSeenMap] = await Promise.all([getRiderLocation(riderId), getLastSeen([riderId])]);
      if (!loc) return { available: false, reason: 'LOCATION_UNAVAILABLE' };

      const lastSeen = lastSeenMap.get(riderId) ?? null;
      const ageSec = loc.receivedAt ? Math.max(0, Math.round((Date.now() - loc.receivedAt) / 1000)) : null;
      if (!isOnline(lastSeen)) {
        return {
          available: false,
          stale: true,
          reason: 'RIDER_OFFLINE',
          location_age_sec: ageSec,
        };
      }
      return {
        available: true,
        stale: false,
        rider_id: riderId,
        lat: loc.lat,
        lng: loc.lng,
        speed: loc.speed,
        location_age_sec: ageSec,
        updated_at: new Date(loc.ts).toISOString(),
      };
    },

    async getOrderETA() {
      const o = await ensureOrder();
      if (o.eta?.minutes != null) {
        return {
          available: true,
          eta_minutes: o.eta.minutes,
          phase: o.eta.phase,
          distance_km: o.eta.distanceKm,
          updated_at: o.eta.updatedAt,
        };
      }
      const computed = await etaService.recalculateForOrder(o._id);
      if (!computed) return { available: false, reason: `ORDER_${o.status}` };
      return {
        available: true,
        eta_minutes: computed.minutes,
        phase: computed.phase,
        distance_km: computed.distanceKm,
      };
    },

    async getOrderTimeline() {
      const o = await ensureOrder();
      const events = await orderRepository.getTimeline(o._id);
      return { available: true, events: events.map(presentOrderEvent) };
    },

    async getDelayReason() {
      const o = await ensureOrder();
      const delay = await senseService.getOrderDelay(o._id);
      if (!delay) return { available: false, reason: 'DELAY_DATA_UNAVAILABLE' };
      return { available: true, ...delay };
    },
  };
}
