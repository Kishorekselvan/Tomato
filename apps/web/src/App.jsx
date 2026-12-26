import { OpsProvider, useOps } from './context/OpsContext.jsx';
import { LoginPage } from './pages/LoginPage.jsx';
import { OperationsDashboard } from './dashboards/OperationsDashboard.jsx';

function Shell() {
  const { token } = useOps();
  return token ? <OperationsDashboard /> : <LoginPage />;
}

export default function App() {
  return (
    <OpsProvider>
      <Shell />
    </OpsProvider>
  );
}
