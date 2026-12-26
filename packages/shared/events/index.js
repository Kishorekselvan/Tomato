/**
 * Event catalogue.
 *  - OUTBOX_EVENTS are persisted in MongoDB (transactional outbox) and fanned out to BullMQ.
 *  - SOCKET_EVENTS are the realtime events emitted to Socket.IO rooms / SSE streams.
 */

export const OUTBOX_EVENTS = Object.freeze({
  ORDER_CREATED: 'ORDER_CREATED',
  ORDER_STATUS_CHANGED: 'ORDER_STATUS_CHANGED',
  PAYMENT_SUCCEEDED: 'PAYMENT_SUCCEEDED',
  PAYMENT_FAILED: 'PAYMENT_FAILED',
  DISPATCH_REQUESTED: 'DISPATCH_REQUESTED',
  OFFER_CREATED: 'OFFER_CREATED',
  OFFER_EXPIRED: 'OFFER_EXPIRED',
  OFFER_REJECTED: 'OFFER_REJECTED',
  OFFER_CANCELLED: 'OFFER_CANCELLED',
  RIDER_ASSIGNED: 'RIDER_ASSIGNED',
  DISPATCH_ESCALATED: 'DISPATCH_ESCALATED',
});

export const SOCKET_EVENTS = Object.freeze({
  ORDER_STATUS_UPDATED: 'order.status.updated',
  OFFER_CREATED: 'dispatch.offer.created',
  OFFER_EXPIRED: 'dispatch.offer.expired',
  RIDER_ASSIGNED: 'rider.assigned',
  RIDER_LOCATION_UPDATED: 'rider.location.updated',
  ETA_UPDATED: 'eta.updated',
  ORDER_DELAYED: 'order.delayed',
  ORDER_DELIVERED: 'order.delivered',
  DISPATCH_DECISION: 'dispatch.decision',
});

export const ROOMS = Object.freeze({
  order: (orderId) => `order:${orderId}`,
  rider: (riderId) => `rider:${riderId}`,
  restaurant: (restaurantId) => `restaurant:${restaurantId}`,
  OPS: 'ops',
});
