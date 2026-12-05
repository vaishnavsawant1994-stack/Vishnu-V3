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
  await page.evaluate(() => window.openModule('settings'));
  await page.locator('[data-settings-section="chat"]').click();
  let toggle = page.getByRole('switch', { name: 'Keep composer visible after sending' });
  await toggle.waitFor();
  assert.equal(await toggle.isDisabled(), false, 'keep-composer preference must be an active control');

  if (await toggle.getAttribute('aria-checked') !== 'true') {
    const saveOn = page.waitForResponse(response => response.url().endsWith('/preferences') && response.request().method() === 'PUT');
    await toggle.click();
    assert.equal((await saveOn).status(), 200, 'enabling the preference must persist through the UI-preferences API');
  }
  assert.equal(await toggle.getAttribute('aria-checked'), 'true');
  await page.evaluate(() => window.openModule('home'));
  assert.equal(await page.locator('#composer').isVisible(), true, 'the composer should remain visible on an empty conversation');

  await page.evaluate(() => window.openModule('settings'));
  await page.locator('[data-settings-section="chat"]').click();
  toggle = page.getByRole('switch', { name: 'Keep composer visible after sending', checked: true });
  await toggle.waitFor();
  const saveOff = page.waitForResponse(response => response.url().endsWith('/preferences') && response.request().method() === 'PUT');
  await toggle.click();
  assert.equal((await saveOff).status(), 200, 'hiding preference must persist through the UI-preferences API');
  await page.getByRole('switch', { name: 'Keep composer visible after sending', checked: false }).waitFor();
  await page.evaluate(() => window.openModule('home'));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.appendMessage('assistant_message', 'A response has arrived.'));

  assert.equal(await page.locator('#composer').isVisible(), false, 'composer should tuck away after an assistant response when the preference is off');
  const reveal = page.getByRole('button', { name: 'Write a follow-up' });
  await reveal.waitFor();
  const geometry = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth, button: document.querySelector('#composerRevealButton').getBoundingClientRect().toJSON() }));
  assert.ok(geometry.scrollWidth <= geometry.width + 2 && geometry.button.left >= 0 && geometry.button.right <= geometry.width, `mobile follow-up control must remain onscreen: ${JSON.stringify(geometry)}`);
  await reveal.click();
  assert.equal(await page.locator('#composer').isVisible(), true, 'the follow-up action must restore the composer');
  assert.equal(await page.locator('#message').evaluate(element => element === document.activeElement), true, 'restored composer should focus the message field');
  assert.deepEqual(errors, [], 'composer preference interactions should not raise browser errors');
  console.log('Direct Home Chat composer preference passed: setting persists, reply tucks the composer away when selected, and Write a follow-up restores and focuses it.');
} finally {
  await context.close();
  await browser.close();
}
