import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8784').replace(/\/$/, '');
const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}),
});

try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device');

  await page.locator('#historyButton').click();
  await page.locator('#appDrawer').waitFor({ state: 'visible' });
  await page.locator('#appDrawer [data-p204-entry]').click();
  await page.locator('#p204Root:not(.hidden)').waitFor();
  await page.locator('.p204-page-head .p204-actions [data-p204="more"]').click();
  await page.locator('#p204DialogButtons').getByRole('button', { name: 'Settings' }).click();
  await page.locator('#p204DialogButtons').getByRole('button', { name: 'AI Settings' }).click();
  await page.waitForFunction(() => document.querySelector('#modulePanel')?.dataset.surface === 'settings');
  await page.getByText('Models & Intelligence', { exact: true }).waitFor();
  assert.equal(await page.locator('#moduleBody').getByText('Models & Intelligence', { exact: true }).count(), 1,
    'Live Voice AI Settings opens canonical Settings → Models & Intelligence');
  assert.equal(await page.locator('#p204Root:not(.hidden)').count(), 0,
    'leaving Live Voice closes its local view before opening Settings');
  assert.deepEqual(errors, [], errors.join(' | '));
  await page.close();
  console.log('Direct Home Live Voice AI Settings route passed at phone width.');
} finally {
  await browser.close();
}
