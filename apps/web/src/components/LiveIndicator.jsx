export function LiveIndicator({ connected, label }) {
  const color = connected ? 'var(--success)' : 'var(--warning)';
  return (
    <span
      role="status"
      aria-live="polite"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 7,
        padding: '4px 10px',
        borderRadius: 999,
        fontSize: 12,
        fontWeight: 500,
        background: connected ? 'rgba(34, 197, 94, 0.12)' : 'rgba(245, 158, 11, 0.12)',
        border: `1px solid ${connected ? 'rgba(34, 197, 94, 0.3)' : 'rgba(245, 158, 11, 0.3)'}`,
        color: connected ? '#86efac' : '#fcd34d',
      }}
    >
      <span className="live-dot" style={{ background: color }} />
      {label || (connected ? 'Live' : 'Reconnecting')}
    </span>
  );
}
