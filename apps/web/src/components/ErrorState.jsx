import { AlertTriangle, RefreshCw } from 'lucide-react';

export function ErrorState({ title = 'Unable to load data', message, onRetry }) {
  return (
    <div
      role="alert"
      className="card"
      style={{
        borderColor: 'rgba(248, 113, 113, 0.4)',
        background: 'rgba(248, 113, 113, 0.08)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 14,
        flexWrap: 'wrap',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <AlertTriangle size={20} color="#f87171" aria-hidden="true" />
        <div>
          <div style={{ fontWeight: 600, color: '#fca5a5' }}>{title}</div>
          {message && <div style={{ fontSize: 13, color: 'var(--text-secondary)', marginTop: 2 }}>{message}</div>}
        </div>
      </div>
      {onRetry && (
        <button type="button" className="btn btn-sm" onClick={onRetry}>
          <RefreshCw size={14} /> Retry
        </button>
      )}
    </div>
  );
}
