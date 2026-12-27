import { useState } from 'react';
import { OpsProvider, useOps } from './context/OpsContext.jsx';
import { ErrorBoundary } from './components/ErrorBoundary.jsx';
import { ErrorState } from './components/ErrorState.jsx';
import { AppSidebar, NAV_ITEMS } from './components/AppSidebar.jsx';
import { TopNavbar } from './components/TopNavbar.jsx';
import { LoginPage } from './pages/LoginPage.jsx';
import { OverviewPage } from './pages/OverviewPage.jsx';
import { LiveOrdersPage } from './pages/LiveOrdersPage.jsx';
import { DispatchMapPage } from './pages/DispatchMapPage.jsx';
import { RidersPage } from './pages/RidersPage.jsx';
import { RestaurantsPage } from './pages/RestaurantsPage.jsx';
import { TomatoSensePage } from './pages/TomatoSensePage.jsx';
import { IntelligenceAssistantPage } from './pages/IntelligenceAssistantPage.jsx';
import { SettingsPage } from './pages/SettingsPage.jsx';

function Workspace() {
  const { token, setToken, user, eventsLog, connected, error, refresh, globalSearch, setGlobalSearch } = useOps();
  const [activePage, setActivePage] = useState('overview');
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [inspectOrderId, setInspectOrderId] = useState(null);

  if (!token) {
    return <LoginPage />;
  }

  const currentNav = NAV_ITEMS.find((n) => n.id === activePage) || NAV_ITEMS[0];

  const openOrder = (orderId) => {
    setInspectOrderId(orderId);
    setActivePage('orders');
  };

  const renderPage = () => {
    switch (activePage) {
      case 'overview':
        return <OverviewPage onSelectOrder={openOrder} />;
      case 'orders':
        return <LiveOrdersPage initialOrderId={inspectOrderId} onClearInitialOrder={() => setInspectOrderId(null)} />;
      case 'dispatch':
        return <DispatchMapPage />;
      case 'riders':
        return <RidersPage />;
      case 'restaurants':
        return <RestaurantsPage />;
      case 'sense':
        return <TomatoSensePage onInspectOrder={openOrder} />;
      case 'assistant':
        return <IntelligenceAssistantPage />;
      case 'settings':
        return <SettingsPage />;
      default:
        return <OverviewPage onSelectOrder={openOrder} />;
    }
  };

  return (
    <div className="app-shell">
      <AppSidebar
        activePage={activePage}
        onNavigate={setActivePage}
        collapsed={collapsed}
        onToggleCollapse={() => setCollapsed((c) => !c)}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
        user={user}
        onSignOut={() => setToken('')}
      />

      <div className={`app-main ${collapsed ? 'sidebar-collapsed' : ''}`}>
        <TopNavbar
          pageTitle={currentNav.label}
          connected={connected}
          eventsLog={eventsLog}
          globalSearch={globalSearch}
          onGlobalSearch={setGlobalSearch}
          onOpenMobileMenu={() => setMobileOpen(true)}
          onRefresh={refresh}
          user={user}
          onSignOut={() => setToken('')}
        />

        {error && (
          <div style={{ padding: '16px 24px 0' }}>
            <ErrorState title="API Connectivity Issue" message={error} onRetry={refresh} />
          </div>
        )}

        <ErrorBoundary>{renderPage()}</ErrorBoundary>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <OpsProvider>
      <Workspace />
    </OpsProvider>
  );
}
