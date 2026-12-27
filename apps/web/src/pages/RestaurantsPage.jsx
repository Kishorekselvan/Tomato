import { useMemo, useState } from 'react';
import { useOps } from '../context/OpsContext.jsx';
import { PageHeader } from '../components/PageHeader.jsx';
import { SearchInput } from '../components/SearchInput.jsx';
import { FilterDropdown } from '../components/FilterDropdown.jsx';
import { DataTable } from '../components/DataTable.jsx';
import { StatusBadge } from '../components/StatusBadge.jsx';
import { DetailDrawer } from '../components/DetailDrawer.jsx';
import { LoadingSkeleton } from '../components/LoadingSkeleton.jsx';
import { ErrorState } from '../components/ErrorState.jsx';

export function RestaurantsPage() {
  const { restaurants, restaurantsError, loading, overview, globalSearch, refresh } = useOps();
  const [search, setSearch] = useState('');
  const [openFilter, setOpenFilter] = useState('ALL');
  const [selected, setSelected] = useState(null);

  const orderCountsByRestaurant = useMemo(() => {
    const map = new Map();
    const list = overview?.recent_orders || overview?.orders || [];
    for (const o of list) {
      if (!o.restaurant_id) continue;
      const entry = map.get(o.restaurant_id) || { active: 0, completed: 0 };
      if (o.status === 'DELIVERED') entry.completed += 1;
      else if (o.status !== 'CANCELLED' && o.status !== 'PENDING_PAYMENT') entry.active += 1;
      map.set(o.restaurant_id, entry);
    }
    return map;
  }, [overview]);

  const rows = useMemo(() => {
    const q = (search || globalSearch).trim().toLowerCase();
    return restaurants
      .map((r) => {
        const counts = orderCountsByRestaurant.get(r.id) || { active: 0, completed: 0 };
        return { ...r, active_orders: counts.active, completed_orders: counts.completed };
      })
      .filter((r) => {
        if (openFilter === 'OPEN' && !r.is_open) return false;
        if (openFilter === 'CLOSED' && r.is_open) return false;
        if (!q) return true;
        return r.name.toLowerCase().includes(q) || r.id.toLowerCase().includes(q) || (r.address || '').toLowerCase().includes(q);
      });
  }, [restaurants, orderCountsByRestaurant, search, globalSearch, openFilter]);

  if (loading && restaurants.length === 0) {
    return (
      <div className="page-container">
        <LoadingSkeleton rows={5} height={36} />
      </div>
    );
  }

  return (
    <div className="page-container">
      <PageHeader
        title="Restaurant Partners"
        subtitle="Live partner availability, preparation SLAs, and active order load from MongoDB."
      />

      {restaurantsError && <ErrorState title="Failed to load restaurants" message={restaurantsError} onRetry={refresh} />}

      <div className="card" style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
        <SearchInput value={search} onChange={setSearch} placeholder="Search restaurant name, ID, address..." />
        <FilterDropdown
          label="Status"
          value={openFilter}
          onChange={setOpenFilter}
          options={[
            { value: 'ALL', label: 'All Restaurants' },
            { value: 'OPEN', label: 'Open' },
            { value: 'CLOSED', label: 'Closed' },
          ]}
        />
      </div>

      <div className="card">
        <DataTable
          rows={rows}
          onRowClick={setSelected}
          emptyTitle="No restaurants found"
          emptyDescription="Register or seed restaurants to view partner metrics."
          columns={[
            { key: 'name', label: 'Restaurant Name', render: (r) => <strong>{r.name}</strong> },
            { key: 'id', label: 'ID', render: (r) => <span className="mono">{r.id.slice(-8)}</span> },
            { key: 'address', label: 'Address / Coordinates', render: (r) => r.address || `${r.location?.lat?.toFixed(4)}, ${r.location?.lng?.toFixed(4)}` },
            { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.is_open ? 'OPEN' : 'CLOSED'} /> },
            { key: 'prep', label: 'Avg Prep SLA', render: (r) => `${r.avg_prep_minutes} min` },
            { key: 'active', label: 'Active Orders', render: (r) => r.active_orders },
            { key: 'completed', label: 'Completed (Recent)', render: (r) => r.completed_orders },
          ]}
        />
      </div>

      <DetailDrawer open={Boolean(selected)} title={selected?.name || 'Restaurant'} subtitle={selected?.id} onClose={() => setSelected(null)}>
        {selected && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="card" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>STATUS</div>
                <div style={{ marginTop: 4 }}><StatusBadge status={selected.is_open ? 'OPEN' : 'CLOSED'} /></div>
              </div>
              <div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>AVG PREP TIME</div>
                <div style={{ fontWeight: 700, marginTop: 4 }}>{selected.avg_prep_minutes} min</div>
              </div>
              <div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>ACTIVE ORDERS</div>
                <div style={{ marginTop: 4 }}>{selected.active_orders}</div>
              </div>
              <div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>COMPLETED</div>
                <div style={{ marginTop: 4 }}>{selected.completed_orders}</div>
              </div>
            </div>

            <div className="card">
              <div style={{ fontWeight: 600, marginBottom: 8 }}>Menu Items ({(selected.menu || []).length})</div>
              {(selected.menu || []).length === 0 ? (
                <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>Open-item restaurant (no fixed menu items).</div>
              ) : (
                <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {selected.menu.map((item) => (
                    <li key={item.id || item.name} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, paddingBottom: 6, borderBottom: '1px solid rgba(41,53,72,0.5)' }}>
                      <span>{item.name}</span>
                      <span className="mono">INR {item.price}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </DetailDrawer>
    </div>
  );
}
