import { API_URL } from '../config/api.js';

export { API_URL };

export function getApiBaseUrl() {
  return API_URL;
}

export class ApiError extends Error {
  constructor(message, { status = 0, code = 'API_ERROR' } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function requestJson(path, { method = 'GET', token, body } = {}) {
  const url = `${API_URL}${path}`;
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (networkErr) {
    throw new ApiError(
      `Unable to reach Tomato Live API (${networkErr?.message || 'network error'}). Check VITE_API_URL and backend availability.`,
      { status: 0, code: 'NETWORK_ERROR' },
    );
  }

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const rawText = await res.text();

  let data = null;
  if (rawText) {
    const looksLikeJson =
      contentType.includes('application/json') ||
      rawText.trim().startsWith('{') ||
      rawText.trim().startsWith('[');
    if (looksLikeJson) {
      try {
        data = JSON.parse(rawText);
      } catch {
        data = null;
      }
    }
  }

  if (!res.ok) {
    if (data?.error?.message) {
      throw new ApiError(`${data.error.message} (HTTP ${res.status})`, {
        status: res.status,
        code: data.error.code || 'API_ERROR',
      });
    }
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      throw new ApiError(`Backend service is currently unavailable (HTTP ${res.status}).`, {
        status: res.status,
        code: 'BACKEND_UNAVAILABLE',
      });
    }
    if (res.status === 404) {
      throw new ApiError(`API endpoint not found (HTTP 404). Verify VITE_API_URL points to your backend API.`, {
        status: 404,
        code: 'NOT_FOUND',
      });
    }
    if (contentType.includes('text/html')) {
      throw new ApiError(`Unexpected HTML response from server (HTTP ${res.status}). Verify VITE_API_URL configuration.`, {
        status: res.status,
        code: 'HTML_RESPONSE',
      });
    }
    throw new ApiError(`Request failed with HTTP ${res.status}.`, { status: res.status, code: 'HTTP_ERROR' });
  }

  if (data === null) {
    throw new ApiError(
      `Expected JSON response from API but received ${contentType || 'empty response'} (HTTP ${res.status}).`,
      { status: res.status, code: 'INVALID_JSON' },
    );
  }

  return data;
}

export const api = {
  login: (email, password) => requestJson('/api/auth/login', { method: 'POST', body: { email, password } }),
  me: (token) => requestJson('/api/users/me', { token }),
  overview: (token) => requestJson('/api/analytics/overview', { token }),
  scanDelays: (token) => requestJson('/api/analytics/delays/scan', { method: 'POST', token }),
  restaurants: () => requestJson('/api/restaurants?limit=100'),
  orderById: (token, id) => requestJson(`/api/orders/${id}`, { token }),
  orderTimeline: (token, id) => requestJson(`/api/orders/${id}/timeline`, { token }),
  transitionOrder: (token, id, status, reason) =>
    requestJson(`/api/orders/${id}/status`, { method: 'POST', token, body: { status, ...(reason ? { reason } : {}) } }),
  askIntelligence: (token, question, orderId, conversationId) =>
    requestJson('/api/support/ask', {
      method: 'POST',
      token,
      body: {
        question,
        order_id: orderId,
        ...(conversationId ? { conversation_id: conversationId } : {}),
      },
    }),
  health: () => requestJson('/health'),
  ready: () => requestJson('/ready'),
};

export const loginAdmin = api.login;
export const fetchOpsOverview = api.overview;
export const triggerDelayScan = api.scanDelays;
