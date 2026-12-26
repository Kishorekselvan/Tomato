import { Order } from './order.model.js';
import { OrderEvent } from './orderEvent.model.js';

export const orderRepository = {
  findById: (id, session) => Order.findById(id, null, { session }).lean(),
  findByIdempotencyKey: (customerId, idempotencyKey) =>
    Order.findOne({ customerId, idempotencyKey }).lean(),
  create: (doc, session) => Order.create([doc], { session }).then(([o]) => o),
  appendEvent: (doc, session) => OrderEvent.create([doc], { session }).then(([e]) => e),
  getTimeline: (orderId) => OrderEvent.find({ orderId }).sort({ at: 1 }).lean(),

  /**
   * Conditional state update inside a transaction. Only succeeds if the order is still
   * in `fromStatus` (and optionally matches `extraFilter`).
   */
  transitionAtomic: (orderId, fromStatus, { $set = {}, $unset, $inc = {} }, session, extraFilter = {}) => {
    const update = { $set, $inc: { version: 1, ...$inc } };
    if ($unset) update.$unset = $unset;
    return Order.findOneAndUpdate(
      { _id: orderId, status: fromStatus, ...extraFilter },
      update,
      { new: true, session },
    ).lean();
  },

  findReadyUnassigned: (limit = 100) =>
    Order.find({
      status: 'READY',
      assignedRiderId: null,
      activeOfferId: null,
    })
      .sort({ readyAt: 1 })
      .limit(limit)
      .lean(),
};
