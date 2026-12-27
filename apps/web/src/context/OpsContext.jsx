import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { api } from '../services/api.js';
import { useOpsSocket } from '../hooks/useOpsSocket.js';

const OpsContext = createContext(null);

export function OpsProvider({ children }) {
  const [token, setToken] = useState(() => localStorage.getItem('tomato_ops_token') || '');
  const [user, setUser] = useState(null);
  const [overview, setOverview] = useState(null);
  const [restaurants, setRestaurants] = useState([]);
  const [restaurantsError, setRestaurantsError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [eventsLog, setEventsLog] = useState([]);
  const [error, setError] = useState(null);
  const [globalSearch, setGlobalSearch] = useState('');
  const latestLocVersionRef = useRef(new Map());
  const latestOrderVersionRef = useRef(new Map());

  const saveToken = useCallback((t) => {
    setToken(t);
    if (t) {
      localStorage.setItem('tomato_ops_token', t);
    } else {
      localStorage.removeItem('tomato_ops_token');
      setUser(null);
      setOverview(null);
      setError(null);
    }
  }, []);

  const refresh = useCallback(async () => {
    if (!token) return;
    try {
      const [ovData, restRes] = await Promise.all([
        api.overview(token),
        api.restaurants().then(
          (data) => ({ ok: true, data }),
          (err) => ({ ok: false, err }),
        ),
      ]);
      setOverview(ovData);
      if (restRes.ok && Array.isArray(restRes.data?.restaurants)) {
        setRestaurants(restRes.data.restaurants);
        setRestaurantsError(null);
      } else if (!restRes.ok) {
        setRestaurantsError(restRes.err?.message || 'Unable to load restaurants.');
      }
      setError(null);
    } catch (err) {
      if (err?.status === 401) {
        saveToken('');
        setError('Session expired. Please sign in again.');
        return;
      }
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [token, saveToken]);

  useEffect(() => {
    if (!token) return undefined;
    setLoading(true);
    api
      .me(token)
      .then((u) => setUser(u))
      .catch((err) => {
        if (err?.status === 401) saveToken('');
      });
    refresh();
    const timer = setInterval(refresh, 5000);
    return () => clearInterval(timer);
  }, [token, refresh, saveToken]);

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
      setEventsLog((prev) => [{ type, payload, at: new Date().toLocaleTimeString() }, ...prev].slice(0, 50));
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

  return (
    <OpsContext.Provider
      value={{
        token,
        setToken: saveToken,
        user,
        overview,
        restaurants,
        restaurantsError,
        loading,
        eventsLog,
        connected,
        error,
        refresh,
        globalSearch,
        setGlobalSearch,
      }}
    >
      {children}
    </OpsContext.Provider>
  );
}

export const useOps = () => useContext(OpsContext);
