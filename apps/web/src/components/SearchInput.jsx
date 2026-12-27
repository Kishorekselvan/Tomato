import { Search, X } from 'lucide-react';

export function SearchInput({ value, onChange, placeholder = 'Search...', ariaLabel = 'Search' }) {
  return (
    <div style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', minWidth: 220, flex: '1 1 220px', maxWidth: 340 }}>
      <Search size={15} style={{ position: 'absolute', left: 10, color: 'var(--text-muted)', pointerEvents: 'none' }} aria-hidden="true" />
      <input
        type="search"
        className="input"
        aria-label={ariaLabel}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        style={{ width: '100%', paddingLeft: 32, paddingRight: value ? 30 : 12 }}
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label="Clear search"
          style={{
            position: 'absolute',
            right: 8,
            background: 'transparent',
            border: 0,
            color: 'var(--text-muted)',
            cursor: 'pointer',
            display: 'grid',
            placeItems: 'center',
            padding: 2,
          }}
        >
          <X size={14} />
        </button>
      )}
    </div>
  );
}
