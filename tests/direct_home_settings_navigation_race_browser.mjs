import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || '').replace(/\/$/, '');
assert.ok(base, 'Set PWA_PREVIEW_URL to an isolated Direct Home runtime.');
const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}),
});

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device');
  await page.evaluate(() => window.openModule('settings'));
  await page.getByRole('heading', { name: 'Settings', exact: true }).waitFor();

  let releaseRead;
  let interceptedResolve;
  let delayNext = true;
  const intercepted = new Promise(resolve => { interceptedResolve = resolve; });
  await page.route('**/data-plane/overview', async route => {
    if (delayNext) {
      delayNext = false;
      interceptedResolve();
      await new Promise(resolve => { releaseRead = resolve; });
    }
    await route.continue();
  });
  await page.evaluate(() => { window.__settingsRaceRender = window.renderSettings('storage'); });
  await intercepted;
  await page.evaluate(() => window.openModule('projects'));
  await page.waitForFunction(() => document.querySelector('#modulePanel')?.dataset.surface === 'projects');
  await page.getByRole('heading', { name: 'Projects', exact: false }).first().waitFor();
  releaseRead();
  await page.waitForTimeout(400);

  assert.equal(await page.locator('#modulePanel').getAttribute('data-surface'), 'projects');
  assert.match(await page.locator('#moduleBody').innerText(), /Projects/);
  assert.doesNotMatch(await page.locator('#moduleBody').innerText(), /Data & Storage/,
    'a late Settings response must not replace the destination page');
  assert.deepEqual(errors, [], 'stale Settings navigation should not produce browser errors');
  console.log('Settings stale-render race passed: a delayed Data Plane response did not replace the Projects destination.');
} finally {
  await browser.close();
}
