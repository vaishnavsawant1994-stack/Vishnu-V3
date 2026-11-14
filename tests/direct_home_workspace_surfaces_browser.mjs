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
  const workspaceResponse = page.waitForResponse(response => response.url().includes('/api/os/workspaces') && response.request().method() === 'GET');

  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 20000 });
  await page.locator('[data-p2-mobile="more"]').click();
  const drawer = page.locator('#appDrawer:not(.hidden)');
  await drawer.waitFor();
  await drawer.locator('[data-command-center-entry]').click();
  const command = page.locator('#ccCommandInput');
  await command.waitFor();
  await command.fill('Open Workspaces');
  await command.press('Enter');
  await page.locator('#moduleBody .ws-page').waitFor();

  const openOs = page.getByRole('button', { name: 'Open Vishnu OS Workspace library' });
  await openOs.waitFor();
  await openOs.click();
  const response = await workspaceResponse;
  assert.equal(response.status(), 200, 'the OS Workspace library is backed by the live local API');
  await page.locator('#vishnuOs1620').getByRole('heading', { name: 'Workspaces', exact: true }).waitFor();
  assert.deepEqual(errors, [], 'opening both Workspace surfaces should not produce browser errors');
  console.log('Direct Home workspace checks passed: canonical Workspaces links to the live Vishnu OS Workspace library.');
} finally {
  await browser.close();
}
