import { authService } from './auth.service.js';

export const authController = {
  register: async (req, res) => res.status(201).json(await authService.register(req.body)),
  login: async (req, res) => res.json(await authService.login(req.body)),
};
