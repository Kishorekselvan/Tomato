import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { io as ioClient } from 'socket.io-client';

const API_URL = (process.env.API_URL || 'http://localhost:5000').replace(/\/+$/, '');
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || '';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const WEB_DIST_DIR = path.resolve(process.cwd(), 'apps/web/dist');

async function runCheck(checks, name, fn) {
  const started = Date.now();
  try {
    const detail = await fn();
    checks.push({ name, status: 'PASS', durationMs: Date.now() - started, detail });
    return { ok: true, detail };
  } catch (err) {
    checks.push({ name, status: 'FAIL', durationMs: Date.now() - started, error: err.message });
    return { ok: false, error: err.message };
  }
}

async function checkHttp(url, expectedStatus = 200) {
  const res = await fetch(url);
  if (res.status !== expectedStatus) {
    throw new Error(`${url} returned HTTP ${res.status} (expected ${expectedStatus})`);
  }
  return res;
}

function checkFrontendBundleNoLocalhost() {
  if (!fs.existsSync(WEB_DIST_DIR)) {
    return { checked: false, reason: 'apps/web/dist not found (run npm run web:build first)' };
  }
  const assetsDir = path.join(WEB_DIST_DIR, 'assets');
  const files = fs.existsSync(assetsDir) ? fs.readdirSync(assetsDir, { withFileTypes: true }) : [];
  const hits = [];
  for (const f of files) {
    if (!f.isFile() || !f.name.endsWith('.js')) continue;
    const content = fs.readFileSync(path.join(assetsDir, f.name), 'utf8');
    if (content.includes('localhost:5000') || content.includes('127.0.0.1:5000')) {
      hits.push(f.name);
    }
  }
  if (hits.length) {
    throw new Error(`Found hardcoded localhost API URL in built frontend assets: ${hits.join(', ')}`);
  }
  return { checked: true, jsFilesScanned: files.filter((f) => f.name.endsWith('.js')).length };
}

async function run() {
  const checks = [];

  await runCheck(checks, 'Backend /health', async () => {
    const res = await checkHttp(`${API_URL}/health`, 200);
    return res.json();
  });

  await runCheck(checks, 'Backend /ready (MongoDB + Redis)', async () => {
    const res = await checkHttp(`${API_URL}/ready`, 200);
    const body = await res.json();
    if (!body.ready || !body.checks?.mongodb || !body.checks?.redis) {
      throw new Error(`API not ready: ${JSON.stringify(body)}`);
    }
    return body;
  });

  await runCheck(checks, 'OpenAPI /docs and /docs.json', async () => {
    await checkHttp(`${API_URL}/docs`, 200);
    const docsJson = await (await checkHttp(`${API_URL}/docs.json`, 200)).json();
    return { title: docsJson.info?.title };
  });

  await runCheck(checks, 'Restaurants API (GET /api/restaurants)', async () => {
    const res = await checkHttp(`${API_URL}/api/restaurants?limit=10`, 200);
    const body = await res.json();
    if (!Array.isArray(body.restaurants)) {
      throw new Error('Expected restaurants array in response');
    }
    return { count: body.restaurants.length };
  });

  await runCheck(checks, 'Frontend Bundle Check', async () => checkFrontendBundleNoLocalhost());

  if (ADMIN_EMAIL && ADMIN_PASSWORD) {
    let token = '';
    await runCheck(checks, 'Authentication (POST /api/auth/login)', async () => {
      const loginRes = await fetch(`${API_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
      });
      if (!loginRes.ok) throw new Error(`Admin login failed with HTTP ${loginRes.status}`);
      const data = await loginRes.json();
      if (!data.token) throw new Error('Missing JWT token in login response');
      token = data.token;
      return { role: data.user?.role };
    });

    if (token) {
      let sampleOrderId = null;
      await runCheck(checks, 'Analytics API (GET /api/analytics/overview)', async () => {
        const overviewRes = await fetch(`${API_URL}/api/analytics/overview`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!overviewRes.ok) throw new Error(`/api/analytics/overview failed with HTTP ${overviewRes.status}`);
        const overview = await overviewRes.json();
        const firstOrder = overview.recent_orders?.[0] || overview.orders?.[0];
        if (firstOrder?.id) sampleOrderId = firstOrder.id;
        return overview.metrics;
      });

      await runCheck(checks, 'Orders API (GET /api/orders/:id)', async () => {
        const targetId = sampleOrderId || '000000000000000000000000';
        const orderRes = await fetch(`${API_URL}/api/orders/${targetId}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (sampleOrderId) {
          if (!orderRes.ok) throw new Error(`/api/orders/${targetId} failed with HTTP ${orderRes.status}`);
          const ord = await orderRes.json();
          return { orderId: ord.id, status: ord.status };
        }
        if (orderRes.status !== 404) {
          throw new Error(`Expected HTTP 404 for probe order ID, got HTTP ${orderRes.status}`);
        }
        return { probed: true, status: 404, note: 'No orders in DB yet; authenticated route verified' };
      });

      await runCheck(checks, 'Socket.IO Connectivity', async () => {
        await new Promise((resolve, reject) => {
          const socket = ioClient(API_URL, { auth: { token }, transports: ['websocket', 'polling'], timeout: 8000 });
          socket.on('connect', () => {
            socket.close();
            resolve();
          });
          socket.on('connect_error', (err) => {
            socket.close();
            reject(new Error(`Socket.IO connect failed: ${err.message}`));
          });
        });
        return { connected: true };
      });
    }
  } else {
    checks.push({
      name: 'Authenticated Checks (Auth, Analytics, Orders, Socket.IO)',
      status: 'SKIP',
      reason: 'Set ADMIN_EMAIL and ADMIN_PASSWORD to run authenticated verification checks.',
    });
  }

  const failed = checks.filter((c) => c.status === 'FAIL').length;
  const passed = checks.filter((c) => c.status === 'PASS').length;
  const skipped = checks.filter((c) => c.status === 'SKIP').length;

  // eslint-disable-next-line no-console
  console.log(
    JSON.stringify(
      {
        summary: failed === 0 ? 'PASS' : 'FAIL',
        apiUrl: API_URL,
        passed,
        failed,
        skipped,
        checks,
      },
      null,
      2,
    ),
  );

  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('DEPLOYMENT_VERIFICATION_FAILED:', err.message);
  process.exit(1);
});
