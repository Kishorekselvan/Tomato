import mongoose from 'mongoose';
import { RIDER_STATUS } from '#shared/constants/index.js';

/**
 * Rider profile + capacity ledger.
 *
 * Invariant (enforced with conditional atomic updates inside transactions):
 *     0 <= activeOrders + reservedSlots <= capacity
 * reservedSlots counts pending offers; activeOrders counts accepted, undelivered orders.
 */
const riderSchema = new mongoose.Schema(
  {
    _id: { type: mongoose.Schema.Types.ObjectId, required: true }, // same as User._id
    name: { type: String, required: true },
    status: { type: String, enum: Object.values(RIDER_STATUS), default: RIDER_STATUS.ACTIVE },
    capacity: { type: Number, required: true, min: 1, max: 10, default: 2 },
    activeOrders: { type: Number, default: 0, min: 0 },
    reservedSlots: { type: Number, default: 0, min: 0 },
    reliability: { type: Number, default: 1, min: 0, max: 1 },
    stats: {
      offered: { type: Number, default: 0 },
      accepted: { type: Number, default: 0 },
      rejected: { type: Number, default: 0 },
      expired: { type: Number, default: 0 },
      delivered: { type: Number, default: 0 },
    },
    lastKnownLocation: {
      lat: Number,
      lng: Number,
      at: Date,
      ts: Number,
    },
  },
  { timestamps: true, versionKey: false },
);

riderSchema.index({ status: 1 });

export const Rider = mongoose.models.Rider || mongoose.model('Rider', riderSchema);

/** Mongo filter fragment: rider has at least one free slot. */
export const HAS_FREE_SLOT = { $expr: { $lt: [{ $add: ['$activeOrders', '$reservedSlots'] }, '$capacity'] } };
