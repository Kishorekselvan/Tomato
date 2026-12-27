import { Server } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { REDIS_KEYS, ROLES } from '#shared/constants/index.js';
import { ROOMS, SOCKET_EVENTS } from '#shared/events/index.js';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { createRedisConnection, getRedis } from '../redis/client.js';
import { getRiderLocation } from '../redis/geo.js';
import { verifyAccessToken } from '../../middleware/auth.js';
import { Order } from '../../modules/orders/order.model.js';
import { presentOrder } from '../../modules/orders/order.presenter.js';

let ioInstance;
let pubClient;
let subClient;
let realtimeSub;

// SSE subscribers keyed by orderId -> Set<res>
const sseClients = new Map();

export function addSseClient(orderId, res) {
  const key = String(orderId);
  if (!sseClients.has(key)) sseClients.set(key, new Set());
  sseClients.get(key).add(res);
  return () => {
    const set = sseClients.get(key);
    if (!set) return;
    set.delete(res);
    if (!set.size) sseClients.delete(key);
  };
}

function dispatchToSse(rooms, event) {
  for (const room of rooms) {
    if (!room.startsWith('order:')) continue;
    const orderId = room.slice(6);
    const clients = sseClients.get(orderId);
    if (!clients?.size) continue;
    const payload = `id: ${event.eventId}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
    for (const res of clients) {
      res.write(payload);
    }
  }
}

export async function canJoinOrderRoom(user, orderId) {
  const order = await Order.findById(orderId).lean();
  if (!order) return { ok: false, reason: 'ORDER_NOT_FOUND', order: null };
  if (user.role === ROLES.ADMIN) return { ok: true, order };
  if (user.role === ROLES.CUSTOMER && String(order.customerId) === String(user.id)) return { ok: true, order };
  if (user.role === ROLES.RESTAURANT && String(order.restaurantId) === String(user.id)) return { ok: true, order };
  if (user.role === ROLES.RIDER && order.assignedRiderId && String(order.assignedRiderId) === String(user.id)) {
    return { ok: true, order };
  }
  return { ok: false, reason: 'FORBIDDEN', order: null };
}

export async function buildOrderSnapshot(order) {
  const riderLocation = order.assignedRiderId ? await getRiderLocation(order.assignedRiderId) : null;
  return {
    order: presentOrder(order),
    rider_location: riderLocation,
    eta_minutes: order.eta?.minutes ?? null,
  };
}

export async function initRealtime(httpServer) {
  const corsOrigin = env.CORS_ORIGINS === '*' ? '*' : env.CORS_ORIGINS.split(',').map((s) => s.trim());
  const io = new Server(httpServer, {
    cors: { origin: corsOrigin, credentials: corsOrigin !== '*' },
    transports: ['websocket', 'polling'],
  });

  pubClient = createRedisConnection('socket-adapter-pub');
  subClient = pubClient.duplicate();
  io.adapter(createAdapter(pubClient, subClient));

  // Subscribe to worker/API realtime broadcasts and fan out to local Socket.IO rooms + SSE.
  // Gateway-side monotonic guard drops stale or duplicate rider location events.
  const latestLocVersion = new Map();
  realtimeSub = createRedisConnection('realtime-sub', { forBullMQ: true });
  await realtimeSub.subscribe(REDIS_KEYS.REALTIME_CHANNEL);
  realtimeSub.on('message', (_channel, raw) => {
    try {
      const { rooms, event } = JSON.parse(raw);
      if (event.type === SOCKET_EVENTS.RIDER_LOCATION_UPDATED && event.riderId && typeof event.version === 'number') {
        const prev = latestLocVersion.get(event.riderId);
        if (prev !== undefined && event.version <= prev) {
          return;
        }
        latestLocVersion.set(event.riderId, event.version);
      }
      for (const room of rooms) {
        io.to(room).emit(event.type, event);
      }
      dispatchToSse(rooms, event);
    } catch (err) {
      logger.warn({ err: err.message }, 'Failed to parse realtime message');
    }
  });

  io.use((socket, next) => {
    try {
      const rawToken =
        socket.handshake.auth?.token ||
        (socket.handshake.headers?.authorization || '').replace(/^Bearer\s+/i, '');
      if (!rawToken) return next(new Error('UNAUTHORIZED'));
      socket.user = verifyAccessToken(rawToken);
      return next();
    } catch {
      return next(new Error('UNAUTHORIZED'));
    }
  });

  io.on('connection', (socket) => {
    const { id, role } = socket.user;
    if (role === ROLES.RIDER) socket.join(ROOMS.rider(id));
    if (role === ROLES.RESTAURANT) socket.join(ROOMS.restaurant(id));
    if (role === ROLES.ADMIN) socket.join(ROOMS.OPS);

    const handleJoinOrder = async (payload, ack) => {
      try {
        const orderId = typeof payload === 'string' ? payload : payload?.orderId;
        if (!orderId) return ack?.({ ok: false, error: 'ORDER_ID_REQUIRED' });
        const check = await canJoinOrderRoom(socket.user, orderId);
        if (!check.ok) return ack?.({ ok: false, error: check.reason });

        await socket.join(ROOMS.order(orderId));
        const snapshot = await buildOrderSnapshot(check.order);
        socket.emit('order.snapshot', snapshot);
        return ack?.({ ok: true, snapshot });
      } catch (err) {
        return ack?.({ ok: false, error: err.message });
      }
    };

    socket.on('order:subscribe', handleJoinOrder);
    socket.on('order:resync', handleJoinOrder);
    socket.on('order:unsubscribe', (payload) => {
      const orderId = typeof payload === 'string' ? payload : payload?.orderId;
      if (orderId) socket.leave(ROOMS.order(orderId));
    });
  });

  ioInstance = io;
  return io;
}

export function getIO() {
  return ioInstance;
}

export async function closeRealtime() {
  if (ioInstance) {
    await new Promise((resolve) => ioInstance.close(() => resolve()));
    ioInstance = undefined;
  }
  await Promise.allSettled([
    realtimeSub?.quit().catch(() => {}),
    pubClient?.quit().catch(() => {}),
    subClient?.quit().catch(() => {}),
  ]);
  realtimeSub = undefined;
  pubClient = undefined;
  subClient = undefined;
  for (const set of sseClients.values()) {
    for (const res of set) res.end();
  }
  sseClients.clear();
}
