import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8775').replace(/\/$/, '');
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}) });

try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'), { timeout: 20000 });
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 20000 });

  await page.locator('[data-p2-mobile="more"]').click();
  const drawer = page.locator('#appDrawer:not(.hidden)');
  await drawer.waitFor();
  const missionControl = drawer.locator('[data-app-module="dashboard"]');
  await missionControl.waitFor();
  assert.equal(await missionControl.innerText(), 'Mission Control');
  await missionControl.click();

  await page.waitForFunction(() => document.querySelector('#modulePanel')?.dataset.surface === 'dashboard', { timeout: 15000 });
  const dashboard = page.locator('#moduleBody');
  await dashboard.getByRole('heading', { name: 'Operational health' }).waitFor();
  await dashboard.getByRole('heading', { name: 'Alerts & actions' }).waitFor();
  assert.equal(await dashboard.locator('[data-dashboard-module]').count(), 9,
    'Mission Control must show the live status cards for its supported destinations');
  const refresh = page.waitForResponse(response =>
    response.request().method() === 'GET' && new URL(response.url()).pathname.endsWith('/system/status'),
  );
  await dashboard.locator('[data-dashboard-refresh]').click();
  assert.equal((await refresh).status(), 200, 'Refresh overview must reload the canonical system status');
  await dashboard.getByRole('heading', { name: 'Operational health' }).waitFor();
  assert.deepEqual(errors, [], 'Mobile Direct Home navigation should not produce browser errors');
  console.log('Direct Home mobile navigation passed: More opens Mission Control, all nine status destinations render, and Refresh reloads canonical system status.');
} finally {
  await browser.close();
}
