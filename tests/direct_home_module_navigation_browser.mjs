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
  await page.getByText('Dashboard stays separate from Home').waitFor();
  assert.deepEqual(errors, [], 'Mobile Direct Home navigation should not produce browser errors');
  console.log('Direct Home mobile navigation passed: More opens Mission Control from the real Home route.');
} finally {
  await browser.close();
}
