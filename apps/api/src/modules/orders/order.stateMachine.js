import { ORDER_STATUS, ROLES } from '#shared/constants/index.js';
import { OUTBOX_EVENTS } from '#shared/events/index.js';
import { runInTransaction } from '../../config/database.js';
import { Errors } from '../../shared/errors.js';
import { recordOutbox, publishSoon } from '../../infrastructure/events/outbox.service.js';
import { removeRiderOrder } from '../../infrastructure/redis/geo.js';
import { orderRepository } from './order.repository.js';
import { Rider } from '../riders/rider.model.js';
import { Offer } from '../dispatch/offer.model.js';
import { OFFER_STATUS } from '#shared/constants/index.js';

const { PENDING_PAYMENT, PLACED, ACCEPTED, READY, PICKED_UP, DELIVERED, CANCELLED } = ORDER_STATUS;

/**
 * Allowed transitions: from -> { to -> allowedRoles[] }
 * SYSTEM is used by verified payment webhooks / internal workflows.
 */
const TRANSITIONS = {
  [PENDING_PAYMENT]: {
    [PLACED]: ['SYSTEM'],
    [CANCELLED]: [ROLES.CUSTOMER, ROLES.ADMIN, 'SYSTEM'],
  },
  [PLACED]: {
    [ACCEPTED]: [ROLES.RESTAURANT, ROLES.ADMIN],
    [CANCELLED]: [ROLES.CUSTOMER, ROLES.RESTAURANT, ROLES.ADMIN],
  },
  [ACCEPTED]: {
    [READY]: [ROLES.RESTAURANT, ROLES.ADMIN],
    [CANCELLED]: [ROLES.RESTAURANT, ROLES.ADMIN], // Operational policy: restaurant or admin
  },
  [READY]: {
    [PICKED_UP]: [ROLES.RIDER, ROLES.ADMIN],
    [CANCELLED]: [ROLES.ADMIN], // Explicitly authorized rule: ADMIN only once READY
  },
  [PICKED_UP]: {
    [DELIVERED]: [ROLES.RIDER, ROLES.ADMIN],
    // PICKED_UP cannot be casually cancelled; not listed -> 409
  },
  [DELIVERED]: {}, // Terminal
  [CANCELLED]: {}, // Terminal
};

function assertActorAuthorizedForOrder(order, actor, toStatus) {
  if (actor.role === 'SYSTEM' || actor.role === ROLES.ADMIN) return;
  if (actor.role === ROLES.CUSTOMER && String(order.customerId) !== String(actor.id)) {
    throw Errors.forbidden('You do not own this order.', 'NOT_RESOURCE_OWNER');
  }
  if (actor.role === ROLES.RESTAURANT && String(order.restaurantId) !== String(actor.id)) {
    throw Errors.forbidden('This order belongs to another restaurant.', 'NOT_RESOURCE_OWNER');
  }
  if (actor.role === ROLES.RIDER) {
    if (!order.assignedRiderId || String(order.assignedRiderId) !== String(actor.id)) {
      throw Errors.forbidden('You are not the assigned rider for this order.', 'NOT_ASSIGNED_RIDER');
    }
  }
  if (toStatus === READY && actor.role === ROLES.RESTAURANT && String(order.restaurantId) !== String(actor.id)) {
    throw Errors.forbidden('This order belongs to another restaurant.', 'NOT_RESOURCE_OWNER');
  }
}

function timestampFieldFor(status) {
  switch (status) {
    case PLACED:
      return 'placedAt';
    case ACCEPTED:
      return 'acceptedAt';
    case READY:
      return 'readyAt';
    case PICKED_UP:
      return 'pickedUpAt';
    case DELIVERED:
      return 'deliveredAt';
    case CANCELLED:
      return 'cancelledAt';
    default:
      return null;
  }
}

/**
 * Transitions an order atomically inside a MongoDB transaction (or reuses an existing
 * transaction session if `outerSession` is provided).
 */
export async function transitionOrder({ orderId, toStatus, actor, reason = null, extraSet = {}, outerSession = null }) {
  const execute = async (session) => {
    const order = await orderRepository.findById(orderId, session);
    if (!order) throw Errors.notFound('Order');

    assertActorAuthorizedForOrder(order, actor, toStatus);

    const allowedFrom = TRANSITIONS[order.status] || {};
    const allowedRoles = allowedFrom[toStatus];
    if (!allowedRoles) {
      throw Errors.conflict(
        'INVALID_ORDER_TRANSITION',
        `Transition from ${order.status} to ${toStatus} is not permitted.`,
        { from: order.status, to: toStatus },
      );
    }
    if (!allowedRoles.includes(actor.role)) {
      throw Errors.forbidden(
        `Role ${actor.role} cannot transition order from ${order.status} to ${toStatus}.`,
        'FORBIDDEN_TRANSITION',
      );
    }
    if (toStatus === PICKED_UP && !order.assignedRiderId) {
      throw Errors.conflict('NO_RIDER_ASSIGNED', 'Order cannot be picked up before a rider is assigned.');
    }

    const now = new Date();
    const tsField = timestampFieldFor(toStatus);
    const $set = { status: toStatus, ...extraSet };
    if (tsField) $set[tsField] = now;
    if (toStatus === CANCELLED && reason) $set.cancelReason = reason;

    const updated = await orderRepository.transitionAtomic(orderId, order.status, { $set }, session);
    if (!updated) {
      throw Errors.conflict('INVALID_ORDER_TRANSITION', 'Order state changed concurrently; retry.');
    }

    await orderRepository.appendEvent(
      {
        orderId: order._id,
        type: 'STATUS_CHANGED',
        from: order.status,
        to: toStatus,
        actor: { id: String(actor.id), role: actor.role },
        reason,
        at: now,
      },
      session,
    );

    const outboxToPublish = [];
    const statusOutbox = await recordOutbox(session, {
      type: OUTBOX_EVENTS.ORDER_STATUS_CHANGED,
      aggregateType: 'Order',
      aggregateId: order._id,
      payload: {
        orderId: String(order._id),
        customerId: String(order.customerId),
        restaurantId: String(order.restaurantId),
        riderId: updated.assignedRiderId ? String(updated.assignedRiderId) : null,
        from: order.status,
        to: toStatus,
        reason,
      },
    });
    outboxToPublish.push(statusOutbox);

    // When order becomes READY, enqueue dispatch via transactional outbox.
    if (toStatus === READY) {
      const dispatchOutbox = await recordOutbox(session, {
        type: OUTBOX_EVENTS.DISPATCH_REQUESTED,
        aggregateType: 'Order',
        aggregateId: order._id,
        payload: { orderId: String(order._id), attempt: 1, delayMs: 0 },
      });
      outboxToPublish.push(dispatchOutbox);
    }

    // Release rider active slot when delivered or cancelled after assignment.
    if ((toStatus === DELIVERED || toStatus === CANCELLED) && order.assignedRiderId) {
      const incStats = toStatus === DELIVERED ? { 'stats.delivered': 1 } : {};
      await Rider.updateOne(
        { _id: order.assignedRiderId, activeOrders: { $gt: 0 } },
        { $inc: { activeOrders: -1, ...incStats } },
        { session },
      );
    }

    // If cancelled while an offer is pending, cancel the offer & release reservation.
    if (toStatus === CANCELLED && order.activeOfferId) {
      const cancelledOffer = await Offer.findOneAndUpdate(
        { _id: order.activeOfferId, status: OFFER_STATUS.PENDING, reservationReleasedAt: null },
        { $set: { status: OFFER_STATUS.CANCELLED, respondedAt: now, reservationReleasedAt: now } },
        { new: true, session },
      ).lean();
      if (cancelledOffer) {
        await Rider.updateOne(
          { _id: cancelledOffer.riderId, reservedSlots: { $gt: 0 } },
          { $inc: { reservedSlots: -1 } },
          { session },
        );
        await orderRepository.transitionAtomic(
          orderId,
          CANCELLED,
          { $set: { activeOfferId: null } },
          session,
        );
      }
    }

    return { updated, outboxToPublish, previousRiderId: order.assignedRiderId };
  };

  if (outerSession) {
    return execute(outerSession);
  }

  const { updated, outboxToPublish, previousRiderId } = await runInTransaction(execute);
  if ((toStatus === DELIVERED || toStatus === CANCELLED) && previousRiderId) {
    removeRiderOrder(previousRiderId, orderId).catch(() => {});
  }
  publishSoon(outboxToPublish);
  return updated;
}

export const orderStateMachine = { transitionOrder, TRANSITIONS };
