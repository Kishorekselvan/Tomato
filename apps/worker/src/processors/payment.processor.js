import { logger } from '../../../api/src/config/logger.js';

export async function processPaymentJob(job) {
  const { type, payload } = job.data;
  logger.info({ type, orderId: payload?.orderId, eventId: payload?.eventId }, 'Processed payment downstream event');
  return { ok: true, type };
}
