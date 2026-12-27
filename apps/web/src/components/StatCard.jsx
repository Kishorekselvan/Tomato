export function StatCard({ label, value, description, icon: Icon, tone = 'info', badge }) {
  const toneColors = {
    info: '#38bdf8',
    red: '#ef4444',
    orange: '#f97316',
    success: '#22c55e',
    warning: '#f59e0b',
    error: '#f87171',
  };
  const accent = toneColors[tone] || toneColors.info;

  return (
    <div className="card stat-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
          {label}
        </span>
        {Icon && (
          <span
            style={{
              width: 32,
              height: 32,
              borderRadius: 8,
              background: `${accent}1a`,
              color: accent,
              display: 'grid',
              placeItems: 'center',
              flexShrink: 0,
            }}
          >
            <Icon size={16} aria-hidden="true" />
          </span>
        )}
      </div>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
        <span style={{ fontSize: 28, fontWeight: 700, letterSpacing: '-0.02em', color: 'var(--text-primary)' }}>
          {value ?? 'Unavailable'}
        </span>
        {badge}
      </div>
      {description && <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{description}</div>}
    </div>
  );
}
