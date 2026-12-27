import { ORDER_STATUS, ROLES, OFFER_STATUS } from '#shared/constants/index.js';
import { OUTBOX_EVENTS } from '#shared/events/index.js';
import { runInTransaction } from '../../config/database.js';
import { Errors } from '../../shared/errors.js';
import { recordOutbox, publishSoon } from '../../infrastructure/events/outbox.service.js';
import { orderRepository } from './order.repository.js';
import { Offer } from '../dispatch/offer.model.js';
import { capacityLedger } from '../riders/capacity.ledger.js';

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
    [CANCELLED]: [ROLES.RESTAURANT, ROLES.ADMIN], // operational policy: restaurant or admin
  },
  [READY]: {
    [PICKED_UP]: [ROLES.RIDER, ROLES.ADMIN],
    [CANCELLED]: [ROLES.ADMIN], // explicitly authorised rule: ADMIN only once READY
  },
  [PICKED_UP]: {
    [DELIVERED]: [ROLES.RIDER, ROLES.ADMIN],
    // PICKED_UP cannot be casually cancelled: not listed -> 409
  },
  [DELIVERED]: {}, // terminal
  [CANCELLED]: {}, // terminal
};

/** Transitions that require an explicit reason. */
const REASON_REQUIRED = new Set([`${READY}->${CANCELLED}`]);

function assertActorAuthorizedForOrder(order, actor) {
  if (actor.role === 'SYSTEM' || actor.role === ROLES.ADMIN) return;
  if (actor.role === ROLES.CUSTOMER && String(order.customerId) !== String(actor.id)) {
    throw Errors.forbidden('You do not own this order.', 'NOT_RESOURCE_OWNER');
  }
  if (actor.role === ROLES.RESTAURANT && String(order.restaurantId) !== String(actor.id)) {
    throw Errors.forbidden('This order belongs to another restaurant.', 'NOT_RESOURCE_OWNER');
  }
  if (actor.role === ROLES.RIDER && (!order.assignedRiderId || String(order.assignedRiderId) !== String(actor.id))) {
    throw Errors.forbidden('You are not the assigned rider for this order.', 'NOT_ASSIGNED_RIDER');
  }
}

const TIMESTAMP_FIELD = {
  [PLACED]: 'placedAt',
  [ACCEPTED]: 'acceptedAt',
  [READY]: 'readyAt',
  [PICKED_UP]: 'pickedUpAt',
  [DELIVERED]: 'deliveredAt',
  [CANCELLED]: 'cancelledAt',
};

/**
 * Transitions an order inside a MongoDB transaction (or inside `outerSession`).
 *
 * Every transition: validates role + ownership + current/target state, performs a
 * conditional update (status/offer/rider must still match what was read), appends an
 * immutable OrderEvent and inserts outbox events in the same transaction. Capacity side
 * effects go through the capacity ledger, which aborts on any unexpected write result.
 *
 * When `outerSession` is provided the caller is responsible for publishing
 * `outboxToPublish` after its own commit.
 */
export async function transitionOrder({ orderId, toStatus, actor, reason = null, extraSet = {}, outerSession = null }) {
  const execute = async (session) => {
    const order = await orderRepository.findById(orderId, session);
    if (!order) throw Errors.notFound('Order');

    assertActorAuthorizedForOrder(order, actor);

    const allowedRoles = (TRANSITIONS[order.status] || {})[toStatus];
    if (!allowedRoles) {
      throw Errors.conflict('INVALID_ORDER_TRANSITION', `Transition from ${order.status} to ${toStatus} is not permitted.`, {
        from: order.status,
        to: toStatus,
      });
    }
    if (!allowedRoles.includes(actor.role)) {
      throw Errors.forbidden(`Role ${actor.role} cannot transition order from ${order.status} to ${toStatus}.`, 'FORBIDDEN_TRANSITION');
    }
    if (REASON_REQUIRED.has(`${order.status}->${toStatus}`) && !reason) {
      throw Errors.badRequest('REASON_REQUIRED', `A reason is required to move an order from ${order.status} to ${toStatus}.`);
    }
    if (toStatus === PICKED_UP && !order.assignedRiderId) {
      throw Errors.conflict('NO_RIDER_ASSIGNED', 'Order cannot be picked up before a rider is assigned.');
    }

    const now = new Date();
    const $set = { status: toStatus, ...extraSet, [TIMESTAMP_FIELD[toStatus]]: now };
    if (toStatus === CANCELLED && reason) $set.cancelReason = reason;

    const releasesRider =
      (toStatus === DELIVERED || toStatus === CANCELLED) && order.assignedRiderId && !order.capacityReleasedAt;
    if (releasesRider) $set.capacityReleasedAt = now;
    if (toStatus === CANCELLED && order.activeOfferId) $set.activeOfferId = null;

    // Conditional update: the order must still be exactly as read (status, rider, offer).
    const updated = await orderRepository.transitionAtomic(orderId, order.status, { $set }, session, {
      assignedRiderId: order.assignedRiderId ?? null,
      activeOfferId: order.activeOfferId ?? null,
      capacityReleasedAt: order.capacityReleasedAt ?? null,
    });
    if (!updated) {
      throw Errors.conflict('INVALID_ORDER_TRANSITION', 'Order state changed concurrently; retry.');
    }

    // --- capacity side effects (all strict) ---
    let cancelledOffer = null;
    if (releasesRider) {
      await capacityLedger.releaseActiveAssignment(session, order.assignedRiderId, { delivered: toStatus === DELIVERED });
    }
    if (toStatus === CANCELLED && order.activeOfferId) {
      cancelledOffer = await Offer.findOneAndUpdate(
        { _id: order.activeOfferId, status: OFFER_STATUS.PENDING, reservationReleasedAt: null, reservationConvertedAt: null },
        { $set: { status: OFFER_STATUS.CANCELLED, respondedAt: now, reservationReleasedAt: now } },
        { new: true, session },
      ).lean();
      if (cancelledOffer) {
        await capacityLedger.releaseReservation(session, cancelledOffer.riderId, 'CANCELLED');
      }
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

    const outboxToPublish = [
      await recordOutbox(session, {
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
          version: updated.version,
          reason,
          riderReleased: Boolean(releasesRider),
        },
      }),
    ];

    if (cancelledOffer) {
      outboxToPublish.push(
        await recordOutbox(session, {
          type: OUTBOX_EVENTS.OFFER_CANCELLED,
          aggregateType: 'Offer',
          aggregateId: cancelledOffer._id,
          payload: {
            offerId: String(cancelledOffer._id),
            orderId: String(order._id),
            customerId: String(order.customerId),
            riderId: String(cancelledOffer.riderId),
          },
        }),
      );
    }

    if (toStatus === READY) {
      outboxToPublish.push(
        await recordOutbox(session, {
          type: OUTBOX_EVENTS.DISPATCH_REQUESTED,
          aggregateType: 'Order',
          aggregateId: order._id,
          payload: { orderId: String(order._id), attempt: 1, delayMs: 0 },
        }),
      );
    }

    return { updated, outboxToPublish };
  };

  if (outerSession) return execute(outerSession);

  const { updated, outboxToPublish } = await runInTransaction(execute);
  // Only after a successful commit.
  publishSoon(outboxToPublish);
  return updated;
}

export const orderStateMachine = { transitionOrder, TRANSITIONS };
