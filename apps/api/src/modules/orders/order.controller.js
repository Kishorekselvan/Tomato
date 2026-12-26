import { Errors } from '../../shared/errors.js';
import { orderService } from './order.service.js';
import { idempotencyKeySchema } from './order.validation.js';

export const orderController = {
  create: async (req, res) => {
    const rawKey = req.get('Idempotency-Key') ?? req.get('idempotency-key');
    if (rawKey === undefined || rawKey === '') {
      throw Errors.badRequest('IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key header is required.');
    }
    const parsedKey = idempotencyKeySchema.safeParse(rawKey);
    if (!parsedKey.success) {
      throw Errors.badRequest(
        'INVALID_IDEMPOTENCY_KEY',
        parsedKey.error.issues[0]?.message || 'Invalid Idempotency-Key header.',
      );
    }

    const { order, created } = await orderService.create(req.user, req.body, parsedKey.data);
    res.status(created ? 201 : 200).json(order);
  },

  get: async (req, res) => res.json(await orderService.getById(req.user, req.params.id)),

  timeline: async (req, res) => res.json(await orderService.getTimeline(req.user, req.params.id)),

  transitionStatus: async (req, res) =>
    res.json(await orderService.transitionStatus(req.user, req.params.id, req.body)),
};
