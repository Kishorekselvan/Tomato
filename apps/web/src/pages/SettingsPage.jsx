import { useEffect, useState } from 'react';
import { CheckCircle2, RefreshCw, XCircle } from 'lucide-react';
import { api, getApiBaseUrl } from '../services/api.js';
import { useOps } from '../context/OpsContext.jsx';
import { PageHeader } from '../components/PageHeader.jsx';
import { LiveIndicator } from '../components/LiveIndicator.jsx';

export function SettingsPage() {
  const { user, connected, setToken } = useOps();
  const [health, setHealth] = useState(null);
  const [ready, setReady] = useState(null);
  const [checking, setChecking] = useState(false);

  const checkSystem = async () => {
    setChecking(true);
    try {
      const [h, r] = await Promise.all([api.health().catch(() => null), api.ready().catch(() => null)]);
      setHealth(h);
      setReady(r);
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    checkSystem();
  }, []);

  return (
    <div className="page-container">
      <PageHeader
        title="System Settings & Diagnostics"
        subtitle="Inspect authenticated operator profile, backend readiness, and realtime Socket.IO connectivity."
        actions={
          <button type="button" className="btn" onClick={checkSystem} disabled={checking}>
            <RefreshCw size={14} /> {checking ? 'Checking...' : 'Check Health'}
          </button>
        }
      />

      <div className="charts-grid">
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <h3 style={{ margin: 0, fontSize: 16 }}>Operator Account</h3>
          <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
            <div>Name: <strong style={{ color: 'var(--text-primary)' }}>{user?.name || '—'}</strong></div>
            <div style={{ marginTop: 6 }}>Email: <strong style={{ color: 'var(--text-primary)' }}>{user?.email || '—'}</strong></div>
            <div style={{ marginTop: 6 }}>Role: <strong style={{ color: 'var(--text-primary)' }}>{user?.role || 'ADMIN'}</strong></div>
            <div style={{ marginTop: 6 }}>User ID: <span className="mono">{user?.id || '—'}</span></div>
          </div>
          <div>
            <button type="button" className="btn btn-primary" onClick={() => setToken('')}>
              Sign Out
            </button>
          </div>
        </div>

        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <h3 style={{ margin: 0, fontSize: 16 }}>Backend & Realtime Connectivity</h3>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 13 }}>
            <span>API Origin</span>
            <span className="mono">{getApiBaseUrl() || '(same-origin proxy)'}</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 13 }}>
            <span>Socket.IO</span>
            <LiveIndicator connected={connected} />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 13 }}>
            <span>API Health (/health)</span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: health?.status === 'ok' ? 'var(--success)' : 'var(--error)' }}>
              {health?.status === 'ok' ? <CheckCircle2 size={15} /> : <XCircle size={15} />}
              {health?.status === 'ok' ? `OK (${health.uptime_sec}s)` : 'Unavailable'}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 13 }}>
            <span>MongoDB Replica Set</span>
            <span style={{ color: ready?.checks?.mongodb ? 'var(--success)' : 'var(--error)' }}>
              {ready?.checks?.mongodb ? 'Connected' : 'Unavailable'}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 13 }}>
            <span>Redis GEO / BullMQ</span>
            <span style={{ color: ready?.checks?.redis ? 'var(--success)' : 'var(--error)' }}>
              {ready?.checks?.redis ? 'Connected' : 'Unavailable'}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
