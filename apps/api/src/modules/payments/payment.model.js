import mongoose from 'mongoose';
import { PAYMENT_STATUS } from '#shared/constants/index.js';

const paymentSchema = new mongoose.Schema(
  {
    orderId: { type: mongoose.Schema.Types.ObjectId, required: true, ref: 'Order' },
    eventId: { type: String, required: true },
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, default: 'INR' },
    status: { type: String, enum: Object.values(PAYMENT_STATUS), required: true },
    processedAt: { type: Date, default: () => new Date() },
  },
  { timestamps: true, versionKey: false },
);

// Deduplicate webhook events by event ID.
paymentSchema.index({ eventId: 1 }, { unique: true, name: 'uniq_payment_event_id' });
// At most one succeeded payment per order.
paymentSchema.index(
  { orderId: 1 },
  { unique: true, name: 'uniq_succeeded_payment_order', partialFilterExpression: { status: PAYMENT_STATUS.SUCCEEDED } },
);

export const Payment = mongoose.models.Payment || mongoose.model('Payment', paymentSchema);
