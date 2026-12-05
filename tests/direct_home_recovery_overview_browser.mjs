import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8771').replace(/\/$/, '');
const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
    : {}),
});

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  await page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 20000 });

  const access = await page.evaluate(async () => {
    const response = await fetch('/iphone/api/access/options', { credentials: 'same-origin' });
    return { status: response.status, body: await response.json() };
  });
  assert.equal(access.status, 200);
  assert.equal(access.body.direct_home_dev, true);
  assert.equal(access.body.creation_available, false);
  assert.equal(access.body.restore_available, false);
  assert.equal(access.body.local_setup_available, false);

  await page.evaluate(() => window.openModule('owner'));
  assert.equal(await page.evaluate(() => document.body.classList.contains('owner-controls-mode')), false,
    'Direct Home must keep Owner Controls and its Recovery screen out of the Home flow');
  assert.equal(await page.locator('#enrollPanel').isVisible(), false,
    'welcome, owner setup, sign-in, passkey, device approval, and recovery screens must remain hidden');
  assert.equal(await page.getByText(/Know how to recover Vishnu|Unused recovery codes|Restore data/).filter({ visible: true }).count(), 0,
    'Direct Home must not expose Recovery screen content');

  await page.evaluate(() => window.openModule('settings'));
  await page.locator('#moduleBody .settings-hub').waitFor({ state: 'visible', timeout: 20000 });
  assert.equal(await page.locator('#moduleBody [data-settings-section="security"]').count(), 0,
    'Security & Sign-in must stay absent from Direct Home Settings');
  await page.evaluate(() => window.renderSettings?.('security'));
  await page.locator('#moduleBody .settings-hub').waitFor({ state: 'visible', timeout: 20000 });
  assert.equal(await page.locator('#moduleBody [data-settings-section="security"]').count(), 0,
    'a direct security route must return to the safe Settings hub');
  assert.equal(await page.getByText(/recovery codes|set up.*passkey|owner password/i).filter({ visible: true }).count(), 0,
    'Direct Home must not expose account authentication or recovery controls');
  assert.deepEqual(errors, [], 'Direct Home security-screen hiding must not produce browser errors');

  console.log('Direct Home recovery boundary passed: owner setup, sign-in, Security & Sign-in, and Recovery screens stay hidden while the trusted Home remains usable.');
} finally {
  await browser.close();
}