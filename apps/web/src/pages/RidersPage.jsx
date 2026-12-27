import { useMemo, useState } from 'react';
import { useOps } from '../context/OpsContext.jsx';
import { PageHeader } from '../components/PageHeader.jsx';
import { SearchInput } from '../components/SearchInput.jsx';
import { FilterDropdown } from '../components/FilterDropdown.jsx';
import { RiderStatusCard, getRiderDerivedState } from '../components/RiderStatusCard.jsx';
import { DetailDrawer } from '../components/DetailDrawer.jsx';
import { StatusBadge } from '../components/StatusBadge.jsx';
import { EmptyState } from '../components/EmptyState.jsx';

export function RidersPage() {
  const { overview, globalSearch } = useOps();
  const [search, setSearch] = useState('');
  const [stateFilter, setStateFilter] = useState('ALL');
  const [selectedRider, setSelectedRider] = useState(null);

  const riders = overview?.riders || [];
  const orders = overview?.orders || [];

  const filtered = useMemo(() => {
    const q = (search || globalSearch).trim().toLowerCase();
    return riders.filter((r) => {
      const st = getRiderDerivedState(r);
      if (stateFilter !== 'ALL' && st !== stateFilter) return false;
      if (!q) return true;
      return r.name.toLowerCase().includes(q) || r.id.toLowerCase().includes(q);
    });
  }, [riders, search, globalSearch, stateFilter]);

  const activeOrdersForSelected = useMemo(
    () => (selectedRider ? orders.filter((o) => o.rider_id === selectedRider.id) : []),
    [orders, selectedRider],
  );

  return (
    <div className="page-container">
      <PageHeader
        title="Rider Fleet Management"
        subtitle="Monitor real-time rider availability, capacity reservations, and active order loads."
      />

      <div className="card" style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
        <SearchInput value={search} onChange={setSearch} placeholder="Search rider name or ID..." />
        <FilterDropdown
          label="Availability"
          value={stateFilter}
          onChange={setStateFilter}
          options={[
            { value: 'ALL', label: 'All Riders' },
            { value: 'AVAILABLE', label: 'Available' },
            { value: 'PARTIAL', label: 'Partially Occupied' },
            { value: 'FULL', label: 'Full Capacity' },
            { value: 'OFFLINE', label: 'Offline' },
          ]}
        />
      </div>

      {filtered.length === 0 ? (
        <div className="card">
          <EmptyState title="No riders match your filter" description="Adjust the availability filter or search query." />
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 14 }}>
          {filtered.map((rider) => (
            <RiderStatusCard
              key={rider.id}
              rider={rider}
              selected={selectedRider?.id === rider.id}
              onSelect={setSelectedRider}
            />
          ))}
        </div>
      )}

      <DetailDrawer
        open={Boolean(selectedRider)}
        title={selectedRider?.name || 'Rider Details'}
        subtitle={selectedRider?.id}
        onClose={() => setSelectedRider(null)}
      >
        {selectedRider && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div className="card" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>STATUS</div>
                <div style={{ marginTop: 4 }}><StatusBadge status={getRiderDerivedState(selectedRider)} /></div>
              </div>
              <div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>CAPACITY</div>
                <div style={{ fontWeight: 700, marginTop: 4 }}>
                  {selectedRider.active_orders} / {selectedRider.capacity} active
                </div>
              </div>
              <div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>RESERVED SLOTS</div>
                <div style={{ marginTop: 4 }}>{selectedRider.reserved_slots}</div>
              </div>
              <div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>DELIVERED TOTAL</div>
                <div style={{ marginTop: 4 }}>{selectedRider.stats?.delivered ?? 0}</div>
              </div>
            </div>

            <div className="card">
              <div style={{ fontWeight: 600, marginBottom: 6 }}>Latest Location</div>
              {selectedRider.location?.lat != null ? (
                <div className="mono" style={{ fontSize: 12.5 }}>
                  {selectedRider.location.lat.toFixed(5)}, {selectedRider.location.lng.toFixed(5)}
                  {selectedRider.location.ts && (
                    <div style={{ color: 'var(--text-muted)', marginTop: 4 }}>
                      Pinged: {new Date(selectedRider.location.ts).toLocaleTimeString()}
                    </div>
                  )}
                </div>
              ) : (
                <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>Offline or no recent GPS ping.</div>
              )}
            </div>

            <div>
              <h3 style={{ fontSize: 14, margin: '0 0 8px' }}>Active Assigned Orders ({activeOrdersForSelected.length})</h3>
              {activeOrdersForSelected.length === 0 ? (
                <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>No active orders currently assigned.</div>
              ) : (
                <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {activeOrdersForSelected.map((o) => (
                    <li key={o.id} className="card" style={{ padding: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span className="mono" style={{ fontSize: 12 }}>{o.id.slice(-8)}</span>
                      <StatusBadge status={o.status} />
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
