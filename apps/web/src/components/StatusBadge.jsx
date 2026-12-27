const PALETTE = {
  PENDING_PAYMENT: { bg: 'rgba(148, 163, 184, 0.14)', color: '#cbd5e1', border: 'rgba(148, 163, 184, 0.3)' },
  PLACED: { bg: 'rgba(56, 189, 248, 0.14)', color: '#7dd3fc', border: 'rgba(56, 189, 248, 0.32)' },
  ACCEPTED: { bg: 'rgba(168, 85, 247, 0.14)', color: '#d8b4fe', border: 'rgba(168, 85, 247, 0.32)' },
  READY: { bg: 'rgba(249, 115, 22, 0.16)', color: '#fdba74', border: 'rgba(249, 115, 22, 0.35)' },
  PICKED_UP: { bg: 'rgba(245, 158, 11, 0.16)', color: '#fcd34d', border: 'rgba(245, 158, 11, 0.35)' },
  DELIVERED: { bg: 'rgba(34, 197, 94, 0.15)', color: '#86efac', border: 'rgba(34, 197, 94, 0.35)' },
  CANCELLED: { bg: 'rgba(248, 113, 113, 0.15)', color: '#fca5a5', border: 'rgba(248, 113, 113, 0.35)' },
  AVAILABLE: { bg: 'rgba(34, 197, 94, 0.15)', color: '#86efac', border: 'rgba(34, 197, 94, 0.35)' },
  PARTIAL: { bg: 'rgba(245, 158, 11, 0.16)', color: '#fcd34d', border: 'rgba(245, 158, 11, 0.35)' },
  BUSY: { bg: 'rgba(249, 115, 22, 0.16)', color: '#fdba74', border: 'rgba(249, 115, 22, 0.35)' },
  FULL: { bg: 'rgba(239, 68, 68, 0.16)', color: '#fca5a5', border: 'rgba(239, 68, 68, 0.35)' },
  OFFLINE: { bg: 'rgba(100, 116, 139, 0.18)', color: '#94a3b8', border: 'rgba(100, 116, 139, 0.3)' },
  OPEN: { bg: 'rgba(34, 197, 94, 0.15)', color: '#86efac', border: 'rgba(34, 197, 94, 0.35)' },
  CLOSED: { bg: 'rgba(248, 113, 113, 0.15)', color: '#fca5a5', border: 'rgba(248, 113, 113, 0.35)' },
};

export function StatusBadge({ status, label }) {
  const key = String(status || 'UNKNOWN').toUpperCase();
  const s = PALETTE[key] || { bg: 'rgba(148, 163, 184, 0.14)', color: '#cbd5e1', border: 'rgba(148, 163, 184, 0.3)' };
  return (
    <span
      className="badge"
      style={{ background: s.bg, color: s.color, border: `1px solid ${s.border}` }}
    >
      {label || key.replace(/_/g, ' ')}
    </span>
  );
}
