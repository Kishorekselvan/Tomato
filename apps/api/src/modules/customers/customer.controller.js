import { customerService } from './customer.service.js';

export const customerController = {
  me: async (req, res) => res.json(await customerService.get(req.user.id)),
  updateMe: async (req, res) => res.json(await customerService.update(req.user.id, req.body)),
};
