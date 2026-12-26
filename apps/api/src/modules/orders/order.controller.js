import { orderService } from './order.service.js';

export const orderController = {
  create: async (req, res) => {
    const idempotencyKey = req.get('Idempotency-Key') || req.get('idempotency-key') || undefined;
    const { order, created } = await orderService.create(req.user, req.body, idempotencyKey);
    res.status(created ? 201 : 200).json(order);
  },

  get: async (req, res) => res.json(await orderService.getById(req.user, req.params.id)),

  timeline: async (req, res) => res.json(await orderService.getTimeline(req.user, req.params.id)),

  transitionStatus: async (req, res) =>
    res.json(await orderService.transitionStatus(req.user, req.params.id, req.body)),
};
