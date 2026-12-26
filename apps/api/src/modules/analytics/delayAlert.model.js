import mongoose from 'mongoose';
import { DELAY_REASONS, RECOMMENDED_ACTIONS } from '#shared/constants/index.js';

const delayAlertSchema = new mongoose.Schema(
  {
    orderId: { type: mongoose.Schema.Types.ObjectId, required: true, ref: 'Order' },
    delayDetected: { type: Boolean, required: true },
    predictedDelayMinutes: { type: Number, required: true, min: 0 },
    reason: { type: String, enum: Object.values(DELAY_REASONS), required: true },
    confidence: { type: Number, required: true, min: 0, max: 1 },
    recommendedAction: { type: String, enum: Object.values(RECOMMENDED_ACTIONS), required: true },
    evidence: { type: mongoose.Schema.Types.Mixed, default: {} },
    evaluatedAt: { type: Date, default: () => new Date() },
  },
  { timestamps: true, versionKey: false },
);

delayAlertSchema.index({ orderId: 1 }, { unique: true });
delayAlertSchema.index({ delayDetected: 1, evaluatedAt: -1 });

export const DelayAlert = mongoose.models.DelayAlert || mongoose.model('DelayAlert', delayAlertSchema);
