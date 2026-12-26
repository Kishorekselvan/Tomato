import { OFFER_STATUS, ORDER_STATUS, RIDER_STATUS, ROLES, SYSTEM_ACTOR } from '#shared/constants/index.js';
import { OUTBOX_EVENTS } from '#shared/events/index.js';
import { env } from '../../config/env.js';
import { runInTransaction } from '../../config/database.js';
import { logger } from '../../config/logger.js';
import { Errors, TransactionAbort } from '../../shared/errors.js';
import { recordOutbox, publishSoon } from '../../infrastructure/events/outbox.service.js';
import { addRiderOrder } from '../../infrastructure/redis/geo.js';
import { Order } from '../orders/order.model.js';
import { orderRepository } from '../orders/order.repository.js';
import { Rider } from '../riders/rider.model.js';
import { availabilityService } from '../riders/availability.service.js';
import { Offer } from './offer.model.js';
import { rankCandidates, buildExplanation } from './dispatch.strategy.js';

function computeRetryDelayMs(retries) {
  return Math.min(env.DISPATCH_RETRY_BASE_MS * 2 ** Math.min(retries, 6), env.DISPATCH_RETRY_MAX_MS);
}

/**
 * Core dispatch engine. Runs asynchronously in worker processes (or directly in tests).
 * Never called synchronously from HTTP order creation/status handlers.
 */
export const dispatchService = {
  async dispatchOrder(orderId, attempt = 1) {
    const order = await orderRepository.findById(orderId);
    if (!order) return { status: 'ORDER_NOT_FOUND' };
    if (order.status !== ORDER_STATUS.READY) return { status: 'ORDER_NOT_READY', orderStatus: order.status };
    if (order.assignedRiderId) return { status: 'ALREADY_ASSIGNED', riderId: String(order.assignedRiderId) };
    if (order.activeOfferId) {
      const active = await Offer.findById(order.activeOfferId).lean();
      if (active && active.status === OFFER_STATUS.PENDING && active.expiresAt > new Date()) {
        return { status: 'OFFER_ALREADY_ACTIVE', offerId: String(active._id) };
      }
    }

    const { eligible, evaluated } = await availabilityService.findEligibleNear(order.pickupLocation, {
      excludeRiderIds: order.triedRiderIds || [],
    });

    if (!eligible.length) {
      // If we excluded all nearby riders in this cycle, reset triedRiderIds on next retry
      // so riders who freed up or came online can be tried again.
      return this.scheduleRetry(order, attempt, (order.triedRiderIds || []).length > 0);
    }

    const ranked = rankCandidates(eligible, env.DISPATCH_STRATEGY);

    for (const candidate of ranked) {
      const explanation = buildExplanation(candidate, ranked, evaluated, env.DISPATCH_STRATEGY);
      const outcome = await this.tryCreateOfferForCandidate(order._id, candidate.riderId, attempt, explanation);

      if (outcome.created) {
        publishSoon(outcome.outbox);
        return {
          status: 'OFFER_CREATED',
          offerId: String(outcome.offer._id),
          riderId: candidate.riderId,
          expiresAt: outcome.offer.expiresAt,
        };
      }
      if (outcome.terminal) {
        return { status: outcome.reason };
      }
      // Otherwise candidate lost a concurrent capacity race; try the next ranked rider.
    }

    // All candidates lost capacity races concurrently -> schedule retry with backoff.
    return this.scheduleRetry(order, attempt, false);
  },

  async tryCreateOfferForCandidate(orderId, riderId, attempt, explanation) {
    try {
      return await runInTransaction(async (session) => {
        const now = new Date();
        const expiresAt = new Date(now.getTime() + env.OFFER_TTL_SEC * 1000);

        // 1. Re-verify order inside transaction
        const order = await Order.findById(orderId, null, { session }).lean();
        if (!order || order.status !== ORDER_STATUS.READY || order.assignedRiderId || order.activeOfferId) {
          throw new TransactionAbort('ORDER_NOT_DISPATCHABLE');
        }

        // 2. Atomically reserve one slot on the rider if activeOrders + reservedSlots < capacity
        const reservedRider = await Rider.findOneAndUpdate(
          {
            _id: riderId,
            status: RIDER_STATUS.ACTIVE,
            $expr: { $lt: [{ $add: ['$activeOrders', '$reservedSlots'] }, '$capacity'] },
          },
          { $inc: { reservedSlots: 1, 'stats.offered': 1 } },
          { new: true, session },
        ).lean();

        if (!reservedRider) {
          throw new TransactionAbort('RIDER_CAPACITY_RACE');
        }

        // 3. Create the offer (partial unique index guarantees at most 1 PENDING offer per order)
        const [offer] = await Offer.create(
          [
            {
              orderId: order._id,
              riderId: reservedRider._id,
              status: OFFER_STATUS.PENDING,
              attempt,
              expiresAt,
              explanation,
            },
          ],
          { session },
        );

        // 4. Atomically bind activeOfferId on the order
        const updatedOrder = await Order.findOneAndUpdate(
          {
            _id: order._id,
            status: ORDER_STATUS.READY,
            assignedRiderId: null,
            activeOfferId: null,
          },
          {
            $set: {
              activeOfferId: offer._id,
              'dispatch.lastAttemptAt': now,
            },
            $inc: { 'dispatch.attempts': 1 },
            $addToSet: { triedRiderIds: reservedRider._id },
          },
          { new: true, session },
        ).lean();

        if (!updatedOrder) {
          throw new TransactionAbort('ORDER_BOUND_CONCURRENTLY');
        }

        await orderRepository.appendEvent(
          {
            orderId: order._id,
            type: 'OFFER_CREATED',
            actor: { id: 'dispatch', role: 'SYSTEM' },
            data: { offerId: String(offer._id), riderId: String(reservedRider._id), expiresAt, explanation },
            at: now,
          },
          session,
        );

        const ob = await recordOutbox(session, {
          type: OUTBOX_EVENTS.OFFER_CREATED,
          aggregateType: 'Offer',
          aggregateId: offer._id,
          payload: {
            offerId: String(offer._id),
            orderId: String(order._id),
            customerId: String(order.customerId),
            restaurantId: String(order.restaurantId),
            riderId: String(reservedRider._id),
            expiresAt: expiresAt.toISOString(),
            explanation,
          },
        });

        return { created: true, offer, outbox: ob };
      });
    } catch (err) {
      if (err instanceof TransactionAbort) {
        if (err.reason === 'RIDER_CAPACITY_RACE') {
          return { created: false, terminal: false, reason: err.reason };
        }
        return { created: false, terminal: true, reason: err.reason };
      }
      // Duplicate pending offer or write conflict -> treat as non-terminal / already dispatched
      if (err.code === 11000) {
        return { created: false, terminal: true, reason: 'OFFER_ALREADY_ACTIVE' };
      }
      throw err;
    }
  },

  async scheduleRetry(order, attempt, resetTried = false) {
    const retries = (order.dispatch?.retries || 0) + 1;
    if (retries > env.DISPATCH_MAX_RETRIES) {
      await runInTransaction(async (session) => {
        const res = await Order.updateOne(
          { _id: order._id, status: ORDER_STATUS.READY, assignedRiderId: null, 'dispatch.escalated': false },
          { $set: { 'dispatch.escalated': true } },
          { session },
        );
        if (res.modifiedCount > 0) {
          const ob = await recordOutbox(session, {
            type: OUTBOX_EVENTS.DISPATCH_ESCALATED,
            aggregateType: 'Order',
            aggregateId: order._id,
            payload: { orderId: String(order._id), retries },
          });
          publishSoon(ob);
        }
      });
      return { status: 'ESCALATED', retries };
    }

    const delayMs = computeRetryDelayMs(retries);
    const outbox = await runInTransaction(async (session) => {
      const update = {
        $inc: { 'dispatch.retries': 1 },
        $set: { 'dispatch.lastAttemptAt': new Date() },
      };
      if (resetTried) update.$set.triedRiderIds = [];
      await Order.updateOne({ _id: order._id, status: ORDER_STATUS.READY, assignedRiderId: null }, update, { session });
      return recordOutbox(session, {
        type: OUTBOX_EVENTS.DISPATCH_REQUESTED,
        aggregateType: 'Order',
        aggregateId: order._id,
        payload: { orderId: String(order._id), attempt: attempt + 1, delayMs },
      });
    });

    publishSoon(outbox);
    return { status: 'RETRY_SCHEDULED', delayMs, retries };
  },

  /**
   * Atomic offer acceptance inside a MongoDB transaction.
   * Rejects expired offers with HTTP 409 even if the expiry worker has not run yet.
   */
  async acceptOffer(actor, riderId, offerId) {
    if (actor.role !== ROLES.ADMIN && actor.id !== String(riderId)) {
      throw Errors.forbidden('You can only accept offers addressed to you.', 'NOT_RESOURCE_OWNER');
    }

    const { offer, order, outbox } = await runInTransaction(async (session) => {
      const now = new Date();
      const existingOffer = await Offer.findById(offerId, null, { session }).lean();
      if (!existingOffer) throw Errors.notFound('Offer');
      if (String(existingOffer.riderId) !== String(riderId)) {
        throw Errors.forbidden('This offer does not belong to you.', 'NOT_OFFER_OWNER');
      }
      if (existingOffer.status !== OFFER_STATUS.PENDING) {
        throw Errors.conflict('OFFER_NOT_PENDING', `Offer is already ${existingOffer.status}.`);
      }
      // Authoritative expiration check
      if (existingOffer.expiresAt <= now) {
        throw Errors.conflict('OFFER_EXPIRED', 'Offer has expired and can no longer be accepted.');
      }

      // 1. Transition offer PENDING -> ACCEPTED (conditional on not expired and not converted/released)
      const acceptedOffer = await Offer.findOneAndUpdate(
        {
          _id: offerId,
          riderId,
          status: OFFER_STATUS.PENDING,
          expiresAt: { $gt: now },
          reservationConvertedAt: null,
          reservationReleasedAt: null,
        },
        {
          $set: {
            status: OFFER_STATUS.ACCEPTED,
            respondedAt: now,
            reservationConvertedAt: now,
          },
        },
        { new: true, session },
      ).lean();

      if (!acceptedOffer) {
        throw Errors.conflict('OFFER_EXPIRED', 'Offer is no longer valid for acceptance.');
      }

      // 2. Convert reservedSlots -> activeOrders atomically, enforcing capacity
      const updatedRider = await Rider.findOneAndUpdate(
        {
          _id: riderId,
          status: RIDER_STATUS.ACTIVE,
          reservedSlots: { $gte: 1 },
          $expr: { $lte: [{ $add: ['$activeOrders', 1] }, '$capacity'] },
        },
        { $inc: { reservedSlots: -1, activeOrders: 1, 'stats.accepted': 1 } },
        { new: true, session },
      ).lean();

      if (!updatedRider) {
        throw Errors.conflict('RIDER_CAPACITY_EXCEEDED', 'Rider reservation missing or capacity exceeded.');
      }

      // 3. Assign rider to order (conditional on READY, unassigned, and matching activeOfferId)
      const updatedOrder = await Order.findOneAndUpdate(
        {
          _id: acceptedOffer.orderId,
          status: ORDER_STATUS.READY,
          assignedRiderId: null,
          activeOfferId: acceptedOffer._id,
        },
        {
          $set: {
            assignedRiderId: updatedRider._id,
            activeOfferId: null,
            assignedAt: now,
          },
          $inc: { version: 1 },
        },
        { new: true, session },
      ).lean();

      if (!updatedOrder) {
        throw Errors.conflict('ORDER_UNAVAILABLE', 'Order is no longer available for assignment.');
      }

      await orderRepository.appendEvent(
        {
          orderId: updatedOrder._id,
          type: 'RIDER_ASSIGNED',
          actor: { id: String(riderId), role: ROLES.RIDER },
          data: { offerId: String(acceptedOffer._id), riderId: String(riderId) },
          at: now,
        },
        session,
      );

      const ob = await recordOutbox(session, {
        type: OUTBOX_EVENTS.RIDER_ASSIGNED,
        aggregateType: 'Order',
        aggregateId: updatedOrder._id,
        payload: {
          orderId: String(updatedOrder._id),
          customerId: String(updatedOrder.customerId),
          restaurantId: String(updatedOrder.restaurantId),
          riderId: String(riderId),
          offerId: String(acceptedOffer._id),
          assignedAt: now.toISOString(),
        },
      });

      return { offer: acceptedOffer, order: updatedOrder, outbox: ob };
    });

    await addRiderOrder(riderId, order._id).catch(() => {});
    publishSoon(outbox);

    return {
      accepted: true,
      offer_id: String(offer._id),
      order_id: String(order._id),
      rider_id: String(riderId),
      assigned_at: order.assignedAt,
    };
  },

  async rejectOffer(actor, riderId, offerId) {
    if (actor.role !== ROLES.ADMIN && actor.id !== String(riderId)) {
      throw Errors.forbidden('You can only reject offers addressed to you.', 'NOT_RESOURCE_OWNER');
    }

    const result = await runInTransaction(async (session) => {
      const now = new Date();
      const existing = await Offer.findById(offerId, null, { session }).lean();
      if (!existing) throw Errors.notFound('Offer');
      if (String(existing.riderId) !== String(riderId)) {
        throw Errors.forbidden('This offer does not belong to you.', 'NOT_OFFER_OWNER');
      }

      const rejected = await Offer.findOneAndUpdate(
        {
          _id: offerId,
          riderId,
          status: OFFER_STATUS.PENDING,
          reservationReleasedAt: null,
          reservationConvertedAt: null,
        },
        { $set: { status: OFFER_STATUS.REJECTED, respondedAt: now, reservationReleasedAt: now } },
        { new: true, session },
      ).lean();

      if (!rejected) {
        throw Errors.conflict('OFFER_NOT_PENDING', `Offer is already ${existing.status}.`);
      }

      await Rider.updateOne(
        { _id: riderId, reservedSlots: { $gt: 0 } },
        { $inc: { reservedSlots: -1, 'stats.rejected': 1 } },
        { session },
      );

      await Order.updateOne(
        { _id: rejected.orderId, activeOfferId: rejected._id },
        { $set: { activeOfferId: null } },
        { session },
      );

      await orderRepository.appendEvent(
        {
          orderId: rejected.orderId,
          type: 'OFFER_REJECTED',
          actor: { id: String(riderId), role: ROLES.RIDER },
          data: { offerId: String(rejected._id), riderId: String(riderId) },
          at: now,
        },
        session,
      );

      const ob1 = await recordOutbox(session, {
        type: OUTBOX_EVENTS.OFFER_REJECTED,
        aggregateType: 'Offer',
        aggregateId: rejected._id,
        payload: { offerId: String(rejected._id), orderId: String(rejected.orderId), riderId: String(riderId) },
      });
      const ob2 = await recordOutbox(session, {
        type: OUTBOX_EVENTS.DISPATCH_REQUESTED,
        aggregateType: 'Order',
        aggregateId: rejected.orderId,
        payload: { orderId: String(rejected.orderId), attempt: rejected.attempt + 1, delayMs: 0 },
      });

      return { rejected, outbox: [ob1, ob2] };
    });

    publishSoon(result.outbox);
    return { rejected: true, offer_id: String(result.rejected._id), order_id: String(result.rejected.orderId) };
  },

  /**
   * Idempotent offer expiry. Safe under concurrent runs / duplicate BullMQ jobs:
   * `reservationReleasedAt: null` + `status: PENDING` guarantees capacity is released
   * at most once.
   */
  async expireOffer(offerId) {
    const result = await runInTransaction(async (session) => {
      const now = new Date();
      const expired = await Offer.findOneAndUpdate(
        {
          _id: offerId,
          status: OFFER_STATUS.PENDING,
          expiresAt: { $lte: now },
          reservationReleasedAt: null,
          reservationConvertedAt: null,
        },
        {
          $set: {
            status: OFFER_STATUS.EXPIRED,
            respondedAt: now,
            reservationReleasedAt: now,
          },
        },
        { new: true, session },
      ).lean();

      if (!expired) {
        return { expired: false };
      }

      await Rider.updateOne(
        { _id: expired.riderId, reservedSlots: { $gt: 0 } },
        { $inc: { reservedSlots: -1, 'stats.expired': 1 } },
        { session },
      );

      const order = await Order.findOneAndUpdate(
        { _id: expired.orderId, activeOfferId: expired._id },
        { $set: { activeOfferId: null } },
        { new: true, session },
      ).lean();

      await orderRepository.appendEvent(
        {
          orderId: expired.orderId,
          type: 'OFFER_EXPIRED',
          actor: { id: SYSTEM_ACTOR.id, role: SYSTEM_ACTOR.role },
          data: { offerId: String(expired._id), riderId: String(expired.riderId) },
          at: now,
        },
        session,
      );

      const outbox = [
        await recordOutbox(session, {
          type: OUTBOX_EVENTS.OFFER_EXPIRED,
          aggregateType: 'Offer',
          aggregateId: expired._id,
          payload: {
            offerId: String(expired._id),
            orderId: String(expired.orderId),
            customerId: order ? String(order.customerId) : null,
            riderId: String(expired.riderId),
          },
        }),
      ];

      if (order && order.status === ORDER_STATUS.READY && !order.assignedRiderId) {
        outbox.push(
          await recordOutbox(session, {
            type: OUTBOX_EVENTS.DISPATCH_REQUESTED,
            aggregateType: 'Order',
            aggregateId: expired.orderId,
            payload: { orderId: String(expired.orderId), attempt: expired.attempt + 1, delayMs: 0 },
          }),
        );
      }

      return { expired: true, offer: expired, outbox };
    });

    if (result.expired) {
      publishSoon(result.outbox);
    }
    return result;
  },
};
