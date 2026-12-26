import { dispatchService } from '../../../api/src/modules/dispatch/dispatch.service.js';

export async function processDispatchJob(job) {
  const { orderId, payload, attempt } = job.data;
  const targetOrderId = orderId || payload?.orderId;
  const targetAttempt = attempt || payload?.attempt || 1;
  if (!targetOrderId) return { skipped: true, reason: 'NO_ORDER_ID' };
  return dispatchService.dispatchOrder(targetOrderId, targetAttempt);
}
