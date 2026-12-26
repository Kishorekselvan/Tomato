import mongoose from 'mongoose';

/**
 * Immutable, append-only audit log of everything that happened to an order.
 * Updates and deletes are rejected at the model layer.
 */
const orderEventSchema = new mongoose.Schema(
  {
    orderId: { type: mongoose.Schema.Types.ObjectId, required: true },
    type: { type: String, required: true }, // CREATED, STATUS_CHANGED, OFFER_CREATED, RIDER_ASSIGNED, ...
    from: { type: String, default: null },
    to: { type: String, default: null },
    actor: {
      id: { type: String, required: true },
      role: { type: String, required: true },
    },
    reason: { type: String, default: null },
    data: { type: mongoose.Schema.Types.Mixed, default: undefined },
    at: { type: Date, default: () => new Date() },
  },
  { versionKey: false },
);

orderEventSchema.index({ orderId: 1, at: 1 });

const immutable = function rejectMutation() {
  throw new Error('OrderEvent documents are immutable');
};
['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'deleteOne', 'deleteMany', 'findOneAndDelete'].forEach((op) =>
  orderEventSchema.pre(op, immutable),
);

export const OrderEvent = mongoose.models.OrderEvent || mongoose.model('OrderEvent', orderEventSchema);
