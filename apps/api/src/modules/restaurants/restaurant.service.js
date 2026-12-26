import { ROLES } from '#shared/constants/index.js';
import { Errors } from '../../shared/errors.js';
import { restaurantRepository } from './restaurant.repository.js';
import { Order } from '../orders/order.model.js';
import { presentOrder } from '../orders/order.presenter.js';

export function presentRestaurant(r) {
  return {
    id: String(r._id),
    name: r.name,
    location: r.location,
    address: r.address ?? null,
    avg_prep_minutes: r.avgPrepMinutes,
    is_open: r.isOpen,
    menu: (r.menu || []).map((m) => ({ id: String(m._id), name: m.name, price: m.price, available: m.available })),
  };
}

export const restaurantService = {
  async list(query) {
    return (await restaurantRepository.list(query)).map(presentRestaurant);
  },
  async get(id) {
    const r = await restaurantRepository.findById(id);
    if (!r) throw Errors.notFound('Restaurant');
    return presentRestaurant(r);
  },
  async update(actor, id, patch) {
    if (actor.role !== ROLES.ADMIN && actor.id !== id) throw Errors.forbidden('Not your restaurant.', 'NOT_RESOURCE_OWNER');
    const r = await restaurantRepository.updateById(id, patch);
    if (!r) throw Errors.notFound('Restaurant');
    return presentRestaurant(r);
  },
  async listOrders(actor, id, { status, limit = 50 }) {
    if (actor.role !== ROLES.ADMIN && actor.id !== id) throw Errors.forbidden('Not your restaurant.', 'NOT_RESOURCE_OWNER');
    const filter = { restaurantId: id };
    if (status) filter.status = status;
    const orders = await Order.find(filter).sort({ createdAt: -1 }).limit(limit).lean();
    return { orders: orders.map(presentOrder) };
  },
};
