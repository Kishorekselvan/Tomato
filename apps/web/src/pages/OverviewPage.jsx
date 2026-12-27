import { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bike,
  CheckCircle2,
  Clock,
  Package,
  ShoppingBag,
  TrendingUp,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useOps } from '../context/OpsContext.jsx';
import { PageHeader } from '../components/PageHeader.jsx';
import { StatCard } from '../components/StatCard.jsx';
import { StatusBadge } from '../components/StatusBadge.jsx';
import { DataTable } from '../components/DataTable.jsx';
import { SearchInput } from '../components/SearchInput.jsx';
import { FilterDropdown } from '../components/FilterDropdown.jsx';
import { LoadingSkeleton } from '../components/LoadingSkeleton.jsx';
import { EmptyState } from '../components/EmptyState.jsx';

const TOOLTIP_STYLE = {
  backgroundColor: '#111827',
  border: '1px solid #293548',
  borderRadius: 8,
  color: '#f8fafc',
  fontSize: 12,
};

export function OverviewPage({ onSelectOrder }) {
  const { overview, restaurants, loading, globalSearch } = useOps();
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [localSearch, setLocalSearch] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 8;

  const restMap = useMemo(() => new Map(restaurants.map((r) => [r.id, r.name])), [restaurants]);
  const m = overview?.metrics;

  const statusData = useMemo(() => {
    const dist = overview?.status_distribution || {};
    return Object.entries(dist).map(([status, count]) => ({ status: status.replace(/_/g, ' '), count }));
  }, [overview]);

  const riderUtilData = useMemo(() => {
    const riders = overview?.riders || [];
    const available = riders.filter((r) => r.online && r.active_orders === 0).length;
    const busy = riders.filter((r) => r.online && r.active_orders > 0).length;
    const offline = riders.filter((r) => !r.online).length;
    return [
      { name: 'Available', value: available, color: '#22c55e' },
      { name: 'Busy', value: busy, color: '#f97316' },
      { name: 'Offline', value: offline, color: '#64748b' },
    ].filter((d) => d.value > 0);
  }, [overview]);

  const delayDistData = useMemo(() => {
    const counts = {};
    for (const d of overview?.delayed_orders || []) {
      counts[d.reason] = (counts[d.reason] || 0) + 1;
    }
    return Object.entries(counts).map(([reason, count]) => ({
      reason: reason.replace(/_DELAY$/, '').replace(/_/g, ' '),
      count,
    }));
  }, [overview]);

  const filteredOrders = useMemo(() => {
    const q = (localSearch || globalSearch).trim().toLowerCase();
    const list = overview?.recent_orders || overview?.orders || [];
    return list.filter((o) => {
      if (statusFilter !== 'ALL' && o.status !== statusFilter) return false;
      if (!q) return true;
      const restName = (restMap.get(o.restaurant_id) || '').toLowerCase();
      return (
        o.id.toLowerCase().includes(q) ||
        (o.customer_id || '').toLowerCase().includes(q) ||
        (o.rider_name || o.rider_id || '').toLowerCase().includes(q) ||
        restName.includes(q)
      );
    });
  }, [overview, statusFilter, localSearch, globalSearch, restMap]);

  const totalPages = Math.max(1, Math.ceil(filteredOrders.length / pageSize));
  const pagedOrders = filteredOrders.slice((page - 1) * pageSize, page * pageSize);

  if (loading && !overview) {
    return (
      <div className="page-container">
        <LoadingSkeleton rows={6} height={36} />
      </div>
    );
  }

  return (
    <div className="page-container">
      <PageHeader
        title="Operations Overview"
        subtitle="Real-time city dispatch health, rider utilization, and delivery SLA performance."
      />

      <div className="kpi-grid">
        <StatCard
          label="Total Orders"
          value={m?.total_orders ?? 'Unavailable'}
          description="All orders persisted in MongoDB"
          icon={ShoppingBag}
          tone="info"
        />
        <StatCard
          label="Active Orders"
          value={m?.active_orders ?? 'Unavailable'}
          description={`${m?.awaiting_assignment ?? 0} awaiting rider assignment`}
          icon={Package}
          tone="orange"
        />
        <StatCard
          label="Orders Delivered"
          value={m?.delivered_orders ?? 'Unavailable'}
          description="Completed end-to-end deliveries"
          icon={CheckCircle2}
          tone="success"
        />
        <StatCard
          label="Available Riders"
          value={m?.available_riders ?? 'Unavailable'}
          description={`${m?.available_capacity ?? 0} / ${m?.total_capacity ?? 0} free capacity slots`}
          icon={Bike}
          tone="success"
        />
        <StatCard
          label="Busy Riders"
          value={m?.busy_riders ?? 'Unavailable'}
          description={`${m?.online_riders ?? 0} online of ${m?.total_riders ?? 0} total`}
          icon={Activity}
          tone="warning"
        />
        <StatCard
          label="Avg Delivery Time"
          value={m?.average_delivery_minutes != null ? `${m.average_delivery_minutes} min` : 'Unavailable'}
          description="Placed to delivered average"
          icon={Clock}
          tone="info"
        />
        <StatCard
          label="Delayed Orders"
          value={m?.delayed_orders ?? 'Unavailable'}
          description="Flagged by Tomato Sense"
          icon={AlertTriangle}
          tone={m?.delayed_orders > 0 ? 'error' : 'success'}
        />
        <StatCard
          label="Dispatch Success Rate"
          value={m?.assignment_success_rate != null ? `${m.assignment_success_rate}%` : 'Unavailable'}
          description={`${m?.pending_offers ?? 0} active pending offers`}
          icon={TrendingUp}
          tone="red"
        />
      </div>

      <div className="charts-grid">
        <div className="card">
          <div style={{ fontWeight: 600, marginBottom: 12 }}>Orders Over Time (Last 24h)</div>
          {(overview?.orders_over_time || []).length === 0 ? (
            <EmptyState title="No hourly order volume yet" description="Orders placed in the last 24 hours will chart here." />
          ) : (
            <div style={{ width: '100%', height: 240 }}>
              <ResponsiveContainer>
                <AreaChart data={overview.orders_over_time}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#293548" />
                  <XAxis dataKey="hour" stroke="#94a3b8" fontSize={11} />
                  <YAxis stroke="#94a3b8" fontSize={11} allowDecimals={false} />
                  <Tooltip contentStyle={TOOLTIP_STYLE} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Area type="monotone" dataKey="orders" name="Total Orders" stroke="#ef4444" fill="rgba(239,68,68,0.22)" />
                  <Area type="monotone" dataKey="delivered" name="Delivered" stroke="#22c55e" fill="rgba(34,197,94,0.18)" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="card">
          <div style={{ fontWeight: 600, marginBottom: 12 }}>Delivery Status Distribution</div>
          {statusData.length === 0 ? (
            <EmptyState title="No orders recorded" description="Status distribution will populate as orders are created." />
          ) : (
            <div style={{ width: '100%', height: 240 }}>
              <ResponsiveContainer>
                <BarChart data={statusData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#293548" />
                  <XAxis dataKey="status" stroke="#94a3b8" fontSize={11} />
                  <YAxis stroke="#94a3b8" fontSize={11} allowDecimals={false} />
                  <Tooltip contentStyle={TOOLTIP_STYLE} />
                  <Bar dataKey="count" name="Orders" fill="#f97316" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="card">
          <div style={{ fontWeight: 600, marginBottom: 12 }}>Rider Fleet Utilization</div>
          {riderUtilData.length === 0 ? (
            <EmptyState title="No riders registered" description="Rider utilization appears once riders are seeded or registered." />
          ) : (
            <div style={{ width: '100%', height: 240 }}>
              <ResponsiveContainer>
                <PieChart>
                  <Pie data={riderUtilData} dataKey="value" nameKey="name" innerRadius={52} outerRadius={84} paddingAngle={3}>
                    {riderUtilData.map((entry) => (
                      <Cell key={entry.name} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip contentStyle={TOOLTIP_STYLE} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="card">
          <div style={{ fontWeight: 600, marginBottom: 12 }}>Tomato Sense Delay Distribution</div>
          {delayDistData.length === 0 ? (
            <EmptyState title="No active delay alerts" description="All monitored orders are currently within SLA thresholds." />
          ) : (
            <div style={{ width: '100%', height: 240 }}>
              <ResponsiveContainer>
                <BarChart data={delayDistData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#293548" />
                  <XAxis dataKey="reason" stroke="#94a3b8" fontSize={11} />
                  <YAxis stroke="#94a3b8" fontSize={11} allowDecimals={false} />
                  <Tooltip contentStyle={TOOLTIP_STYLE} />
                  <Bar dataKey="count" name="Delayed Orders" fill="#ef4444" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <div style={{ fontWeight: 600, fontSize: 15 }}>Recent Orders</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
            <SearchInput value={localSearch} onChange={(v) => { setLocalSearch(v); setPage(1); }} placeholder="Search order, restaurant, rider..." />
            <FilterDropdown
              value={statusFilter}
              onChange={(v) => { setStatusFilter(v); setPage(1); }}
              options={[
                { value: 'ALL', label: 'All Statuses' },
                { value: 'PENDING_PAYMENT', label: 'PENDING_PAYMENT' },
                { value: 'PLACED', label: 'PLACED' },
                { value: 'ACCEPTED', label: 'ACCEPTED' },
                { value: 'READY', label: 'READY' },
                { value: 'PICKED_UP', label: 'PICKED_UP' },
                { value: 'DELIVERED', label: 'DELIVERED' },
                { value: 'CANCELLED', label: 'CANCELLED' },
              ]}
            />
          </div>
        </div>

        <DataTable
          rows={pagedOrders}
          onRowClick={(row) => onSelectOrder?.(row.id)}
          emptyTitle="No matching orders"
          emptyDescription="Try clearing your search or status filter."
          columns={[
            { key: 'id', label: 'Order ID', render: (r) => <span className="mono">{r.id.slice(-8)}</span> },
            { key: 'customer', label: 'Customer', render: (r) => <span className="mono">{r.customer_id ? r.customer_id.slice(-6) : '—'}</span> },
            { key: 'restaurant', label: 'Restaurant', render: (r) => restMap.get(r.restaurant_id) || (r.restaurant_id ? r.restaurant_id.slice(-6) : '—') },
            { key: 'rider', label: 'Rider', render: (r) => r.rider_name || (r.rider_id ? r.rider_id.slice(-6) : 'Unassigned') },
            { key: 'total', label: 'Amount', render: (r) => `${r.currency || 'INR'} ${r.total}` },
            { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
            { key: 'created_at', label: 'Created', render: (r) => new Date(r.created_at).toLocaleTimeString() },
            {
              key: 'actions',
              label: 'Actions',
              render: (r) => (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectOrder?.(r.id);
                  }}
                >
                  Inspect
                </button>
              ),
            },
          ]}
        />

        {filteredOrders.length > pageSize && (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, color: 'var(--text-secondary)' }}>
            <span>
              Page {page} of {totalPages} ({filteredOrders.length} orders)
            </span>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="btn btn-sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                Previous
              </button>
              <button type="button" className="btn btn-sm" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
                Next
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
