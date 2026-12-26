import { senseService } from '../../../api/src/modules/analytics/sense.service.js';

export async function processDelayJob(job) {
  if (job.data?.orderId) {
    const { Order } = await import('../../../api/src/modules/orders/order.model.js');
    const order = await Order.findById(job.data.orderId).lean();
    if (!order) return { skipped: true };
    return senseService.evaluateOrder(order);
  }
  return senseService.scanActiveOrders();
}
