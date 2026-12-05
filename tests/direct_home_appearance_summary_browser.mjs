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
  const page = await browser.newPage({ viewport: { width: 1365, height: 900 } });
  const errors = [];
  const mutations = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    if (request.method() === 'POST' && /\/api\/(conversations|messages)(\/|$)/.test(new URL(request.url()).pathname)) {
      mutations.push(request.url());
    }
  });
  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 20000 });
  await page.evaluate(async () => {
    await window.openModule('settings');
    await window.renderSettings('appearance');
  });
  const action = page.locator('#appearanceSummaryAction');
  await action.waitFor({ state: 'visible' });
  assert.equal(await action.isEnabled(), true, 'the summary preview action must be usable');
  await action.click();
  const composer = page.locator('#message');
  await composer.waitFor({ state: 'visible' });
  assert.equal(await composer.inputValue(), 'Summarize my key updates from this week.');
  assert.deepEqual(mutations, [], 'opening the action must not send a message or create a conversation');
  assert.deepEqual(errors, [], 'the Appearance summary action should not raise browser errors');
  console.log('Direct Home Appearance summary action passed: it opens Home with a reviewable draft and sends no message.');
} finally {
  await browser.close();
}
