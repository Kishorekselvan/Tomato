import { Bell } from 'lucide-react';
import { EmptyState } from './EmptyState.jsx';

export function NotificationPanel({ events = [], onClose }) {
  return (
    <div
      className="card-elevated"
      role="region"
      aria-label="Live Notifications"
      style={{
        position: 'absolute',
        top: 54,
        right: 20,
        width: 'min(380px, calc(100vw - 24px))',
        maxHeight: 420,
        overflowY: 'auto',
        zIndex: 55,
        boxShadow: '0 18px 40px rgba(0,0,0,0.45)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10, paddingBottom: 8, borderBottom: '1px solid var(--border)' }}>
        <strong style={{ fontSize: 13 }}>Live Event Stream ({events.length})</strong>
        <button type="button" className="btn btn-sm" onClick={onClose}>
          Close
        </button>
      </div>
      {events.length === 0 ? (
        <EmptyState icon={Bell} title="No events yet" description="Realtime Socket.IO events will appear here." />
      ) : (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {events.slice(0, 20).map((ev, i) => (
            <li key={i} style={{ padding: '7px 8px', borderRadius: 6, background: 'var(--bg-card)', border: '1px solid var(--border)', fontSize: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <span className="mono" style={{ color: 'var(--info)', fontWeight: 600 }}>{ev.type}</span>
                <span style={{ color: 'var(--text-muted)' }}>{ev.at}</span>
              </div>
              {ev.payload?.orderId && (
                <div className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 2 }}>
                  Order: {ev.payload.orderId}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
