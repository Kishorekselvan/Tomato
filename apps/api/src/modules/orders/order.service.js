import { ORDER_STATUS, ROLES } from '#shared/constants/index.js';
import { OUTBOX_EVENTS } from '#shared/events/index.js';
import { env } from '../../config/env.js';
import { runInTransaction } from '../../config/database.js';
import { Errors } from '../../shared/errors.js';
import { fingerprint } from '../../shared/hash.js';
import { recordOutbox, publishSoon } from '../../infrastructure/events/outbox.service.js';
import { restaurantRepository } from '../restaurants/restaurant.repository.js';
import { orderRepository } from './order.repository.js';
import { orderStateMachine } from './order.stateMachine.js';
import { presentOrder, presentOrderEvent } from './order.presenter.js';

function resolveItemsAndTotal(restaurant, requestedItems) {
  if (!requestedItems.length) {
    throw Errors.badRequest('EMPTY_ORDER', 'Order must contain at least one item.');
  }
  const menuById = new Map((restaurant.menu || []).map((m) => [String(m._id), m]));
  const menuByName = new Map((restaurant.menu || []).map((m) => [m.name.toLowerCase(), m]));

  const resolved = [];
  let total = 0;

  for (const item of requestedItems) {
    const matched = (item.menu_item_id && menuById.get(item.menu_item_id)) || menuByName.get(item.name?.toLowerCase());
    if (matched) {
      if (matched.available === false) {
        throw Errors.conflict('ITEM_UNAVAILABLE', `Menu item "${matched.name}" is currently unavailable.`);
      }
      resolved.push({
        menuItemId: String(matched._id),
        name: matched.name,
        price: matched.price,
        quantity: item.quantity,
      });
      total += matched.price * item.quantity;
    } else if (restaurant.acceptsOpenItems || (restaurant.menu || []).length === 0) {
      if (typeof item.price !== 'number' || item.price <= 0) {
        throw Errors.badRequest('ITEM_PRICE_REQUIRED', `Price is required for item "${item.name}".`);
      }
      resolved.push({
        menuItemId: item.menu_item_id || null,
        name: item.name,
        price: item.price,
        quantity: item.quantity,
      });
      total += item.price * item.quantity;
    } else {
      throw Errors.badRequest('UNKNOWN_MENU_ITEM', `Item "${item.name || item.menu_item_id}" is not on the restaurant menu.`);
    }
  }

  return { resolved, total: Math.round(total * 100) / 100 };
}

export const orderService = {
  async create(customerActor, body, idempotencyKey) {
    if (!idempotencyKey) {
      throw Errors.badRequest('IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key header is required.');
    }
    const normalizedPayload = {
      restaurant_id: body.restaurant_id,
      items: body.items,
      delivery_location: body.delivery_location,
    };
    const reqHash = fingerprint(normalizedPayload);

    if (idempotencyKey) {
      const existing = await orderRepository.findByIdempotencyKey(customerActor.id, idempotencyKey);
      if (existing) {
        if (existing.requestHash !== reqHash) {
          throw Errors.conflict(
            'IDEMPOTENCY_CONFLICT',
            'Idempotency-Key has already been used with a different request payload.',
          );
        }
        return { order: presentOrder(existing), created: false };
      }
    }

    const restaurant = await restaurantRepository.findById(body.restaurant_id);
    if (!restaurant) throw Errors.notFound('Restaurant');
    if (!restaurant.isOpen) throw Errors.conflict('RESTAURANT_CLOSED', 'Restaurant is currently closed.');

    const { resolved, total } = resolveItemsAndTotal(restaurant, body.items);
    const promisedDeliveryAt = new Date(Date.now() + env.DEFAULT_SLA_MIN * 60_000);

    try {
      const { order, outbox } = await runInTransaction(async (session) => {
        const doc = await orderRepository.create(
          {
            customerId: customerActor.id,
            restaurantId: restaurant._id,
            items: resolved,
            total,
            currency: env.PAYMENT_CURRENCY,
            status: ORDER_STATUS.PENDING_PAYMENT,
            idempotencyKey: idempotencyKey || undefined,
            requestHash: reqHash,
            pickupLocation: restaurant.location,
            deliveryLocation: body.delivery_location,
            prepMinutes: restaurant.avgPrepMinutes || 15,
            promisedDeliveryAt,
          },
          session,
        );

        await orderRepository.appendEvent(
          {
            orderId: doc._id,
            type: 'CREATED',
            from: null,
            to: ORDER_STATUS.PENDING_PAYMENT,
            actor: { id: customerActor.id, role: customerActor.role },
            data: { total },
          },
          session,
        );

        const ob = await recordOutbox(session, {
          type: OUTBOX_EVENTS.ORDER_CREATED,
          aggregateType: 'Order',
          aggregateId: doc._id,
          payload: {
            orderId: String(doc._id),
            customerId: customerActor.id,
            restaurantId: String(restaurant._id),
            total,
          },
        });

        return { order: doc, outbox: ob };
      });

      publishSoon(outbox);
      return { order: presentOrder(order), created: true };
    } catch (err) {
      // Concurrent duplicate request with same Idempotency-Key
      if (err.code === 11000 && idempotencyKey) {
        const existing = await orderRepository.findByIdempotencyKey(customerActor.id, idempotencyKey);
        if (existing) {
          if (existing.requestHash !== reqHash) {
            throw Errors.conflict(
              'IDEMPOTENCY_CONFLICT',
              'Idempotency-Key has already been used with a different request payload.',
            );
          }
          return { order: presentOrder(existing), created: false };
        }
      }
      throw err;
    }
  },

  async getById(actor, orderId) {
    const order = await orderRepository.findById(orderId);
    if (!order) throw Errors.notFound('Order');
    this.assertCanView(actor, order);
    return presentOrder(order);
  },

  async getTimeline(actor, orderId) {
    const order = await orderRepository.findById(orderId);
    if (!order) throw Errors.notFound('Order');
    this.assertCanView(actor, order);
    const events = await orderRepository.getTimeline(orderId);
    return { order_id: String(order._id), events: events.map(presentOrderEvent) };
  },

  assertCanView(actor, order) {
    if (actor.role === ROLES.ADMIN) return;
    if (actor.role === ROLES.CUSTOMER && String(order.customerId) === String(actor.id)) return;
    if (actor.role === ROLES.RESTAURANT && String(order.restaurantId) === String(actor.id)) return;
    if (actor.role === ROLES.RIDER && order.assignedRiderId && String(order.assignedRiderId) === String(actor.id)) return;
    throw Errors.forbidden('You are not authorized to view this order.', 'NOT_RESOURCE_OWNER');
  },

  async transitionStatus(actor, orderId, { status, reason }) {
    const updated = await orderStateMachine.transitionOrder({
      orderId,
      toStatus: status,
      actor,
      reason: reason || null,
    });
    return presentOrder(updated);
  },
};
