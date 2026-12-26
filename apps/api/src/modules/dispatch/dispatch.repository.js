import { OFFER_STATUS } from '#shared/constants/index.js';
import { Offer } from './offer.model.js';

export const offerRepository = {
  findById: (id, session) => Offer.findById(id, null, { session }).lean(),
  findExpiredPending: (now = new Date(), limit = 200) =>
    Offer.find({ status: OFFER_STATUS.PENDING, expiresAt: { $lte: now } }).limit(limit).lean(),
  listRecentDecisions: (limit = 50) =>
    Offer.find({ explanation: { $exists: true } }).sort({ createdAt: -1 }).limit(limit).lean(),
};
