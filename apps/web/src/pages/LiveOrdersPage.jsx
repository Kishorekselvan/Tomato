import { useEffect, useMemo, useState } from 'react';
import { api } from '../services/api.js';
import { useOps } from '../context/OpsContext.jsx';
import { PageHeader } from '../components/PageHeader.jsx';
import { SearchInput } from '../components/SearchInput.jsx';
import { FilterDropdown } from '../components/FilterDropdown.jsx';
import { DataTable } from '../components/DataTable.jsx';
import { StatusBadge } from '../components/StatusBadge.jsx';
import { DetailDrawer } from '../components/DetailDrawer.jsx';
import { OrderTimeline } from '../components/OrderTimeline.jsx';
import { ConfirmDialog } from '../components/ConfirmDialog.jsx';
import { LoadingSkeleton } from '../components/LoadingSkeleton.jsx';
import { ErrorState } from '../components/ErrorState.jsx';

export function LiveOrdersPage({ initialOrderId = null, onClearInitialOrder }) {
  const { token, overview, restaurants, loading, eventsLog, globalSearch, refresh } = useOps();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [restaurantFilter, setRestaurantFilter] = useState('ALL');
  const [dateFilter, setDateFilter] = useState('ALL');
  const [sortOrder, setSortOrder] = useState('newest');
  const [page, setPage] = useState(1);
  const pageSize = 10;
  const [selectedOrderId, setSelectedOrderId] = useState(initialOrderId);
  const [orderDetail, setOrderDetail] = useState(null);
  const [timeline, setTimeline] = useState([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  useEffect(() => {
    if (initialOrderId) {
      setSelectedOrderId(initialOrderId);
      onClearInitialOrder?.();
    }
  }, [initialOrderId, onClearInitialOrder]);

  const restMap = useMemo(() => new Map(restaurants.map((r) => [r.id, r.name])), [restaurants]);

  useEffect(() => {
    if (!selectedOrderId || !token) return undefined;
    let active = true;
    setDetailLoading(true);
    setDetailError('');
    Promise.all([api.orderById(token, selectedOrderId), api.orderTimeline(token, selectedOrderId)])
      .then(([ord, tl]) => {
        if (!active) return;
        setOrderDetail(ord);
        setTimeline(tl.events || []);
      })
      .catch((err) => {
        if (active) setDetailError(err.message);
      })
      .finally(() => {
        if (active) setDetailLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedOrderId, token, eventsLog.length]);

  const rows = useMemo(() => {
    const q = (search || globalSearch).trim().toLowerCase();
    const nowMs = Date.now();
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const list = [...(overview?.recent_orders || overview?.orders || [])];
    const filtered = list.filter((o) => {
      if (statusFilter !== 'ALL' && o.status !== statusFilter) return false;
      if (restaurantFilter !== 'ALL' && o.restaurant_id !== restaurantFilter) return false;
      if (dateFilter !== 'ALL' && o.created_at) {
        const createdMs = new Date(o.created_at).getTime();
        if (dateFilter === 'TODAY' && createdMs < startOfToday.getTime()) return false;
        if (dateFilter === 'LAST_24H' && nowMs - createdMs > 24 * 3600_000) return false;
        if (dateFilter === 'LAST_7D' && nowMs - createdMs > 7 * 24 * 3600_000) return false;
      }
      if (!q) return true;
      return o.id.toLowerCase().includes(q) || (o.rider_name || o.rider_id || '').toLowerCase().includes(q);
    });
    filtered.sort((a, b) => {
      const da = new Date(a.created_at).getTime();
      const db = new Date(b.created_at).getTime();
      return sortOrder === 'newest' ? db - da : da - db;
    });
    return filtered;
  }, [overview, search, globalSearch, statusFilter, restaurantFilter, dateFilter, sortOrder]);

  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  const pagedRows = rows.slice((page - 1) * pageSize, page * pageSize);

  if (loading && !overview) {
    return (
      <div className="page-container">
        <LoadingSkeleton rows={6} height={36} />
      </div>
    );
  }

  const handleCancelOrder = async () => {
    if (!orderDetail) return;
    setCancelling(true);
    try {
      await api.transitionOrder(token, orderDetail.id, 'CANCELLED', 'Cancelled by operations administrator');
      setCancelOpen(false);
      await refresh();
      const [ord, tl] = await Promise.all([api.orderById(token, orderDetail.id), api.orderTimeline(token, orderDetail.id)]);
      setOrderDetail(ord);
      setTimeline(tl.events || []);
    } catch (err) {
      setDetailError(err.message);
      setCancelOpen(false);
    } finally {
      setCancelling(false);
    }
  };

  return (
    <div className="page-container">
      <PageHeader
        title="Live Orders"
        subtitle="Inspect order lifecycles, filter by status or restaurant, and view real-time Socket.IO transitions."
      />

      <div className="card" style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
        <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder="Search by order ID or rider..." />
        <FilterDropdown
          label="Status"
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
        <FilterDropdown
          label="Restaurant"
          value={restaurantFilter}
          onChange={(v) => { setRestaurantFilter(v); setPage(1); }}
          options={[
            { value: 'ALL', label: 'All Restaurants' },
            ...restaurants.map((r) => ({ value: r.id, label: r.name })),
          ]}
        />
        <FilterDropdown
          label="Date"
          value={dateFilter}
          onChange={(v) => { setDateFilter(v); setPage(1); }}
          options={[
            { value: 'ALL', label: 'All Dates' },
            { value: 'TODAY', label: 'Today' },
            { value: 'LAST_24H', label: 'Last 24 Hours' },
            { value: 'LAST_7D', label: 'Last 7 Days' },
          ]}
        />
        <FilterDropdown
          label="Sort"
          value={sortOrder}
          onChange={(v) => { setSortOrder(v); setPage(1); }}
          options={[
            { value: 'newest', label: 'Newest First' },
            { value: 'oldest', label: 'Oldest First' },
          ]}
        />
      </div>

      <div className="card">
        <DataTable
          rows={pagedRows}
          onRowClick={(r) => setSelectedOrderId(r.id)}
          emptyTitle="No orders match the active filters"
          emptyDescription="Adjust status, restaurant, date, or search filters to view orders."
          columns={[
            { key: 'id', label: 'Order ID', render: (r) => <span className="mono">{r.id}</span> },
            { key: 'restaurant', label: 'Restaurant', render: (r) => restMap.get(r.restaurant_id) || r.restaurant_id?.slice(-6) || '—' },
            { key: 'rider', label: 'Assigned Rider', render: (r) => r.rider_name || r.rider_id?.slice(-6) || 'Unassigned' },
            { key: 'eta', label: 'ETA', render: (r) => (r.eta_minutes != null ? `${r.eta_minutes} min` : '—') },
            { key: 'total', label: 'Total', render: (r) => `${r.currency || 'INR'} ${r.total}` },
            { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
            { key: 'created_at', label: 'Created', render: (r) => new Date(r.created_at).toLocaleString() },
          ]}
        />
        {rows.length > pageSize && (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 12, fontSize: 12, color: 'var(--text-secondary)' }}>
            <span>
              Page {page} of {totalPages} ({rows.length} orders)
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

      <DetailDrawer
        open={Boolean(selectedOrderId)}
        title="Order Details & Lifecycle"
        subtitle={selectedOrderId}
        onClose={() => {
          setSelectedOrderId(null);
          setOrderDetail(null);
          setTimeline([]);
        }}
      >
        {detailLoading && !orderDetail ? (
          <LoadingSkeleton rows={5} />
        ) : detailError ? (
          <ErrorState message={detailError} />
        ) : orderDetail ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div className="card" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>STATUS</div>
                <div style={{ marginTop: 4 }}><StatusBadge status={orderDetail.status} /></div>
              </div>
              <div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>TOTAL</div>
                <div style={{ fontWeight: 700, marginTop: 4 }}>{orderDetail.currency} {orderDetail.total}</div>
              </div>
              <div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>ETA</div>
                <div style={{ marginTop: 4 }}>{orderDetail.eta_minutes != null ? `${orderDetail.eta_minutes} min` : 'Unavailable'}</div>
              </div>
              <div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>RIDER</div>
                <div className="mono" style={{ fontSize: 12, marginTop: 4 }}>{orderDetail.rider_id || 'Unassigned'}</div>
              </div>
            </div>

            {['PENDING_PAYMENT', 'PLACED', 'ACCEPTED', 'READY'].includes(orderDetail.status) && (
              <button type="button" className="btn btn-primary" onClick={() => setCancelOpen(true)}>
                Cancel Order (Admin Policy)
              </button>
            )}

            <div>
              <h3 style={{ fontSize: 14, margin: '0 0 10px' }}>Immutable Order Timeline</h3>
              <OrderTimeline events={timeline} />
            </div>
          </div>
        ) : null}
      </DetailDrawer>

      <ConfirmDialog
        open={cancelOpen}
        title="Cancel Order?"
        message={`This will transition order ${orderDetail?.id} to CANCELLED and release any reserved or active rider capacity.`}
        confirmLabel="Cancel Order"
        danger
        loading={cancelling}
        onConfirm={handleCancelOrder}
        onCancel={() => setCancelOpen(false)}
      />
    </div>
  );
}
