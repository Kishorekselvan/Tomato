import { useMemo, useState } from 'react';
import { Activity, AlertTriangle, RefreshCw, ShieldAlert } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../services/api.js';
import { useOps } from '../context/OpsContext.jsx';
import { PageHeader } from '../components/PageHeader.jsx';
import { StatusBadge } from '../components/StatusBadge.jsx';
import { EmptyState } from '../components/EmptyState.jsx';
import { ErrorState } from '../components/ErrorState.jsx';

export function TomatoSensePage({ onInspectOrder }) {
  const { token, overview, refresh } = useOps();
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState('');

  const delayed = overview?.delayed_orders || [];

  const distribution = useMemo(() => {
    const counts = {};
    for (const d of delayed) {
      counts[d.reason] = (counts[d.reason] || 0) + 1;
    }
    return Object.entries(counts).map(([reason, count]) => ({
      reason: reason.replace(/_DELAY$/, '').replace(/_/g, ' '),
      count,
    }));
  }, [delayed]);

  const handleScan = async () => {
    setScanning(true);
    setScanError('');
    try {
      await api.scanDelays(token);
      await refresh();
    } catch (err) {
      setScanError(err.message);
    } finally {
      setScanning(false);
    }
  };

  return (
    <div className="page-container">
      <PageHeader
        title="Tomato Sense — Predictive Delay Intelligence"
        subtitle="Deterministic, evidence-backed SLA monitoring across preparation, dispatch wait, rider movement, and traffic."
        actions={
          <button type="button" className="btn btn-primary" onClick={handleScan} disabled={scanning}>
            <RefreshCw size={15} /> {scanning ? 'Scanning Active Orders...' : 'Run Tomato Sense Scan'}
          </button>
        }
      />

      {scanError && <ErrorState title="Delay scan failed" message={scanError} onRetry={handleScan} />}

      <div className="split-grid">
        <div className="card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, marginBottom: 12 }}>
            <Activity size={16} color="#ef4444" /> Delay Classification Distribution
          </div>
          {distribution.length === 0 ? (
            <EmptyState
              icon={ShieldAlert}
              title="All active orders on schedule"
              description="No SLA violations or telemetry anomalies are currently detected."
            />
          ) : (
            <div style={{ width: '100%', height: 260 }}>
              <ResponsiveContainer>
                <BarChart data={distribution}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#293548" />
                  <XAxis dataKey="reason" stroke="#94a3b8" fontSize={11} />
                  <YAxis stroke="#94a3b8" fontSize={11} allowDecimals={false} />
                  <Tooltip contentStyle={{ backgroundColor: '#111827', border: '1px solid #293548', borderRadius: 8, color: '#f8fafc' }} />
                  <Bar dataKey="count" name="Delayed Orders" fill="#ef4444" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="card">
          <div style={{ fontWeight: 600, marginBottom: 10 }}>Recommended Operational Actions</div>
          {delayed.length === 0 ? (
            <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>No operational escalations required right now.</div>
          ) : (
            <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
              {delayed.slice(0, 6).map((d) => (
                <li key={d.order_id} className="card-elevated" style={{ padding: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13, color: '#fdba74' }}>{d.recommended_action.replace(/_/g, ' ')}</div>
                    <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                      Order {d.order_id} · +{d.predicted_delay_minutes} min
                    </div>
                  </div>
                  <button type="button" className="btn btn-sm" onClick={() => onInspectOrder?.(d.order_id)}>
                    Inspect
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="card">
        <div style={{ fontWeight: 600, marginBottom: 14 }}>Active Delay Alerts & Evidence ({delayed.length})</div>
        {delayed.length === 0 ? (
          <EmptyState title="No delayed orders" description="Click 'Run Tomato Sense Scan' to evaluate all active orders." />
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: 14 }}>
            {delayed.map((d) => (
              <div
                key={d.order_id}
                className="card-elevated"
                style={{ borderColor: 'rgba(239, 68, 68, 0.35)', display: 'flex', flexDirection: 'column', gap: 10 }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700, color: '#fca5a5', fontSize: 13 }}>
                    <AlertTriangle size={15} /> {d.reason}
                  </span>
                  <StatusBadge status="READY" label={`+${d.predicted_delay_minutes} min`} />
                </div>

                <div className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  Order: {d.order_id}
                </div>

                <div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: 4 }}>
                    Telemetry Evidence
                  </div>
                  <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, color: 'var(--text-primary)' }}>
                    {(d.evidence || []).map((ev, i) => (
                      <li key={i} style={{ marginBottom: 3 }}>{ev}</li>
                    ))}
                  </ul>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 6, borderTop: '1px solid var(--border)' }}>
                  <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    Action: <strong>{d.recommended_action}</strong>
                  </span>
                  <button type="button" className="btn btn-sm" onClick={() => onInspectOrder?.(d.order_id)}>
                    Open Order
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
