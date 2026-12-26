const EARTH_RADIUS_KM = 6371.0088;
const toRad = (deg) => (deg * Math.PI) / 180;

/** Great-circle (straight-line) distance in kilometres. This is NOT road distance. */
export function haversineKm(a, b) {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Random point within `radiusKm` of `center` (uniform over the disc). */
export function randomPointNear(center, radiusKm, rand = Math.random) {
  const r = radiusKm * Math.sqrt(rand());
  const theta = rand() * 2 * Math.PI;
  const dLat = (r / 111.32) * Math.cos(theta);
  const dLng = (r / (111.32 * Math.cos(toRad(center.lat)))) * Math.sin(theta);
  return { lat: +(center.lat + dLat).toFixed(6), lng: +(center.lng + dLng).toFixed(6) };
}

/** Moves `from` toward `to` by `stepKm` (clamped at destination). */
export function stepToward(from, to, stepKm) {
  const d = haversineKm(from, to);
  if (d <= stepKm || d === 0) return { ...to };
  const f = stepKm / d;
  return { lat: from.lat + (to.lat - from.lat) * f, lng: from.lng + (to.lng - from.lng) * f };
}
