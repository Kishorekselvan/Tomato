import mongoose from 'mongoose';
import { OFFER_STATUS } from '#shared/constants/index.js';

const { ObjectId } = mongoose.Schema.Types;

const candidateSchema = new mongoose.Schema(
  {
    riderId: String,
    distanceKm: Number,
    availableCapacity: Number,
    online: Boolean,
    eligible: Boolean,
    reason: String,
    score: Number,
    etaToPickupMinutes: Number,
  },
  { _id: false },
);

/**
 * A time-boxed delivery offer to one rider. Holds one reserved capacity slot on the
 * rider while PENDING. `expiresAt` is authoritative: acceptance after it is rejected
 * even if the expiry job has not run yet.
 */
const offerSchema = new mongoose.Schema(
  {
    orderId: { type: ObjectId, required: true, ref: 'Order' },
    riderId: { type: ObjectId, required: true, ref: 'Rider' },
    status: { type: String, enum: Object.values(OFFER_STATUS), default: OFFER_STATUS.PENDING },
    attempt: { type: Number, default: 1 },
    expiresAt: { type: Date, required: true },
    respondedAt: { type: Date, default: null },
    /** Set exactly once, in the same transaction that decrements rider.reservedSlots. */
    reservationReleasedAt: { type: Date, default: null },
    reservationConvertedAt: { type: Date, default: null },
    explanation: {
      strategy: String,
      rank: Number,
      distanceKm: Number,
      availableCapacity: Number,
      etaToPickupMinutes: Number,
      summary: String,
      candidates: { type: [candidateSchema], default: undefined },
    },
  },
  { timestamps: true, versionKey: false },
);

// At most ONE pending offer per order (no simultaneous active offers).
offerSchema.index(
  { orderId: 1 },
  { unique: true, name: 'uniq_pending_offer_per_order', partialFilterExpression: { status: OFFER_STATUS.PENDING } },
);
// At most ONE accepted offer per order (no double assignment).
offerSchema.index({ orderId: 1, createdAt: 1 }, { name: 'order_history' });
offerSchema.index(
  { orderId: 1, status: 1 },
  { unique: true, name: 'uniq_accepted_offer_per_order', partialFilterExpression: { status: OFFER_STATUS.ACCEPTED } },
);
offerSchema.index({ riderId: 1, status: 1, expiresAt: 1 });
offerSchema.index({ status: 1, expiresAt: 1 });

export const Offer = mongoose.models.Offer || mongoose.model('Offer', offerSchema);
