import { useEffect, useState } from 'react';
import { io } from 'socket.io-client';

const SOCKET_URL = (import.meta.env.VITE_API_URL || window.location.origin).replace(/\/+$/, '');

export function useOpsSocket(token, onEvent) {
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    if (!token) return undefined;
    const socket = io(SOCKET_URL, { auth: { token }, transports: ['websocket', 'polling'] });

    socket.on('connect', () => setConnected(true));
    socket.on('disconnect', () => setConnected(false));

    const events = [
      'order.status.updated',
      'dispatch.offer.created',
      'dispatch.offer.expired',
      'rider.assigned',
      'rider.location.updated',
      'eta.updated',
      'order.delayed',
      'order.delivered',
      'dispatch.decision',
    ];
    for (const ev of events) {
      socket.on(ev, (payload) => onEvent(ev, payload));
    }

    return () => socket.close();
  }, [token, onEvent]);

  return { connected };
}
