import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { fetchOpsOverview } from '../services/api.js';
import { useOpsSocket } from '../hooks/useOpsSocket.js';

const OpsContext = createContext(null);

export function OpsProvider({ children }) {
  const [token, setToken] = useState(() => localStorage.getItem('tomato_ops_token') || '');
  const [overview, setOverview] = useState(null);
  const [eventsLog, setEventsLog] = useState([]);
  const [error, setError] = useState(null);
  const latestLocVersionRef = useRef(new Map());
  const latestOrderVersionRef = useRef(new Map());

  const saveToken = (t) => {
    setToken(t);
    if (t) localStorage.setItem('tomato_ops_token', t);
    else localStorage.removeItem('tomato_ops_token');
  };

  const refresh = useCallback(async () => {
    if (!token) return;
    try {
      const data = await fetchOpsOverview(token);
      setOverview(data);
      setError(null);
    } catch (err) {
      setError(err.message);
    }
  }, [token]);

  const onSocketEvent = useCallback(
    (type, payload) => {
      if (type === 'rider.location.updated' && payload.riderId && typeof payload.version === 'number') {
        const prevVer = latestLocVersionRef.current.get(payload.riderId);
        if (prevVer !== undefined && payload.version <= prevVer) return;
        latestLocVersionRef.current.set(payload.riderId, payload.version);
      }
      if ((type === 'order.status.updated' || type === 'order.delivered') && payload.orderId && typeof payload.version === 'number') {
        const prevOrderVer = latestOrderVersionRef.current.get(payload.orderId);
        if (prevOrderVer !== undefined && payload.version <= prevOrderVer) return;
        latestOrderVersionRef.current.set(payload.orderId, payload.version);
      }
      setEventsLog((prev) => [{ type, payload, at: new Date().toLocaleTimeString() }, ...prev].slice(0, 40));
      if (type !== 'rider.location.updated') {
        refresh();
      } else {
        setOverview((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            riders: prev.riders.map((r) =>
              r.id === payload.riderId ? { ...r, online: true, location: { lat: payload.lat, lng: payload.lng } } : r,
            ),
          };
        });
      }
    },
    [refresh],
  );

  const { connected } = useOpsSocket(token, onSocketEvent);

  useEffect(() => {
    if (!token) return undefined;
    refresh();
    const timer = setInterval(refresh, 5000);
    return () => clearInterval(timer);
  }, [token, refresh]);

  return (
    <OpsContext.Provider value={{ token, setToken: saveToken, overview, eventsLog, connected, error, refresh }}>
      {children}
    </OpsContext.Provider>
  );
}

export const useOps = () => useContext(OpsContext);
