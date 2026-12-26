import { dispatchService } from '../../../api/src/modules/dispatch/dispatch.service.js';

export async function processOfferExpiryJob(job) {
  const { offerId, payload } = job.data;
  const targetOfferId = offerId || payload?.offerId;
  if (!targetOfferId) return { skipped: true, reason: 'NO_OFFER_ID' };
  return dispatchService.expireOffer(targetOfferId);
}
