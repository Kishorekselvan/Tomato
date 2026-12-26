import { evalService } from './eval.service.js';

export const evalController = {
  createActors: async (req, res) => res.status(201).json(await evalService.createActors(req.body)),
};
