import { OUTBOX_EVENTS, ROOMS, SOCKET_EVENTS } from '#shared/events/index.js';
import { ORDER_STATUS } from '#shared/constants/index.js';
import { addRiderOrder, removeRiderOrder } from '../../../api/src/infrastructure/redis/geo.js';
import { publishRealtime } from '../../../api/src/infrastructure/realtime/publisher.js';

export async function processNotificationJob(job) {
  const { type, payload = {} } = job.data;
  const orderRoom = payload.orderId ? ROOMS.order(payload.orderId) : null;

  switch (type) {
    case OUTBOX_EVENTS.ORDER_CREATED: {
      const rooms = [orderRoom, ROOMS.OPS].filter(Boolean);
      if (payload.restaurantId) rooms.push(ROOMS.restaurant(payload.restaurantId));
      await publishRealtime(rooms, SOCKET_EVENTS.ORDER_STATUS_UPDATED, {
        orderId: payload.orderId,
        from: null,
        to: ORDER_STATUS.PENDING_PAYMENT,
        total: payload.total ?? null,
      });
      break;
    }

    case OUTBOX_EVENTS.ORDER_STATUS_CHANGED: {
      if ((payload.to === ORDER_STATUS.DELIVERED || payload.to === ORDER_STATUS.CANCELLED) && payload.riderId && payload.orderId) {
        await removeRiderOrder(payload.riderId, payload.orderId).catch(() => {});
      }
      const rooms = [orderRoom, ROOMS.OPS].filter(Boolean);
      if (payload.restaurantId) rooms.push(ROOMS.restaurant(payload.restaurantId));
      await publishRealtime(rooms, SOCKET_EVENTS.ORDER_STATUS_UPDATED, {
        orderId: payload.orderId,
        from: payload.from,
        to: payload.to,
        version: payload.version ?? null,
        reason: payload.reason ?? null,
      });
      if (payload.to === ORDER_STATUS.DELIVERED) {
        await publishRealtime(rooms, SOCKET_EVENTS.ORDER_DELIVERED, {
          orderId: payload.orderId,
          version: payload.version ?? null,
        });
      }
      break;
    }

    case OUTBOX_EVENTS.OFFER_CREATED: {
      const rooms = [ROOMS.OPS];
      if (payload.riderId) rooms.push(ROOMS.rider(payload.riderId));
      if (orderRoom) rooms.push(orderRoom);
      await publishRealtime(rooms, SOCKET_EVENTS.OFFER_CREATED, {
        offerId: payload.offerId,
        orderId: payload.orderId,
        riderId: payload.riderId,
        expiresAt: payload.expiresAt,
      });
      if (payload.explanation) {
        await publishRealtime(ROOMS.OPS, SOCKET_EVENTS.DISPATCH_DECISION, {
          offerId: payload.offerId,
          orderId: payload.orderId,
          riderId: payload.riderId,
          explanation: payload.explanation,
        });
      }
      break;
    }

    case OUTBOX_EVENTS.OFFER_REJECTED: {
      const rooms = [ROOMS.OPS];
      if (payload.riderId) rooms.push(ROOMS.rider(payload.riderId));
      if (orderRoom) rooms.push(orderRoom);
      await publishRealtime(rooms, 'dispatch.offer.rejected', {
        offerId: payload.offerId,
        orderId: payload.orderId,
        riderId: payload.riderId,
      });
      break;
    }

    case OUTBOX_EVENTS.OFFER_EXPIRED: {
      const rooms = [ROOMS.OPS];
      if (payload.riderId) rooms.push(ROOMS.rider(payload.riderId));
      if (orderRoom) rooms.push(orderRoom);
      await publishRealtime(rooms, SOCKET_EVENTS.OFFER_EXPIRED, {
        offerId: payload.offerId,
        orderId: payload.orderId,
        riderId: payload.riderId,
      });
      break;
    }

    case OUTBOX_EVENTS.OFFER_CANCELLED: {
      const rooms = [ROOMS.OPS];
      if (payload.riderId) rooms.push(ROOMS.rider(payload.riderId));
      if (orderRoom) rooms.push(orderRoom);
      await publishRealtime(rooms, 'dispatch.offer.cancelled', {
        offerId: payload.offerId,
        orderId: payload.orderId,
        riderId: payload.riderId,
      });
      break;
    }

    case OUTBOX_EVENTS.RIDER_ASSIGNED: {
      if (payload.riderId && payload.orderId) {
        await addRiderOrder(payload.riderId, payload.orderId).catch(() => {});
      }
      const rooms = [ROOMS.OPS];
      if (orderRoom) rooms.push(orderRoom);
      if (payload.riderId) rooms.push(ROOMS.rider(payload.riderId));
      await publishRealtime(rooms, SOCKET_EVENTS.RIDER_ASSIGNED, {
        orderId: payload.orderId,
        riderId: payload.riderId,
        offerId: payload.offerId,
        assignedAt: payload.assignedAt,
      });
      break;
    }

    case OUTBOX_EVENTS.DISPATCH_ESCALATED: {
      const rooms = [ROOMS.OPS, orderRoom].filter(Boolean);
      if (payload.restaurantId) rooms.push(ROOMS.restaurant(payload.restaurantId));
      await publishRealtime(rooms, 'dispatch.escalated', {
        orderId: payload.orderId,
        retries: payload.retries ?? null,
      });
      break;
    }

    default:
      throw new Error(`Unhandled notification outbox event type: ${type}`);
  }

  return { notified: true, type };
}
