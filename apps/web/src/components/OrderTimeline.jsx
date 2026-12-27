import { CheckCircle2, Clock } from 'lucide-react';
import { StatusBadge } from './StatusBadge.jsx';

export function OrderTimeline({ events = [] }) {
  if (!events.length) {
    return <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>No lifecycle events recorded yet.</div>;
  }

  return (
    <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
      {events.map((ev, idx) => (
        <li
          key={ev.id || idx}
          style={{
            display: 'flex',
            gap: 12,
            paddingBottom: idx === events.length - 1 ? 0 : 12,
            borderBottom: idx === events.length - 1 ? 'none' : '1px solid rgba(41,53,72,0.5)',
          }}
        >
          <span style={{ color: ev.to === 'DELIVERED' ? 'var(--success)' : 'var(--info)', marginTop: 2 }}>
            {ev.to === 'DELIVERED' ? <CheckCircle2 size={16} /> : <Clock size={16} />}
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 600, fontSize: 13 }}>{ev.type.replace(/_/g, ' ')}</span>
              {ev.to && <StatusBadge status={ev.to} />}
              {ev.actor_role && (
                <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>by {ev.actor_role}</span>
              )}
            </div>
            {ev.reason && <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 3 }}>{ev.reason}</div>}
            <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 3 }}>
              {ev.at ? new Date(ev.at).toLocaleString() : '—'}
            </div>
          </div>
        </li>
      ))}
    </ol>
  );
}
