import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8779').replace(/\/$/, '');
const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
const context = await browser.newContext({ viewport: { width: 1365, height: 900 } });
try {
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 20000 });
  await page.evaluate(() => window.appendMessage('assistant_message', 'Source: [Example source](https://example.com/reference)'));
  assert.equal(await page.locator('article.message-entry.assistant a[href="https://example.com/reference"]').count(), 1, 'assistant source links should be interactive when the preference is enabled');

  await page.evaluate(() => window.openModule('settings'));
  await page.locator('[data-settings-section="chat"]').click();
  const toggle = page.getByRole('switch', { name: 'Show source links when web research is used' });
  await toggle.waitFor();
  assert.equal(await toggle.isDisabled(), false, 'source-link preference must be enabled when the renderer supports it');
  const save = page.waitForResponse(response => response.url().endsWith('/preferences') && response.request().method() === 'PUT');
  await toggle.click();
  const response = await save;
  assert.equal(response.status(), 200, 'the preference must persist through the existing UI-preferences API');
  await page.getByRole('switch', { name: 'Show source links when web research is used', checked: false }).waitFor();
  assert.equal(await page.locator('article.message-entry.assistant a[href="https://example.com/reference"]').count(), 0, 'disabled source links should render as safe visible text');
  assert.equal(await page.locator('article.message-entry.assistant').getByText('Example source', { exact: false }).count(), 1, 'hiding a link must preserve its citation label');
  assert.deepEqual(errors, [], 'changing the source-link preference should not raise browser errors');
  console.log('Direct Home Chat source-link preference passed: the visible toggle persists, assistant citation links respond immediately, and link labels remain readable when links are hidden.');
} finally {
  await context.close();
  await browser.close();
}