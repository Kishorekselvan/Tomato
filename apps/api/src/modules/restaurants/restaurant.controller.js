import { restaurantService } from './restaurant.service.js';

export const restaurantController = {
  list: async (req, res) => res.json({ restaurants: await restaurantService.list(req.validatedQuery) }),
  get: async (req, res) => res.json(await restaurantService.get(req.params.id)),
  update: async (req, res) => res.json(await restaurantService.update(req.user, req.params.id, req.body)),
  orders: async (req, res) => res.json(await restaurantService.listOrders(req.user, req.params.id, req.validatedQuery)),
};
