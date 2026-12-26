import { ORDER_STATUS, QUEUES } from '#shared/constants/index.js';
import { env } from '../../../api/src/config/env.js';
import { logger } from '../../../api/src/config/logger.js';
import { enqueue, jobId } from '../../../api/src/infrastructure/queue/queues.js';
import { pruneStaleRiders, reconcileRiderOrderIndex } from '../../../api/src/infrastructure/redis/geo.js';
import { offerRepository } from '../../../api/src/modules/dispatch/dispatch.repository.js';
import { dispatchService } from '../../../api/src/modules/dispatch/dispatch.service.js';
import { Order } from '../../../api/src/modules/orders/order.model.js';
import { orderRepository } from '../../../api/src/modules/orders/order.repository.js';
import { senseService } from '../../../api/src/modules/analytics/sense.service.js';
import { processOutboxTick } from '../processors/outbox.processor.js';

/**
 * Periodic recovery and intelligence loops with non-overlapping execution guards:
 *  - Outbox poller (ensures unpublished outbox events are delivered after any API crash)
 *  - Expired offer sweeper (fallback if a delayed BullMQ job was missed)
 *  - Ready order sweeper (re-enqueues unassigned READY orders + reconciles stale activeOfferId)
 *  - Rider-order Redis index reconciliation from authoritative MongoDB
 *  - Stale rider GEO pruner
 *  - Tomato Sense paginated delay detector
 */
export function startSchedulers() {
  const timers = [];
  const running = new Set();

  const guard = (name, fn) => async () => {
    if (running.has(name)) return;
    running.add(name);
    try {
      await fn();
    } catch (err) {
      logger.error({ err: err.message, scheduler: name }, 'Scheduler tick failed');
    } finally {
      running.delete(name);
    }
  };

  timers.push(setInterval(guard('outbox', processOutboxTick), env.OUTBOX_POLL_MS));

  timers.push(
    setInterval(
      guard('offer-expiry-sweep', async () => {
        const expired = await offerRepository.findExpiredPending(new Date(), 100);
        for (const o of expired) {
          await dispatchService.expireOffer(o._id);
        }
      }),
      3000,
    ),
  );

  timers.push(
    setInterval(
      guard('ready-order-sweep', async () => {
        const orders = await orderRepository.findReadyUnassigned(50);
        for (const o of orders) {
          const lastAttempt = o.dispatch?.lastAttemptAt ? new Date(o.dispatch.lastAttemptAt).getTime() : 0;
          if (Date.now() - lastAttempt > 5000 && !o.dispatch?.escalated) {
            await enqueue(
              QUEUES.DISPATCH,
              'DISPATCH_SWEEP',
              { orderId: String(o._id), attempt: (o.dispatch?.attempts || 0) + 1 },
              { jobId: jobId('sweep', o._id, Math.floor(Date.now() / 5000)) },
            );
          }
        }
      }),
      5000,
    ),
  );

  timers.push(
    setInterval(
      guard('rider-order-index-reconcile', async () => {
        const active = await Order.find(
          { status: { $in: [ORDER_STATUS.READY, ORDER_STATUS.PICKED_UP] }, assignedRiderId: { $ne: null } },
          { _id: 1, assignedRiderId: 1 },
        ).lean();
        const byRider = new Map();
        for (const o of active) {
          const rid = String(o.assignedRiderId);
          if (!byRider.has(rid)) byRider.set(rid, []);
          byRider.get(rid).push(String(o._id));
        }
        await reconcileRiderOrderIndex(byRider);
      }),
      30_000,
    ),
  );

  timers.push(
    setInterval(
      guard('stale-rider-prune', () => pruneStaleRiders(env.RIDER_OFFLINE_AFTER_SEC * 10)),
      60_000,
    ),
  );

  timers.push(
    setInterval(
      guard('tomato-sense-delay-scan', () => senseService.scanActiveOrders()),
      env.DELAY_SCAN_INTERVAL_SEC * 1000,
    ),
  );

  return () => {
    for (const t of timers) clearInterval(t);
  };
}
