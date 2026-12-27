export function LoadingSkeleton({ rows = 4, height = 18 }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }} aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton" style={{ height, width: i === rows - 1 ? '72%' : '100%' }} />
      ))}
    </div>
  );
}
