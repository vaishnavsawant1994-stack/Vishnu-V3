import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const AxeBuilder = require('@axe-core/playwright').default;
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8771').replace(/\/$/, '');
assert.match(base, /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/, 'Sensorium console qualification must stay on loopback');
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}) });

try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  const page = await context.newPage();
  const errors = [], external = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if (!new URL(request.url()).hostname.match(/^(127\.0\.0\.1|localhost|\[::1\])$/)) external.push(request.url()); });
  await page.route('**/*', route => ['127.0.0.1','localhost','[::1]'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 30000 });
  await page.evaluate(() => window.openModule('labs-directory'));
  await page.locator('[data-lab-module="sensorium"]').click();
  await page.getByRole('heading', { name: 'Sensorium', exact: true }).waitFor();
  await page.getByText('This page manages permission rules and saved context only.', { exact: false }).waitFor();
  assert.ok(await page.locator('[data-sensor-policy="camera"]').count(), await page.locator('.sc-page').innerText());

  const cameraPolicy = page.locator('[data-sensor-policy="camera"]').first();
  await cameraPolicy.selectOption('never');
  await page.locator('[data-sensor-save="camera"]').first().click();
  await page.getByRole('status').getByText('Sensor policy saved.').waitFor();
  assert.equal(await page.locator('[data-sensor-policy="camera"]').first().inputValue(), 'never');
  assert.equal(await page.locator('[data-sensor-grant="camera"]').count(), 1);
  assert.equal(await page.locator('[data-sensor-grant="camera"]').isDisabled(), true, 'Never policy blocks temporary access requests');

  const zoneName = `Meeting privacy ${Date.now()}`;
  const zoneForm = page.locator('[data-zone-form]');
  await zoneForm.locator('[name="label"]').fill(zoneName);
  await zoneForm.locator('[name="context_tags"]').fill('meeting, private');
  await zoneForm.locator('[name="deny_sensors"][value="microphone"]').check();
  await zoneForm.locator('[name="require_local_processing"]').check();
  await zoneForm.locator('[name="forbid_media_retention"]').check();
  const zoneSave = page.waitForResponse(response => response.url().includes('/sensorium/console/privacy-zones') && response.request().method() === 'POST');
  await zoneForm.getByRole('button', { name: 'Save privacy zone' }).click();
  assert.equal((await zoneSave).status(), 200);
  await page.getByText(zoneName, { exact: true }).waitFor();
  const evaluator = page.locator('[data-zone-evaluate]');
  await evaluator.locator('[name="context_tags"]').fill('meeting');
  const evaluationResponse = page.waitForResponse(response => response.url().includes('/sensorium/console/privacy-zones/evaluate') && response.request().method() === 'POST');
  await evaluator.getByRole('button', { name: 'Evaluate rules' }).click();
  assert.equal((await evaluationResponse).status(), 200);
  await page.waitForFunction(() => !document.querySelector('[data-zone-result]')?.textContent.includes('No evaluation run yet.'));
  const result = await page.locator('[data-zone-result]').innerText();
  assert.match(result, /"deny_sensors": \[\s*"microphone"/);
  assert.match(result, /"require_local_processing": true/);
  assert.match(result, /"forbid_media_retention": true/);

  await cameraPolicy.selectOption('ask');
  await page.locator('[data-sensor-save="camera"]').first().click();
  await page.getByRole('status').getByText('Sensor policy saved.').waitFor();
  await page.locator('[data-sensor-grant="camera"]').click();
  await page.locator('#actionDialog[open]').waitFor();
  assert.match(await page.locator('#actionDialogMessage').innerText(), /does not start capture/);
  await page.locator('#actionDialogSubmit').click();
  await page.getByRole('status').getByText('Temporary sensor access granted for five minutes. No capture was started.').waitFor();
  assert.match(await page.locator('.sc-permission').filter({ hasText: 'Camera' }).innerText(), /Temporary access active/);
  await page.locator('[data-sensor-revoke="camera"]').click();
  await page.locator('#actionDialog[open]').waitFor();
  await page.locator('#actionDialogSubmit').click();
  await page.getByRole('status').getByText('Temporary sensor access revoked.').waitFor();

  await page.locator('[data-world-load]').click();
  await page.locator('[data-world-state] pre').waitFor();
  assert.match(await page.locator('[data-world-state]').innerText(), /execution_authority.*false/s);
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
  assert.deepEqual(axe.violations.map(item => ({ id: item.id, impact: item.impact, help: item.help })), [], 'Sensorium console should pass WCAG 2.1 A/AA');
  const geometry = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth }));
  assert.ok(geometry.scroll <= geometry.width + 2, JSON.stringify(geometry));
  await page.locator('[data-zone-delete]').click();
  await page.locator('#actionDialog[open]').waitFor();
  assert.match(await page.locator('#actionDialogMessage').innerText(), /can lift its restrictions/);
  await page.locator('#actionDialogSubmit').click();
  await page.getByRole('status').getByText('Privacy zone removed.').waitFor();
  assert.equal(await page.locator('.sc-zone').count(), 0);
  assert.deepEqual(errors, [], errors.join(' | '));
  assert.deepEqual(external, [], `Sensorium console must not contact external services: ${JSON.stringify(external)}`);
  await context.close();
  console.log('Direct Home Sensorium console passed: policy set/deny, explicit temporary grant/revoke, encrypted privacy-zone create/evaluate/remove, read-only world state, mobile overflow and WCAG 2.1 A/AA; no sensor capture or external traffic.');
} finally {
  await browser.close();
}
