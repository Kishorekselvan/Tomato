import {
  Activity,
  Bike,
  Bot,
  ChevronLeft,
  ChevronRight,
  LayoutDashboard,
  MapPin,
  Package,
  Settings,
  Store,
  X,
} from 'lucide-react';

export const NAV_ITEMS = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'orders', label: 'Live Orders', icon: Package },
  { id: 'dispatch', label: 'Dispatch & Map', icon: MapPin },
  { id: 'riders', label: 'Riders', icon: Bike },
  { id: 'restaurants', label: 'Restaurants', icon: Store },
  { id: 'sense', label: 'Tomato Sense', icon: Activity },
  { id: 'assistant', label: 'Intelligence', icon: Bot },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function AppSidebar({ activePage, onNavigate, collapsed, onToggleCollapse, mobileOpen, onCloseMobile, user, onSignOut }) {
  return (
    <>
      {mobileOpen && (
        <div
          className="mobile-only"
          onClick={onCloseMobile}
          style={{ position: 'fixed', inset: 0, background: 'rgba(2,6,23,0.65)', zIndex: 35 }}
        />
      )}
      <aside
        className={`app-sidebar ${collapsed ? 'collapsed' : ''} ${mobileOpen ? 'mobile-open' : ''}`}
        aria-label="Primary Navigation"
      >
        <div
          style={{
            height: 60,
            padding: '0 14px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderBottom: '1px solid var(--border)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, overflow: 'hidden' }}>
            <div
              style={{
                width: 34,
                height: 34,
                borderRadius: 9,
                background: 'linear-gradient(135deg, #ef4444, #f97316)',
                display: 'grid',
                placeItems: 'center',
                fontWeight: 800,
                color: '#fff',
                flexShrink: 0,
              }}
            >
              T
            </div>
            {!collapsed && (
              <div style={{ whiteSpace: 'nowrap' }}>
                <div style={{ fontWeight: 700, fontSize: 15, letterSpacing: '-0.02em' }}>Tomato Live</div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Operations Cloud</div>
              </div>
            )}
          </div>

          <button
            type="button"
            className="btn btn-icon desktop-only"
            onClick={onToggleCollapse}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {collapsed ? <ChevronRight size={15} /> : <ChevronLeft size={15} />}
          </button>

          <button
            type="button"
            className="btn btn-icon mobile-only"
            onClick={onCloseMobile}
            aria-label="Close navigation"
          >
            <X size={16} />
          </button>
        </div>

        <nav style={{ flex: 1, padding: '12px 10px', display: 'flex', flexDirection: 'column', gap: 4, overflowY: 'auto' }}>
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activePage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`nav-item ${active ? 'active' : ''}`}
                onClick={() => {
                  onNavigate(item.id);
                  onCloseMobile();
                }}
                title={collapsed ? item.label : undefined}
                aria-current={active ? 'page' : undefined}
                style={{ justifyContent: collapsed ? 'center' : 'flex-start' }}
              >
                <Icon size={18} aria-hidden="true" style={{ flexShrink: 0 }} />
                {!collapsed && <span>{item.label}</span>}
              </button>
            );
          })}
        </nav>

        <div style={{ padding: 12, borderTop: '1px solid var(--border)' }}>
          {!collapsed ? (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {user?.name || 'Ops Admin'}
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {user?.email || user?.role || 'ADMIN'}
                </div>
              </div>
              <button type="button" className="btn btn-sm" onClick={onSignOut}>
                Logout
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="btn btn-icon"
              onClick={onSignOut}
              title="Sign out"
              aria-label="Sign out"
              style={{ width: '100%' }}
            >
              <span style={{ fontSize: 11, fontWeight: 700 }}>{(user?.name || 'A')[0].toUpperCase()}</span>
            </button>
          )}
        </div>
      </aside>
    </>
  );
}
