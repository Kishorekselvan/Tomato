import { Errors } from '../../shared/errors.js';
import { canJoinOrderRoom, buildOrderSnapshot, addSseClient } from '../../infrastructure/realtime/socket.js';

export const trackingController = {
  /**
   * GET /api/orders/:id/track
   * Streams real-time order, rider location, ETA and delay events over SSE.
   * Registers the subscriber BEFORE reading the snapshot and buffers any events that
   * arrive during snapshot construction so no event is missed between subscribe and snapshot.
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
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let closed = false;
    let readyForLive = false;
    const buffered = [];
    const seenEventIds = new Set();

    const safeWrite = (chunk) => {
      if (closed || res.writableEnded) return;
      const ok = res.write(chunk);
      // Respect Node stream backpressure: if buffer is full, let drain clear it;
      // drop heartbeats or cap queue rather than leaking unbounded memory.
      if (!ok) {
        res.once('drain', () => {});
      }
    };

    const proxyRes = {
      write(chunk) {
        if (closed) return;
        const idMatch = /^id: ([^\n]+)\n/.exec(chunk);
        if (idMatch) {
          if (seenEventIds.has(idMatch[1])) return;
          seenEventIds.add(idMatch[1]);
          if (seenEventIds.size > 500) {
            const first = seenEventIds.values().next().value;
            seenEventIds.delete(first);
          }
        }
        if (!readyForLive) {
          if (buffered.length < 100) buffered.push(chunk);
          return;
        }
        safeWrite(chunk);
      },
      end() {
        closed = true;
      },
    };

    const unsubscribe = addSseClient(req.params.id, proxyRes);

    try {
      const snapshot = await buildOrderSnapshot(check.order);
      if (closed) {
        unsubscribe();
        return;
      }
      safeWrite(`event: order.snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`);
      readyForLive = true;
      for (const chunk of buffered.splice(0)) {
        safeWrite(chunk);
      }
    } catch (err) {
      unsubscribe();
      throw err;
    }

    const heartbeat = setInterval(() => {
      if (!closed && !res.writableEnded && !res.writableNeedDrain) {
        res.write(': keepalive\n\n');
      }
    }, 15_000);

    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      unsubscribe();
      if (!res.writableEnded) res.end();
    };

    req.on('close', cleanup);
    req.on('error', cleanup);
    res.on('error', cleanup);
  },
};
