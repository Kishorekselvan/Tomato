import mongoose from 'mongoose';

const outboxSchema = new mongoose.Schema(
  {
    type: { type: String, required: true },
    aggregateType: { type: String, required: true },
    aggregateId: { type: String, required: true },
    payload: { type: mongoose.Schema.Types.Mixed, default: {} },
    status: { type: String, enum: ['PENDING', 'PUBLISHED', 'FAILED'], default: 'PENDING' },
    attempts: { type: Number, default: 0 },
    availableAt: { type: Date, default: () => new Date() },
    lockedUntil: { type: Date, default: null },
    lockedBy: { type: String, default: null },
    publishedAt: { type: Date, default: null },
    lastError: { type: String, default: null },
  },
  { timestamps: true, versionKey: false },
);

// Poller query: unpublished events ready for (re)delivery, in creation order.
outboxSchema.index({ status: 1, availableAt: 1, createdAt: 1 });
outboxSchema.index({ lockedBy: 1 });
outboxSchema.index({ aggregateId: 1, createdAt: 1 });
// Published events are kept for a week for auditing, then purged by MongoDB.
outboxSchema.index({ publishedAt: 1 }, { expireAfterSeconds: 7 * 24 * 3600, partialFilterExpression: { status: 'PUBLISHED' } });

export const OutboxEvent = mongoose.models.OutboxEvent || mongoose.model('OutboxEvent', outboxSchema);
