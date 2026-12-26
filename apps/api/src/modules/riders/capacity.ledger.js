import mongoose from 'mongoose';
import { OFFER_STATUS, ORDER_STATUS } from '#shared/constants/index.js';
import { runInTransaction } from '../../config/database.js';
import { logger } from '../../config/logger.js';
import { AppError } from '../../shared/errors.js';
import { Rider } from './rider.model.js';

/**
 * Centralised rider capacity ledger.
 *
 * Invariant (enforced by conditional atomic updates inside MongoDB transactions):
 *     0 <= activeOrders + reservedSlots <= capacity
 *
 * Every mutation that is *expected* to change exactly one rider document checks the
 * write result. Anything other than exactly one modified rider throws a
 * CapacityInvariantViolation. That aborts the surrounding transaction, so an offer can
 * never be marked EXPIRED/REJECTED (or an order DELIVERED) while the ledger stays wrong.
 */
export class CapacityInvariantViolation extends AppError {
  constructor(operation, riderId, details = {}) {
    super(500, 'CAPACITY_INVARIANT_VIOLATION', `Rider capacity ledger invariant violated during ${operation}.`, {
      operation,
      riderId: String(riderId),
      ...details,
    });
    this.name = 'CapacityInvariantViolation';
  }
}

function requireSession(session, op) {
  if (!session) throw new Error(`${op} must run inside a MongoDB transaction session`);
}

function assertExactlyOne(result, operation, riderId) {
  if (result.modifiedCount !== 1) {
    logger.error({ operation, riderId: String(riderId), matched: result.matchedCount }, 'Capacity invariant violation');
    throw new CapacityInvariantViolation(operation, riderId, { matched: result.matchedCount, modified: result.modifiedCount });
  }
}

export const capacityLedger = {
  /**
   * Reserves one slot iff activeOrders + reservedSlots < capacity and the rider is ACTIVE.
   * Returns the updated rider, or null when the rider has no free capacity (this is a
   * normal race outcome, not an invariant violation).
   */
  async reserveRiderSlot(session, riderId) {
    requireSession(session, 'reserveRiderSlot');
    return Rider.findOneAndUpdate(
      {
        _id: riderId,
        status: 'ACTIVE',
        $expr: { $lt: [{ $add: ['$activeOrders', '$reservedSlots'] }, '$capacity'] },
      },
      { $inc: { reservedSlots: 1, 'stats.offered': 1 } },
      { new: true, session },
    ).lean();
  },

  /** Converts one reserved slot into an active order (offer acceptance). */
  async convertReservationToActive(session, riderId) {
    requireSession(session, 'convertReservationToActive');
    const res = await Rider.updateOne(
      {
        _id: riderId,
        reservedSlots: { $gte: 1 },
        $expr: { $lte: [{ $add: ['$activeOrders', '$reservedSlots'] }, '$capacity'] },
      },
      { $inc: { reservedSlots: -1, activeOrders: 1, 'stats.accepted': 1 } },
      { session },
    );
    assertExactlyOne(res, 'convertReservationToActive', riderId);
  },

  /** Releases one reserved slot (offer rejected / expired / cancelled). */
  async releaseReservation(session, riderId, reason) {
    requireSession(session, 'releaseReservation');
    const statKey = { REJECTED: 'stats.rejected', EXPIRED: 'stats.expired' }[reason];
    const inc = { reservedSlots: -1 };
    if (statKey) inc[statKey] = 1;
    const res = await Rider.updateOne({ _id: riderId, reservedSlots: { $gte: 1 } }, { $inc: inc }, { session });
    assertExactlyOne(res, `releaseReservation:${reason}`, riderId);
  },

  /** Releases one active slot (order delivered or cancelled after assignment). */
  async releaseActiveAssignment(session, riderId, { delivered = false } = {}) {
    requireSession(session, 'releaseActiveAssignment');
    const inc = { activeOrders: -1 };
    if (delivered) inc['stats.delivered'] = 1;
    const res = await Rider.updateOne({ _id: riderId, activeOrders: { $gte: 1 } }, { $inc: inc }, { session });
    assertExactlyOne(res, delivered ? 'releaseActiveAssignment:delivered' : 'releaseActiveAssignment:cancelled', riderId);
  },

  /**
   * Recomputes a rider's counters from the authoritative documents:
   *   activeOrders  = orders assigned to the rider in READY/PICKED_UP whose slot was not released
   *   reservedSlots = PENDING offers whose reservation was neither converted nor released
   * Runs in a snapshot transaction. A concurrent ledger mutation conflicts on the rider
   * document, so the reconciliation is retried instead of overwriting fresh state.
   */
  async reconcileRiderCapacity(riderId, { fix = true } = {}) {
    const Order = mongoose.model('Order');
    const Offer = mongoose.model('Offer');
    return runInTransaction(async (session) => {
      const rider = await Rider.findById(riderId, null, { session }).lean();
      if (!rider) return null;
      const [activeOrders, reservedSlots] = await Promise.all([
        Order.countDocuments(
          {
            assignedRiderId: rider._id,
            status: { $in: [ORDER_STATUS.READY, ORDER_STATUS.PICKED_UP] },
            capacityReleasedAt: null,
          },
          { session },
        ),
        Offer.countDocuments(
          {
            riderId: rider._id,
            status: OFFER_STATUS.PENDING,
            reservationReleasedAt: null,
            reservationConvertedAt: null,
          },
          { session },
        ),
      ]);
      const drift = rider.activeOrders !== activeOrders || rider.reservedSlots !== reservedSlots;
      if (drift && fix) {
        await Rider.updateOne({ _id: rider._id }, { $set: { activeOrders, reservedSlots } }, { session });
        logger.warn(
          { riderId: String(rider._id), before: { a: rider.activeOrders, r: rider.reservedSlots }, after: { a: activeOrders, r: reservedSlots } },
          'Rider capacity reconciled',
        );
      }
      return {
        riderId: String(rider._id),
        drift,
        before: { activeOrders: rider.activeOrders, reservedSlots: rider.reservedSlots },
        expected: { activeOrders, reservedSlots },
        capacity: rider.capacity,
      };
    });
  },

  /** Reconciles riders whose counters are non-zero or who have open work. */
  async reconcileAll({ fix = true, limit = 1000 } = {}) {
    const riders = await Rider.find(
      { $or: [{ activeOrders: { $ne: 0 } }, { reservedSlots: { $ne: 0 } }] },
      { _id: 1 },
    )
      .limit(limit)
      .lean();
    const Offer = mongoose.model('Offer');
    const Order = mongoose.model('Order');
    // Also include riders whose counters are zero but still own open work (drift the other way).
    const [offerRiders, orderRiders] = await Promise.all([
      Offer.distinct('riderId', { status: OFFER_STATUS.PENDING }),
      Order.distinct('assignedRiderId', { status: { $in: [ORDER_STATUS.READY, ORDER_STATUS.PICKED_UP] }, capacityReleasedAt: null }),
    ]);
    const ids = new Set([...riders.map((r) => String(r._id)), ...offerRiders.map(String), ...orderRiders.filter(Boolean).map(String)]);
    const results = [];
    for (const id of ids) {
      results.push(await this.reconcileRiderCapacity(id, { fix }));
    }
    return results.filter(Boolean);
  },
};
