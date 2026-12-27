import { useOps } from '../context/OpsContext.jsx';
import { triggerDelayScan } from '../services/api.js';
import { MetricCard } from '../components/MetricCard.jsx';
import { RiderMap } from '../components/RiderMap.jsx';

const panelStyle = { background: '#111827', border: '1px solid #1f2937', borderRadius: 10, padding: 14, overflow: 'auto' };

export function OperationsDashboard() {
  const { token, setToken, overview, eventsLog, connected, error, refresh } = useOps();
  const m = overview?.metrics || {};

  return (
    <div style={{ maxWidth: 1360, margin: '0 auto', padding: 20 }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 22 }}>Tomato Live — Operations & Tomato Sense</h1>
          <div style={{ fontSize: 12, color: connected ? '#22c55e' : '#f59e0b', marginTop: 4 }}>
            Socket.IO: {connected ? 'Connected (live)' : 'Reconnecting...'}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 10 }}>
          <button
            onClick={async () => {
              await triggerDelayScan(token);
              refresh();
            }}
            style={{ padding: '8px 12px', borderRadius: 6, border: '1px solid #374151', background: '#1f2937', color: '#fff', cursor: 'pointer' }}
          >
            Run Tomato Sense Scan
          </button>
          <button
            onClick={() => setToken('')}
            style={{ padding: '8px 12px', borderRadius: 6, border: 0, background: '#374151', color: '#fff', cursor: 'pointer' }}
          >
            Sign Out
          </button>
        </div>
      </header>

      {error && <div style={{ color: '#f87171', marginBottom: 12 }}>{error}</div>}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, marginBottom: 16 }}>
        <MetricCard label="Active Orders" value={m.active_orders ?? 0} />
        <MetricCard label="Awaiting Assignment" value={m.awaiting_assignment ?? 0} accent="#f97316" />
        <MetricCard label="Online Riders" value={`${m.online_riders ?? 0} / ${m.total_riders ?? 0}`} accent="#22c55e" />
        <MetricCard label="Available Capacity" value={`${m.available_capacity ?? 0} / ${m.total_capacity ?? 0}`} accent="#22c55e" />
        <MetricCard label="Pending Offers" value={m.pending_offers ?? 0} accent="#eab308" />
        <MetricCard label="Delayed Orders" value={m.delayed_orders ?? 0} accent="#ef4444" />
        <MetricCard label="Assignment Success" value={`${m.assignment_success_rate ?? 100}%`} accent="#a855f7" />
        <MetricCard label="Avg Delivery Time" value={`${m.average_delivery_minutes ?? 0} min`} accent="#38bdf8" />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1.3fr 1fr', gap: 14, marginBottom: 16 }}>
        <RiderMap riders={overview?.riders} orders={overview?.orders} />
        <div style={panelStyle}>
          <strong>Tomato Sense — Predicted Delays</strong>
          {(overview?.delayed_orders || []).length === 0 ? (
            <p style={{ color: '#9ca3af', fontSize: 13 }}>No SLA delays detected.</p>
          ) : (
            <ul style={{ listStyle: 'none', padding: 0, marginTop: 10, fontSize: 13 }}>
              {overview.delayed_orders.map((d) => (
                <li key={d.order_id} style={{ padding: '8px 0', borderBottom: '1px solid #1f2937' }}>
                  <div>
                    <strong style={{ color: '#f87171' }}>{d.reason}</strong> (+{d.predicted_delay_minutes} min)
                  </div>
                  <div style={{ color: '#9ca3af', fontSize: 12 }}>
                    Order {d.order_id} · Action: {d.recommended_action}
                    {d.evidence?.[0] ? ` · ${d.evidence[0]}` : ''}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 14 }}>
        <div style={panelStyle}>
          <strong>Active Orders & ETA</strong>
          <ul style={{ listStyle: 'none', padding: 0, marginTop: 10, fontSize: 12 }}>
            {(overview?.orders || []).slice(0, 12).map((o) => (
              <li key={o.id} style={{ padding: '6px 0', borderBottom: '1px solid #1f2937' }}>
                <code>{o.id.slice(-6)}</code> · <strong>{o.status}</strong> · ETA:{' '}
                {o.eta_minutes ? `${o.eta_minutes}m` : '—'}
              </li>
            ))}
          </ul>
        </div>

        <div style={panelStyle}>
          <strong>Explainable Dispatch Decisions</strong>
          <ul style={{ listStyle: 'none', padding: 0, marginTop: 10, fontSize: 12 }}>
            {(overview?.dispatch_decisions || []).slice(0, 8).map((d) => (
              <li key={d.offer_id} style={{ padding: '6px 0', borderBottom: '1px solid #1f2937' }}>
                <div>
                  Order <code>{d.order_id.slice(-6)}</code> → Rider <code>{d.rider_id.slice(-6)}</code> ({d.status})
                </div>
                <div style={{ color: '#9ca3af' }}>{d.explanation?.summary}</div>
              </li>
            ))}
          </ul>
        </div>

        <div style={panelStyle}>
          <strong>Live Socket.IO Stream</strong>
          <ul style={{ listStyle: 'none', padding: 0, marginTop: 10, fontSize: 12 }}>
            {eventsLog.slice(0, 12).map((e, idx) => (
              <li key={idx} style={{ padding: '5px 0', borderBottom: '1px solid #1f2937' }}>
                <span style={{ color: '#38bdf8' }}>{e.type}</span>{' '}
                <span style={{ color: '#6b7280' }}>{e.at}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
