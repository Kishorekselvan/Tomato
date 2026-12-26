import { senseService } from './sense.service.js';
import { Errors } from '../../shared/errors.js';

export const analyticsController = {
  overview: async (_req, res) => res.json(await senseService.getDashboardOverview()),
  orderDelay: async (req, res) => {
    const result = await senseService.getOrderDelay(req.params.id);
    if (!result) throw Errors.notFound('Order');
    res.json(result);
  },
  scanDelays: async (_req, res) => {
    const results = await senseService.scanActiveOrders();
    res.json({ scanned: results.length, delayed: results.filter((r) => r.delay_detected).length, results });
  },
};
