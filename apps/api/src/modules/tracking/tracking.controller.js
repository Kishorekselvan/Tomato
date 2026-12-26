import { Errors } from '../../shared/errors.js';
import { canJoinOrderRoom, buildOrderSnapshot, addSseClient } from '../../infrastructure/realtime/socket.js';

export const trackingController = {
  /**
   * GET /api/orders/:id/track
   * Streams real-time order, rider location, ETA and delay events over SSE.
   * Also sends an immediate `order.snapshot` event on connect / reconnect.
   */
  async streamOrder(req, res) {
    const check = await canJoinOrderRoom(req.user, req.params.id);
    if (!check.ok) {
      if (check.reason === 'ORDER_NOT_FOUND') throw Errors.notFound('Order');
      throw Errors.forbidden('You are not authorized to track this order.', 'NOT_RESOURCE_OWNER');
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const snapshot = await buildOrderSnapshot(check.order);
    res.write(`event: order.snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`);

    const unsubscribe = addSseClient(req.params.id, res);
    const heartbeat = setInterval(() => res.write(': keepalive\n\n'), 15_000);

    req.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
      res.end();
    });
  },
};
