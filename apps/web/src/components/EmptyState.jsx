import { Inbox } from 'lucide-react';

export function EmptyState({ icon: Icon = Inbox, title = 'No data available', description, action }) {
  return (
    <div style={{ textAlign: 'center', padding: '36px 20px', color: 'var(--text-secondary)' }}>
      <div
        style={{
          width: 44,
          height: 44,
          borderRadius: 10,
          background: 'var(--bg-elevated)',
          border: '1px solid var(--border)',
          display: 'grid',
          placeItems: 'center',
          margin: '0 auto 12px',
          color: 'var(--text-muted)',
        }}
      >
        <Icon size={20} aria-hidden="true" />
      </div>
      <div style={{ fontWeight: 600, color: 'var(--text-primary)', marginBottom: 4 }}>{title}</div>
      {description && <div style={{ fontSize: 13, maxWidth: 420, margin: '0 auto' }}>{description}</div>}
      {action && <div style={{ marginTop: 14 }}>{action}</div>}
    </div>
  );
}
