import { Errors } from '../../shared/errors.js';
import { canJoinOrderRoom, buildOrderSnapshot, addSseClient } from '../../infrastructure/realtime/socket.js';

const MAX_PENDING_SSE_CHUNKS = 64;

export const trackingController = {
  /**
   * GET /api/orders/:id/track
   * Streams real-time order, rider location, ETA and delay events over SSE.
   *
   * - Subscribes BEFORE reading the snapshot so no event is missed between subscribe and snapshot.
   * - Enforces bounded per-client buffering, pauses on backpressure, resumes on `drain`,
   *   and disconnects slow clients that exceed MAX_PENDING_SSE_CHUNKS.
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
    let backpressured = false;
    const pendingQueue = [];
    const seenEventIds = new Set();
    let unsubscribe = () => {};

    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      res.removeListener('drain', onDrain);
      unsubscribe();
      pendingQueue.length = 0;
      if (!res.writableEnded) res.end();
    };

    const flushQueue = () => {
      while (!closed && !backpressured && pendingQueue.length > 0) {
        const nextChunk = pendingQueue.shift();
        const ok = res.write(nextChunk);
        if (!ok) {
          backpressured = true;
          res.once('drain', onDrain);
          break;
        }
      }
    };

    const onDrain = () => {
      backpressured = false;
      flushQueue();
    };

    const enqueueWrite = (chunk) => {
      if (closed || res.writableEnded) return;
      if (backpressured || !readyForLive) {
        if (pendingQueue.length >= MAX_PENDING_SSE_CHUNKS) {
          // Slow client cannot keep up -> disconnect cleanly to prevent memory leak.
          cleanup();
          return;
        }
        pendingQueue.push(chunk);
        return;
      }
      const ok = res.write(chunk);
      if (!ok) {
        backpressured = true;
        res.once('drain', onDrain);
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
        enqueueWrite(chunk);
      },
      end() {
        cleanup();
      },
    };

    const heartbeat = setInterval(() => {
      if (!closed && !res.writableEnded && !backpressured && !res.writableNeedDrain) {
        res.write(': keepalive\n\n');
      }
    }, 15_000);

    unsubscribe = addSseClient(req.params.id, proxyRes);

    try {
      const snapshot = await buildOrderSnapshot(check.order);
      if (closed) {
        cleanup();
        return;
      }
      readyForLive = true;
      const snapChunk = `event: order.snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`;
      // Prepend snapshot ahead of any events buffered during buildOrderSnapshot.
      pendingQueue.unshift(snapChunk);
      flushQueue();
    } catch (err) {
      cleanup();
      throw err;
    }

    req.on('close', cleanup);
    req.on('error', cleanup);
    res.on('error', cleanup);
  },
};
