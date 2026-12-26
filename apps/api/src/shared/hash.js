import crypto from 'node:crypto';

/** Deterministic JSON serialisation (sorted keys) used for request fingerprints. */
export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value)
    .filter((k) => value[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

export function sha256(input) {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function fingerprint(value) {
  return sha256(stableStringify(value));
}
