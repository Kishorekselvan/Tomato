import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { io as ioClient } from 'socket.io-client';

const API_URL = (process.env.API_URL || 'http://localhost:5000').replace(/\/+$/, '');
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || '';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const WEB_DIST_DIR = path.resolve(process.cwd(), 'apps/web/dist');

async function checkHttp(url, expectedStatus = 200) {
  const res = await fetch(url);
  if (res.status !== expectedStatus) {
    throw new Error(`${url} returned HTTP ${res.status} (expected ${expectedStatus})`);
  }
  return res;
}

function checkFrontendBundleNoLocalhost() {
  if (!fs.existsSync(WEB_DIST_DIR)) {
    return { checked: false, reason: 'apps/web/dist not found (run web:build first)' };
  }
  const files = fs.readdirSync(path.join(WEB_DIST_DIR, 'assets'), { withFileTypes: true });
  const hits = [];
  for (const f of files) {
    if (!f.isFile() || !f.name.endsWith('.js')) continue;
    const content = fs.readFileSync(path.join(WEB_DIST_DIR, 'assets', f.name), 'utf8');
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
  const report = { apiUrl: API_URL };

  const healthRes = await checkHttp(`${API_URL}/health`, 200);
  report.health = await healthRes.json();

  const readyRes = await checkHttp(`${API_URL}/ready`, 200);
  report.ready = await readyRes.json();
  if (!report.ready.ready || !report.ready.checks?.mongodb || !report.ready.checks?.redis) {
    throw new Error(`API not ready: ${JSON.stringify(report.ready)}`);
  }

  await checkHttp(`${API_URL}/docs`, 200);
  const docsJson = await (await checkHttp(`${API_URL}/docs.json`, 200)).json();
  report.openApiTitle = docsJson.info?.title;

  report.frontendBundle = checkFrontendBundleNoLocalhost();

  if (ADMIN_EMAIL && ADMIN_PASSWORD) {
    const loginRes = await fetch(`${API_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
    });
    if (!loginRes.ok) throw new Error(`Admin login failed with HTTP ${loginRes.status}`);
    const { token } = await loginRes.json();

    const overviewRes = await fetch(`${API_URL}/api/analytics/overview`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!overviewRes.ok) throw new Error(`/api/analytics/overview failed with HTTP ${overviewRes.status}`);
    const overview = await overviewRes.json();
    report.dashboardMetrics = overview.metrics;

    // Verify authenticated Socket.IO connection
    await new Promise((resolve, reject) => {
      const socket = ioClient(API_URL, { auth: { token }, transports: ['websocket', 'polling'], timeout: 8000 });
      socket.on('connect', () => {
        report.socketConnected = true;
        socket.close();
        resolve();
      });
      socket.on('connect_error', (err) => {
        socket.close();
        reject(new Error(`Socket.IO connect failed: ${err.message}`));
      });
    });
  }

  // eslint-disable-next-line no-console
  console.log('DEPLOYMENT_VERIFICATION_OK:', JSON.stringify(report, null, 2));
}

run().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('DEPLOYMENT_VERIFICATION_FAILED:', err.message);
  process.exit(1);
});
