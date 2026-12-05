import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8775').replace(/\/$/, '');
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}) });

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'), { timeout: 20000 });
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 20000 });

  await page.locator('#referenceDesktopSidebar [data-app-module="labs"]').click();
  await page.locator('#vishnuOs1620:not(.vos-hidden)').waitFor();
  await page.locator('#vishnuOs1620 h1', { hasText: 'Workspaces' }).waitFor();

  await page.locator('#vishnuOs1620 [data-vos="nav:home"]').first().click();
  await page.waitForFunction(() => document.body.classList.contains('home-landing'), { timeout: 15000 });
  await page.locator('#referenceDesktopSidebar [data-app-module="file-preview"]').click();
  await page.locator('#moduleBody .p3fl-page').waitFor({ timeout: 15000 });
  await page.waitForFunction(() => document.querySelector('#modulePanel')?.dataset.surface === 'file-preview', { timeout: 15000 });
  await page.getByRole('heading', { name: 'My Files & AI Analysis' }).waitFor();

  await page.locator('#referenceDesktopSidebar [data-app-module="knowledge"]').click();
  await page.waitForFunction(() => document.querySelector('#modulePanel')?.dataset.surface === 'knowledge', { timeout: 15000 });
  await page.locator('#moduleBody .p3kn-page h1', { hasText: 'Knowledge & Notes' }).waitFor();
  assert.deepEqual(errors, [], 'Home Files and Library navigation should not produce browser errors');
  console.log('Direct Home navigation passed: Workspaces opens its workspace library, My Files opens Files, and Library opens Knowledge.');
} finally {
  await browser.close();
}
