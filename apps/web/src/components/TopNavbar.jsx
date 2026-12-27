import { useState } from 'react';
import { Bell, LogOut, Menu, RefreshCw } from 'lucide-react';
import { LiveIndicator } from './LiveIndicator.jsx';
import { SearchInput } from './SearchInput.jsx';
import { NotificationPanel } from './NotificationPanel.jsx';

export function TopNavbar({ pageTitle, connected, eventsLog, globalSearch, onGlobalSearch, onOpenMobileMenu, onRefresh, user, onSignOut }) {
  const [showNotifications, setShowNotifications] = useState(false);

  return (
    <header className="top-navbar">
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
        <button
          type="button"
          className="btn btn-icon mobile-only"
          onClick={onOpenMobileMenu}
          aria-label="Open menu"
        >
          <Menu size={18} />
        </button>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <span className="desktop-only" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            Tomato Live /
          </span>
          <span style={{ fontWeight: 600, fontSize: 15, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {pageTitle}
          </span>
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <div className="desktop-only">
          <SearchInput
            value={globalSearch}
            onChange={onGlobalSearch}
            placeholder="Filter orders or riders..."
            ariaLabel="Global search"
          />
        </div>

        <LiveIndicator connected={connected} />

        <button type="button" className="btn btn-icon" onClick={onRefresh} title="Refresh data" aria-label="Refresh data">
          <RefreshCw size={15} />
        </button>

        <div style={{ position: 'relative' }}>
          <button
            type="button"
            className="btn btn-icon"
            onClick={() => setShowNotifications((s) => !s)}
            aria-label="Notifications"
            title="Live Event Stream"
          >
            <Bell size={15} />
            {eventsLog.length > 0 && (
              <span
                style={{
                  position: 'absolute',
                  top: 5,
                  right: 6,
                  width: 7,
                  height: 7,
                  borderRadius: '50%',
                  background: 'var(--accent-red)',
                }}
              />
            )}
          </button>
        </div>

        <button
          type="button"
          className="btn btn-sm desktop-only"
          onClick={onSignOut}
          title={user?.email || 'Sign out'}
        >
          <LogOut size={14} /> Sign Out
        </button>
      </div>

      {showNotifications && <NotificationPanel events={eventsLog} onClose={() => setShowNotifications(false)} />}
    </header>
  );
}
