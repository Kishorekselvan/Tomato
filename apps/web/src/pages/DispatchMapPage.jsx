import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useOps } from '../context/OpsContext.jsx';
import { PageHeader } from '../components/PageHeader.jsx';
import { StatusBadge } from '../components/StatusBadge.jsx';
import { getRiderDerivedState } from '../components/RiderStatusCard.jsx';
import { EmptyState } from '../components/EmptyState.jsx';

const STATE_COLOR = {
  AVAILABLE: '#22c55e',
  PARTIAL: '#f59e0b',
  FULL: '#f97316',
  OFFLINE: '#64748b',
};

export function DispatchMapPage() {
  const { overview } = useOps();
  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const markersRef = useRef(new Map());
  const fittedRef = useRef(false);
  const [selectedRiderId, setSelectedRiderId] = useState(null);

  const riders = overview?.riders || [];
  const orders = overview?.orders || [];
  const pendingOffers = overview?.pending_offers || [];
  const decisions = overview?.dispatch_decisions || [];

  const selectedRider = useMemo(
    () => riders.find((r) => r.id === selectedRiderId) || null,
    [riders, selectedRiderId],
  );

  // Initialize Leaflet map once
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return undefined;
    const map = L.map(mapContainerRef.current, {
      center: [13.0827, 80.2707],
      zoom: 13,
      zoomControl: true,
    });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      markersRef.current.clear();
      fittedRef.current = false;
    };
  }, []);

  // Reconcile markers smoothly in place (prevents marker flickering on Socket.IO updates)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const activeKeys = new Set();
    const boundsPoints = [];

    for (const r of riders) {
      const loc = r.location || r.last_known_location;
      if (!loc || loc.lat == null || loc.lng == null) continue;
      const key = `rider:${r.id}`;
      activeKeys.add(key);
      boundsPoints.push([loc.lat, loc.lng]);

      const derived = getRiderDerivedState(r);
      const color = STATE_COLOR[derived] || '#64748b';
      const existing = markersRef.current.get(key);

      if (existing) {
        existing.setLatLng([loc.lat, loc.lng]);
        existing.setStyle({ color, fillColor: color, radius: r.id === selectedRiderId ? 9 : 6 });
      } else {
        const marker = L.circleMarker([loc.lat, loc.lng], {
          radius: r.id === selectedRiderId ? 9 : 6,
          color,
          fillColor: color,
          fillOpacity: r.online ? 0.9 : 0.45,
          weight: 2,
        })
          .bindTooltip(`${r.name} (${derived}) — ${r.active_orders}/${r.capacity}`, { direction: 'top' })
          .on('click', () => setSelectedRiderId(r.id))
          .addTo(map);
        markersRef.current.set(key, marker);
      }
    }

    for (const o of orders) {
      const loc = o.pickup_location;
      if (!loc || loc.lat == null || loc.lng == null) continue;
      const key = `order:${o.id}`;
      activeKeys.add(key);
      boundsPoints.push([loc.lat, loc.lng]);

      const existing = markersRef.current.get(key);
      if (existing) {
        existing.setLatLng([loc.lat, loc.lng]);
      } else {
        const marker = L.circleMarker([loc.lat, loc.lng], {
          radius: 6,
          color: '#ef4444',
          fillColor: '#ef4444',
          fillOpacity: 0.85,
          weight: 2,
        })
          .bindTooltip(`Order ${o.id.slice(-6)} (${o.status})`, { direction: 'top' })
          .addTo(map);
        markersRef.current.set(key, marker);
      }
    }

    for (const [key, marker] of markersRef.current.entries()) {
      if (!activeKeys.has(key)) {
        marker.remove();
        markersRef.current.delete(key);
      }
    }

    if (!fittedRef.current && boundsPoints.length > 0) {
      map.fitBounds(boundsPoints, { padding: [32, 32], maxZoom: 15 });
      fittedRef.current = true;
    }
  }, [riders, orders, selectedRiderId]);

  const assignedOrdersForSelected = useMemo(
    () => (selectedRider ? orders.filter((o) => o.rider_id === selectedRider.id) : []),
    [orders, selectedRider],
  );

  return (
    <div className="page-container">
      <PageHeader
        title="Live Dispatch & Rider Tracking"
        subtitle="Real-time OpenStreetMap view of online riders, capacity utilization, active orders, and dispatch decisions."
      />

      <div className="split-grid">
        <div className="card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <strong>City Operations Map</strong>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, fontSize: 12, color: 'var(--text-secondary)' }}>
              <span><span style={{ color: '#22c55e' }}>●</span> Available Rider</span>
              <span><span style={{ color: '#f59e0b' }}>●</span> Partial Load</span>
              <span><span style={{ color: '#f97316' }}>●</span> Full Capacity</span>
              <span><span style={{ color: '#64748b' }}>●</span> Offline</span>
              <span><span style={{ color: '#ef4444' }}>●</span> Active Order</span>
            </div>
          </div>

          <div
            ref={mapContainerRef}
            style={{ width: '100%', height: 440, borderRadius: 10, overflow: 'hidden', border: '1px solid var(--border)', background: '#0b1120' }}
          />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="card">
            <h3 style={{ margin: '0 0 10px', fontSize: 15 }}>Selected Rider Inspector</h3>
            {!selectedRider ? (
              <EmptyState
                title="Select a rider marker"
                description="Click any rider marker on the map to inspect capacity, location, and assigned orders."
              />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <div style={{ fontWeight: 700 }}>{selectedRider.name}</div>
                    <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>{selectedRider.id}</div>
                  </div>
                  <StatusBadge status={getRiderDerivedState(selectedRider)} />
                </div>
                <div>Capacity: <strong>{selectedRider.active_orders} / {selectedRider.capacity}</strong> active ({selectedRider.reserved_slots} reserved)</div>
                <div>
                  Coordinates:{' '}
                  {selectedRider.location?.lat != null ? (
                    <span className="mono">{selectedRider.location.lat.toFixed(5)}, {selectedRider.location.lng.toFixed(5)}</span>
                  ) : (
                    'Stale / Offline'
                  )}
                </div>
                <div>
                  <strong>Assigned Orders ({assignedOrdersForSelected.length})</strong>
                  {assignedOrdersForSelected.length === 0 ? (
                    <div style={{ color: 'var(--text-secondary)', marginTop: 4 }}>No active orders assigned.</div>
                  ) : (
                    <ul style={{ margin: '6px 0 0', paddingLeft: 16 }}>
                      {assignedOrdersForSelected.map((o) => (
                        <li key={o.id} className="mono" style={{ fontSize: 12 }}>
                          {o.id.slice(-8)} · {o.status} · ETA {o.eta_minutes != null ? `${o.eta_minutes}m` : '—'}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="card" style={{ maxHeight: 280, overflowY: 'auto' }}>
            <h3 style={{ margin: '0 0 10px', fontSize: 15 }}>Pending Offers ({pendingOffers.length})</h3>
            {pendingOffers.length === 0 ? (
              <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>No offers currently awaiting rider acceptance.</div>
            ) : (
              <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
                {pendingOffers.map((off) => (
                  <li key={off.offer_id} style={{ padding: 8, borderRadius: 6, background: 'var(--bg-elevated)', fontSize: 12 }}>
                    <div>Order <span className="mono">{off.order_id.slice(-8)}</span> → Rider <span className="mono">{off.rider_id.slice(-8)}</span></div>
                    <div style={{ color: 'var(--text-muted)', marginTop: 2 }}>Expires: {new Date(off.expires_at).toLocaleTimeString()}</div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>

      <div className="card">
        <h3 style={{ margin: '0 0 12px', fontSize: 15 }}>Explainable Dispatch Decisions</h3>
        {decisions.length === 0 ? (
          <EmptyState title="No dispatch decisions yet" description="Dispatch explanations appear here when orders are offered to riders." />
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 12 }}>
            {decisions.slice(0, 9).map((d) => (
              <div key={d.offer_id} className="card-elevated" style={{ padding: 12, fontSize: 12.5 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <span className="mono">Order {d.order_id.slice(-6)} → {d.rider_id.slice(-6)}</span>
                  <StatusBadge status={d.status} />
                </div>
                <div style={{ color: 'var(--text-secondary)' }}>{d.explanation?.summary}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
