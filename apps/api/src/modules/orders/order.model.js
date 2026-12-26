import mongoose from 'mongoose';
import { ORDER_STATUS } from '#shared/constants/index.js';

const { ObjectId } = mongoose.Schema.Types;

const pointSchema = new mongoose.Schema({ lat: Number, lng: Number }, { _id: false });

const itemSchema = new mongoose.Schema(
  {
    menuItemId: { type: String, default: null },
    name: { type: String, required: true },
    price: { type: Number, required: true, min: 0 },
    quantity: { type: Number, required: true, min: 1 },
  },
  { _id: false },
);

const orderSchema = new mongoose.Schema(
  {
    customerId: { type: ObjectId, required: true, ref: 'Customer' },
    restaurantId: { type: ObjectId, required: true, ref: 'Restaurant' },
    items: { type: [itemSchema], default: [] },
    total: { type: Number, required: true, min: 0 },
    currency: { type: String, default: 'INR' },
    status: { type: String, enum: Object.values(ORDER_STATUS), default: ORDER_STATUS.PENDING_PAYMENT },
    version: { type: Number, default: 0 },

    idempotencyKey: { type: String, default: undefined },
    requestHash: { type: String, default: undefined },

    pickupLocation: { type: pointSchema, required: true },
    deliveryLocation: { type: pointSchema, required: true },
    prepMinutes: { type: Number, default: 15 },

    // Dispatch state (guarded by conditional updates inside transactions)
    assignedRiderId: { type: ObjectId, default: null, ref: 'Rider' },
    activeOfferId: { type: ObjectId, default: null, ref: 'Offer' },
    /** Set exactly once, in the transaction that releases the assigned rider's active slot. */
    capacityReleasedAt: { type: Date, default: null },
    triedRiderIds: { type: [ObjectId], default: [] },
    dispatch: {
      attempts: { type: Number, default: 0 },
      retries: { type: Number, default: 0 },
      requestedAt: { type: Date, default: null },
      lastAttemptAt: { type: Date, default: null },
      escalated: { type: Boolean, default: false },
    },

    // Lifecycle timestamps
    placedAt: Date,
    acceptedAt: Date,
    readyAt: Date,
    assignedAt: Date,
    pickedUpAt: Date,
    deliveredAt: Date,
    cancelledAt: Date,
    cancelReason: String,
    promisedDeliveryAt: Date,

    paymentId: { type: ObjectId, default: null },

    eta: {
      minutes: { type: Number, default: null },
      rawMinutes: { type: Number, default: null },
      distanceKm: { type: Number, default: null },
      straightLineKm: { type: Number, default: null },
      driftMinutes: { type: Number, default: null },
      // Monotonic ordering of ETA writes: (phaseRank, sourceTs) must never go backwards.
      phaseRank: { type: Number, default: null },
      sourceTs: { type: Number, default: null },
      phase: { type: String, default: null },
      method: { type: String, default: null },
      updatedAt: { type: Date, default: null },
    },
  },
  { timestamps: true, versionKey: false },
);

// Idempotent order creation: one order per (customer, Idempotency-Key).
orderSchema.index(
  { customerId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } },
);
orderSchema.index({ customerId: 1, createdAt: -1 });
orderSchema.index({ restaurantId: 1, status: 1, createdAt: -1 });
orderSchema.index({ assignedRiderId: 1, status: 1 });
orderSchema.index({ status: 1, updatedAt: 1 });
// Tomato Sense cursor-paginated scans over active orders.
orderSchema.index({ status: 1, _id: 1 });
// Dispatch sweeper: READY orders without rider/offer.
orderSchema.index({ status: 1, assignedRiderId: 1, activeOfferId: 1, readyAt: 1 });

export const Order = mongoose.models.Order || mongoose.model('Order', orderSchema);
