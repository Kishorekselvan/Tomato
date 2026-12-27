import { useEffect } from 'react';
import { X } from 'lucide-react';

export function DetailDrawer({ open, title, subtitle, onClose, children }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="drawer-backdrop" role="dialog" aria-modal="true" aria-label={title} onClick={onClose}>
      <div className="drawer-panel" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, borderBottom: '1px solid var(--border)', paddingBottom: 14 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>{title}</h2>
            {subtitle && <div className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 3 }}>{subtitle}</div>}
          </div>
          <button type="button" className="btn btn-icon" onClick={onClose} aria-label="Close drawer">
            <X size={16} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
