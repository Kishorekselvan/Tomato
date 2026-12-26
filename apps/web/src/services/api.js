const API_BASE = import.meta.env.VITE_API_URL || '';

export async function loginAdmin(email, password) {
  const res = await fetch(`${API_BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message || 'Login failed');
  return data;
}

export async function fetchOpsOverview(token) {
  const res = await fetch(`${API_BASE}/api/analytics/overview`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message || 'Failed to load overview');
  return data;
}

export async function triggerDelayScan(token) {
  const res = await fetch(`${API_BASE}/api/analytics/delays/scan`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  return res.json();
}
