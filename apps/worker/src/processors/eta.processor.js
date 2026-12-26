import { etaService } from '../../../api/src/modules/tracking/eta.service.js';

export async function processEtaJob(job) {
  const { orderId, payload } = job.data;
  const targetOrderId = orderId || payload?.orderId;
  if (!targetOrderId) return { skipped: true };
  return etaService.recalculateForOrder(targetOrderId);
}
