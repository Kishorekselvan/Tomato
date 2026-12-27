import { MapPin } from 'lucide-react';
import { StatusBadge } from './StatusBadge.jsx';

export function getRiderDerivedState(rider) {
  if (!rider.online) return 'OFFLINE';
  if (rider.available_capacity <= 0) return 'FULL';
  if (rider.active_orders > 0 || rider.reserved_slots > 0) return 'PARTIAL';
  return 'AVAILABLE';
}

export function RiderStatusCard({ rider, selected = false, onSelect }) {
  const state = getRiderDerivedState(rider);
  const used = rider.active_orders + rider.reserved_slots;
  const pct = Math.min(100, Math.round((used / Math.max(1, rider.capacity)) * 100));

  return (
    <button
      type="button"
      onClick={() => onSelect?.(rider)}
      className="card"
      style={{
        width: '100%',
        textAlign: 'left',
        cursor: onSelect ? 'pointer' : 'default',
        borderColor: selected ? 'var(--accent-red)' : 'var(--border)',
        background: selected ? 'var(--bg-elevated)' : 'var(--bg-card)',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <div>
          <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{rider.name}</div>
          <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            {rider.id}
          </div>
        </div>
        <StatusBadge status={state} label={state === 'PARTIAL' ? 'PARTIAL LOAD' : state} />
      </div>

      <div>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 5 }}>
          <span>
            {rider.active_orders} / {rider.capacity} active orders
            {rider.reserved_slots > 0 ? ` (+${rider.reserved_slots} reserved)` : ''}
          </span>
          <span>{pct}%</span>
        </div>
        <div style={{ height: 6, borderRadius: 999, background: 'var(--bg-input)', overflow: 'hidden' }}>
          <div
            style={{
              height: '100%',
              width: `${pct}%`,
              background: state === 'FULL' ? 'var(--accent-red)' : state === 'PARTIAL' ? 'var(--warning)' : 'var(--success)',
              transition: 'width 200ms ease',
            }}
          />
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--text-secondary)' }}>
        <MapPin size={13} aria-hidden="true" />
        {rider.location?.lat != null ? (
          <span className="mono">
            {rider.location.lat.toFixed(4)}, {rider.location.lng.toFixed(4)}
          </span>
        ) : (
          <span>Location unavailable</span>
        )}
      </div>
    </button>
  );
}
