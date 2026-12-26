import { supportService } from './support.service.js';

export const supportController = {
  ask: async (req, res) => res.json(await supportService.ask(req.user, req.body)),
};
