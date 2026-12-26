import { userService } from './user.service.js';

export const userController = {
  me: async (req, res) => res.json(await userService.getById(req.user.id)),
};
