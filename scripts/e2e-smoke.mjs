import 'dotenv/config';
import { chromium } from 'playwright';

const FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:5173';
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL || process.env.ADMIN_EMAIL || '';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD || process.env.ADMIN_PASSWORD || '';

async function launchBrowser() {
  for (const opts of [{ headless: true }, { headless: true, channel: 'msedge' }, { headless: true, channel: 'chrome' }]) {
    try {
      return await chromium.launch(opts);
    } catch {
      // try next browser channel
    }
  }
  throw new Error('No Chromium/Edge/Chrome browser available. Run: npx playwright install chromium');
}

async function run() {
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
    throw new Error('Set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD (or ADMIN_EMAIL and ADMIN_PASSWORD) before running test:e2e.');
  }

  const browser = await launchBrowser();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  const pageErrors = [];
  const badApiResponses = [];

  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('response', (res) => {
    const url = res.url();
    const status = res.status();
    if (url.includes('/api/') && [401, 403].includes(status) || status >= 500) {
      badApiResponses.push({ url, status });
    }
  });

  const results = [];
  try {
    // 1. Frontend loads & Login page renders
    await page.goto(FRONTEND_URL, { waitUntil: 'networkidle', timeout: 30_000 });
    await page.getByRole('heading', { name: /Deliver smarter/i }).waitFor({ timeout: 15_000 });
    results.push({ step: 'login_page_render', status: 'PASS' });

    // 2. Admin login succeeds
    await page.locator('input[type="email"]').fill(ADMIN_EMAIL);
    await page.locator('input[type="password"]').fill(ADMIN_PASSWORD);
    await page.getByRole('button', { name: /sign in/i }).click();

    // 3. Dashboard loads & Analytics overview displays
    await page.getByRole('heading', { name: 'Operations Overview' }).waitFor({ timeout: 20_000 });
    await page.getByText('Total Orders').waitFor({ timeout: 15_000 });
    results.push({ step: 'dashboard_analytics_overview', status: 'PASS' });

    // 4. Restaurant list loads (table rows or explicit empty state)
    await page.getByRole('button', { name: /Restaurants/i }).click();
    await page.getByRole('heading', { name: 'Restaurant Partners' }).waitFor({ timeout: 15_000 });
    await page.locator('table tbody tr, text=No restaurants found').first().waitFor({ timeout: 15_000 });
    results.push({ step: 'restaurants_list', status: 'PASS' });

    // 5. Order list loads & Order details/timeline can be opened (or empty state verified)
    await page.getByRole('button', { name: /Live Orders/i }).click();
    await page.getByRole('heading', { name: 'Live Orders' }).waitFor({ timeout: 15_000 });
    const firstOrderRow = page.locator('table tbody tr').first();
    const emptyOrders = page.getByText('No orders match the active filters');
    await Promise.race([
      firstOrderRow.waitFor({ timeout: 15_000 }).catch(() => {}),
      emptyOrders.waitFor({ timeout: 15_000 }).catch(() => {}),
    ]);

    if ((await firstOrderRow.count()) > 0) {
      await firstOrderRow.click();
      await page.getByText('Order Details & Lifecycle').waitFor({ timeout: 15_000 });
      await page.getByText('Immutable Order Timeline').waitFor({ timeout: 15_000 });
      results.push({ step: 'order_list_and_timeline_drawer', status: 'PASS', mode: 'with_orders' });
    } else {
      await emptyOrders.waitFor({ timeout: 5_000 });
      results.push({ step: 'order_list_empty_state', status: 'PASS', mode: 'empty_db' });
    }

    if (pageErrors.length > 0) {
      throw new Error(`Uncaught JS errors: ${pageErrors.join(' | ')}`);
    }
    if (badApiResponses.length > 0) {
      throw new Error(`Unexpected API error responses: ${JSON.stringify(badApiResponses)}`);
    }

    // eslint-disable-next-line no-console
    console.log(JSON.stringify({ summary: 'PASS', frontendUrl: FRONTEND_URL, results }, null, 2));
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(JSON.stringify({ summary: 'FAIL', error: err.message }, null, 2));
  process.exit(1);
});
