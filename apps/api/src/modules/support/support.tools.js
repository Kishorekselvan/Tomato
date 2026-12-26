import { ROLES } from '#shared/constants/index.js';
import { Errors } from '../../shared/errors.js';
import { getRiderLocation } from '../../infrastructure/redis/geo.js';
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

export const TOOL_DECLARATIONS = [
  {
    name: 'getOrderStatus',
    description: 'Retrieves the current status, total amount, and assigned rider ID for the customer order.',
    parameters: { type: 'OBJECT', properties: {}, required: [] },
  },
  {
    name: 'getRiderLocation',
    description: 'Retrieves the latest verified GPS coordinates and speed of the rider assigned to the order.',
    parameters: { type: 'OBJECT', properties: {}, required: [] },
  },
  {
    name: 'getOrderETA',
    description: 'Retrieves the current estimated time of arrival (in minutes), delivery phase, and distance.',
    parameters: { type: 'OBJECT', properties: {}, required: [] },
  },
  {
    name: 'getOrderTimeline',
    description: 'Retrieves the chronological audit trail of status transitions and dispatch events for the order.',
    parameters: { type: 'OBJECT', properties: {}, required: [] },
  },
  {
    name: 'getDelayReason',
    description: 'Retrieves Tomato Sense predictive delay analysis, including delay status, reason, and evidence.',
    parameters: { type: 'OBJECT', properties: {}, required: [] },
  },
];

/**
 * Verifies that `actor` is allowed to read `orderId` before executing any support tool.
 * Bound to the authenticated request's (actor, orderId) so prompt injection cannot pivot
 * to another customer's order.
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
        order_id: String(o._id),
        status: o.status,
        total: o.total,
        assigned_rider_id: o.assignedRiderId ? String(o.assignedRiderId) : null,
      };
    },

    async getRiderLocation() {
      const o = await ensureOrder();
      if (!o.assignedRiderId) return { available: false, reason: 'NO_RIDER_ASSIGNED' };
      const loc = await getRiderLocation(o.assignedRiderId);
      if (!loc) return { available: false, reason: 'LOCATION_UNAVAILABLE' };
      return {
        available: true,
        rider_id: String(o.assignedRiderId),
        lat: loc.lat,
        lng: loc.lng,
        speed: loc.speed,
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
      return { events: events.map(presentOrderEvent) };
    },

    async getDelayReason() {
      const o = await ensureOrder();
      const delay = await senseService.getOrderDelay(o._id);
      return delay || { delay_detected: false, reason: 'UNKNOWN' };
    },
  };
}
