/**
 * Shared domain constants used by the API, the worker and the scripts.
 */

export const ROLES = Object.freeze({
  CUSTOMER: 'CUSTOMER',
  RESTAURANT: 'RESTAURANT',
  RIDER: 'RIDER',
  ADMIN: 'ADMIN',
});

/** Pseudo-actor used for transitions triggered by verified system events (payments, dispatch). */
export const SYSTEM_ACTOR = Object.freeze({ id: 'system', role: 'SYSTEM' });

export const ORDER_STATUS = Object.freeze({
  PENDING_PAYMENT: 'PENDING_PAYMENT',
  PLACED: 'PLACED',
  ACCEPTED: 'ACCEPTED',
  READY: 'READY',
  PICKED_UP: 'PICKED_UP',
  DELIVERED: 'DELIVERED',
  CANCELLED: 'CANCELLED',
});

/** Orders in these states still need operational attention. */
export const ACTIVE_ORDER_STATUSES = Object.freeze([
  ORDER_STATUS.PLACED,
  ORDER_STATUS.ACCEPTED,
  ORDER_STATUS.READY,
  ORDER_STATUS.PICKED_UP,
]);

export const OFFER_STATUS = Object.freeze({
  PENDING: 'PENDING',
  ACCEPTED: 'ACCEPTED',
  REJECTED: 'REJECTED',
  EXPIRED: 'EXPIRED',
  CANCELLED: 'CANCELLED',
});

export const RIDER_STATUS = Object.freeze({
  ACTIVE: 'ACTIVE',
  BLOCKED: 'BLOCKED',
});

export const PAYMENT_STATUS = Object.freeze({
  SUCCEEDED: 'SUCCEEDED',
  FAILED: 'FAILED',
});

export const QUEUES = Object.freeze({
  DISPATCH: 'dispatch',
  OFFER_EXPIRY: 'offer-expiry',
  PAYMENT: 'payment',
  NOTIFICATION: 'notification',
  ETA: 'eta',
  DELAY: 'delay-detection',
  DEAD_LETTER: 'dead-letter',
});

export const DELAY_REASONS = Object.freeze({
  RESTAURANT_PREPARATION_DELAY: 'RESTAURANT_PREPARATION_DELAY',
  RIDER_STATIONARY: 'RIDER_STATIONARY',
  TRAFFIC_DELAY: 'TRAFFIC_DELAY',
  LONG_DISTANCE: 'LONG_DISTANCE',
  RIDER_DISCONNECTED: 'RIDER_DISCONNECTED',
  DISPATCH_DELAY: 'DISPATCH_DELAY',
  UNKNOWN: 'UNKNOWN',
});

export const RECOMMENDED_ACTIONS = Object.freeze({
  NONE: 'NONE',
  ALERT_OPERATIONS: 'ALERT_OPERATIONS',
  REASSIGN_RIDER: 'REASSIGN_RIDER',
  NOTIFY_RESTAURANT: 'NOTIFY_RESTAURANT',
  NOTIFY_CUSTOMER: 'NOTIFY_CUSTOMER',
});

export const REDIS_KEYS = Object.freeze({
  RIDER_GEO: 'tomato:riders:geo',
  RIDER_PRESENCE: 'tomato:riders:presence',
  riderLocation: (riderId) => `tomato:rider:${riderId}:loc`,
  riderTrail: (riderId) => `tomato:rider:${riderId}:trail`,
  riderOrders: (riderId) => `tomato:rider:${riderId}:orders`,
  orderEta: (orderId) => `tomato:order:${orderId}:eta`,
  REALTIME_CHANNEL: 'tomato:realtime',
});
