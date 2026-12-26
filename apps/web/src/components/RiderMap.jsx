export function RiderMap({ riders = [], orders = [] }) {
  const points = [
    ...riders.filter((r) => r.location?.lat != null).map((r) => ({ ...r.location, kind: 'rider', online: r.online, id: r.id })),
    ...orders.filter((o) => o.pickup_location?.lat != null).map((o) => ({ ...o.pickup_location, kind: 'order', id: o.id })),
  ];

  const lats = points.map((p) => p.lat);
  const lngs = points.map((p) => p.lng);
  const minLat = lats.length ? Math.min(...lats) - 0.005 : 13.06;
  const maxLat = lats.length ? Math.max(...lats) + 0.005 : 13.11;
  const minLng = lngs.length ? Math.min(...lngs) - 0.005 : 80.25;
  const maxLng = lngs.length ? Math.max(...lngs) + 0.005 : 80.30;

  const project = (lat, lng) => {
    const x = ((lng - minLng) / Math.max(0.001, maxLng - minLng)) * 560 + 20;
    const y = (1 - (lat - minLat) / Math.max(0.001, maxLat - minLat)) * 280 + 20;
    return { x, y };
  };

  return (
    <div style={{ background: '#111827', border: '1px solid #1f2937', borderRadius: 10, padding: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
        <strong>Live Rider & Order Map</strong>
        <span style={{ fontSize: 12, color: '#9ca3af' }}>
          ● Green: Online Rider &nbsp; ● Orange: Active Order
        </span>
      </div>
      <svg viewBox="0 0 600 320" style={{ width: '100%', height: 280, background: '#070b12', borderRadius: 8 }}>
        {orders
          .filter((o) => o.pickup_location?.lat != null)
          .map((o) => {
            const p = project(o.pickup_location.lat, o.pickup_location.lng);
            return <circle key={`o-${o.id}`} cx={p.x} cy={p.y} r={5} fill="#f97316" opacity={0.85} />;
          })}
        {riders
          .filter((r) => r.location?.lat != null)
          .map((r) => {
            const p = project(r.location.lat, r.location.lng);
            return (
              <circle
                key={`r-${r.id}`}
                cx={p.x}
                cy={p.y}
                r={r.online ? 4.5 : 3}
                fill={r.online ? '#22c55e' : '#4b5563'}
              />
            );
          })}
      </svg>
    </div>
  );
}
