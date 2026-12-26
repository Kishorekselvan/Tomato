import { OUTBOX_EVENTS } from '#shared/events/index.js';
import { QUEUES } from '#shared/constants/index.js';

/**
 * Fan-out table: which BullMQ queue(s) receive each outbox event.
 * `delay(event)` returns an optional delay in ms (used for offer expiry and dispatch backoff).
 */
export const OUTBOX_ROUTES = Object.freeze({
  [OUTBOX_EVENTS.ORDER_CREATED]: [{ queue: QUEUES.NOTIFICATION }],
  [OUTBOX_EVENTS.ORDER_STATUS_CHANGED]: [{ queue: QUEUES.NOTIFICATION }, { queue: QUEUES.ETA }],
  [OUTBOX_EVENTS.PAYMENT_SUCCEEDED]: [{ queue: QUEUES.PAYMENT }],
  [OUTBOX_EVENTS.PAYMENT_FAILED]: [{ queue: QUEUES.PAYMENT }],
  [OUTBOX_EVENTS.DISPATCH_REQUESTED]: [
    { queue: QUEUES.DISPATCH, delay: (e) => Math.max(0, Number(e.payload?.delayMs || 0)) },
  ],
  [OUTBOX_EVENTS.OFFER_CREATED]: [
    { queue: QUEUES.NOTIFICATION },
    {
      queue: QUEUES.OFFER_EXPIRY,
      // Fire slightly after the authoritative expiresAt; the DB timestamp decides.
      delay: (e) => Math.max(0, new Date(e.payload.expiresAt).getTime() - Date.now() + 50),
    },
  ],
  [OUTBOX_EVENTS.OFFER_EXPIRED]: [{ queue: QUEUES.NOTIFICATION }],
  [OUTBOX_EVENTS.OFFER_REJECTED]: [{ queue: QUEUES.NOTIFICATION }],
  [OUTBOX_EVENTS.OFFER_CANCELLED]: [{ queue: QUEUES.NOTIFICATION }],
  [OUTBOX_EVENTS.RIDER_ASSIGNED]: [{ queue: QUEUES.NOTIFICATION }, { queue: QUEUES.ETA }],
  [OUTBOX_EVENTS.DISPATCH_ESCALATED]: [{ queue: QUEUES.NOTIFICATION }],
});
