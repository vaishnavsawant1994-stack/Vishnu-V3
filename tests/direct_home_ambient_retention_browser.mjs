import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8771').replace(/\/$/, '');
const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}),
});

try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  let retentionWrites = 0;
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    if (new URL(request.url()).pathname.endsWith('/memory/ambient/settings') && request.method() === 'PATCH') retentionWrites++;
  });
  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', undefined, { timeout: 20000 });
  await page.evaluate(() => window.openModule('memory'));
  await page.waitForSelector('.mx-page[data-rp-page="memory"][data-memory-view="ambient"]');
  const initial = await page.evaluate(async () => {
    const response = await fetch('/iphone/api/memory/ambient', { credentials: 'same-origin' });
    return (await response.json()).settings.retention;
  });
  assert.equal(initial, 'forever', 'fresh local Ambient Memory settings start without expiry');

  await page.locator('[data-mx-retention]').selectOption('6_months');
  await page.locator('#actionDialog[open]').waitFor();
  assert.match(await page.locator('#actionDialogMessage').textContent(), /existing approved Ambient memories.*original creation date.*automatically removed/i);
  await page.locator('#actionDialogCancel').click();
  await page.waitForFunction(() => document.querySelector('[data-mx-retention]')?.value === 'forever');
  assert.equal(retentionWrites, 0, 'declining the destructive retention change must send no write');

  const saved = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/memory/ambient/settings') && response.request().method() === 'PATCH' && response.ok());
  const refreshed = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/memory/ambient') && response.request().method() === 'GET' && response.ok());
  await page.locator('[data-mx-retention]').selectOption('1_year');
  await page.locator('#actionDialog[open]').waitFor();
  await page.locator('#actionDialogSubmit').click();
  await Promise.all([saved, refreshed]);
  const persisted = await page.evaluate(async () => {
    const response = await fetch('/iphone/api/memory/ambient', { credentials: 'same-origin' });
    return (await response.json()).settings.retention;
  });
  assert.equal(persisted, '1_year', 'confirmed retention updates must persist through the canonical owner API');

  await page.route('**/memory/ambient/settings', route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ detail: 'Temporary test failure' }) }));
  await page.locator('[data-mx-retention]').selectOption('6_months');
  await page.locator('#actionDialog[open]').waitFor();
  await page.locator('#actionDialogSubmit').click();
  await page.waitForFunction(() => document.querySelector('[data-mx-retention]')?.value === '1_year');
  assert.equal(retentionWrites, 2, 'cancel sends no write; only the confirmed save and rejected save send requests');
  const unchanged = await page.evaluate(async () => (await (await fetch('/iphone/api/memory/ambient', { credentials: 'same-origin' })).json()).settings.retention);
  assert.equal(unchanged, '1_year', 'a failed save must preserve the canonical server value');
  assert.deepEqual(errors, [], 'retention changes must not raise browser errors');
  console.log('Direct Home Ambient Memory retention passed: cancel sends no write, confirmation persists through the canonical API, and a failed save restores the previous value.');
} finally {
  await browser.close();
}
