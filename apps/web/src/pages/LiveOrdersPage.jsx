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
  const { token, overview, restaurants, eventsLog, globalSearch, refresh } = useOps();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [restaurantFilter, setRestaurantFilter] = useState('ALL');
  const [sortOrder, setSortOrder] = useState('newest');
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
    const list = [...(overview?.recent_orders || overview?.orders || [])];
    const filtered = list.filter((o) => {
      if (statusFilter !== 'ALL' && o.status !== statusFilter) return false;
      if (restaurantFilter !== 'ALL' && o.restaurant_id !== restaurantFilter) return false;
      if (!q) return true;
      return o.id.toLowerCase().includes(q) || (o.rider_name || o.rider_id || '').toLowerCase().includes(q);
    });
    filtered.sort((a, b) => {
      const da = new Date(a.created_at).getTime();
      const db = new Date(b.created_at).getTime();
      return sortOrder === 'newest' ? db - da : da - db;
    });
    return filtered;
  }, [overview, search, globalSearch, statusFilter, restaurantFilter, sortOrder]);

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
        <SearchInput value={search} onChange={setSearch} placeholder="Search by order ID or rider..." />
        <FilterDropdown
          label="Status"
          value={statusFilter}
          onChange={setStatusFilter}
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
          onChange={setRestaurantFilter}
          options={[
            { value: 'ALL', label: 'All Restaurants' },
            ...restaurants.map((r) => ({ value: r.id, label: r.name })),
          ]}
        />
        <FilterDropdown
          label="Sort"
          value={sortOrder}
          onChange={setSortOrder}
          options={[
            { value: 'newest', label: 'Newest First' },
            { value: 'oldest', label: 'Oldest First' },
          ]}
        />
      </div>

      <div className="card">
        <DataTable
          rows={rows}
          onRowClick={(r) => setSelectedOrderId(r.id)}
          emptyTitle="No orders match the active filters"
          emptyDescription="Adjust status, restaurant, or search filters to view orders."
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
