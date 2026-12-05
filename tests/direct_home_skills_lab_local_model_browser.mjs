import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8785').replace(/\/$/, '');
const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH
    ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH }
    : {}),
});

try {
  const context = await browser.newContext({ viewport: { width: 1365, height: 900 }, serviceWorkers: 'block' });
  const page = await context.newPage();
  const errors = [];
  const externalRequests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    const url = new URL(request.url());
    const local = url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    const googleScript = url.protocol === 'https:' && url.hostname === 'accounts.google.com' && url.pathname === '/gsi/client';
    if (url.protocol !== 'data:' && !local && !googleScript) externalRequests.push(`${url.origin}${url.pathname}`);
  });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return route.continue();
    if (url.protocol === 'https:' && url.hostname === 'accounts.google.com' && url.pathname === '/gsi/client') {
      return route.fulfill({ status: 200, contentType: 'application/javascript', body: '' });
    }
    return route.abort();
  });

  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device');
  const status = await page.evaluate(async () => {
    const response = await fetch('/iphone/api/status', { credentials: 'same-origin' });
    if (!response.ok) throw new Error(`Runtime status failed (${response.status})`);
    return response.json();
  });
  assert.equal(status.model?.primary_provider, 'self_hosted');
  assert.equal(status.model?.provider?.private, true);

  await page.evaluate(() => window.openModule('labs-directory'));
  await page.locator('[data-skills-lab-entry]').getByRole('button', { name: 'Open Skills Lab' }).click();
  await page.getByRole('heading', { name: 'Skills Lab', exact: true }).waitFor();
  const lab = await page.evaluate(async () => {
    const response = await fetch('/iphone/api/owner/intelligence-lab/skills', { credentials: 'same-origin' });
    return { status: response.status, body: await response.json() };
  });
  assert.equal(lab.status, 200);
  assert.equal(lab.body.level, 'SIMULATE');
  assert.equal(lab.body.can_synthesize, true, 'the configured private local chat provider should enable model drafting');
  assert.equal(lab.body.can_execute, false, 'model drafting must not enable real execution');
  assert.ok(lab.body.actions.includes('system_info'));

  await page.locator('[data-sl-action][value="system_info"]').check();
  await page.locator('[data-sl-goal]').fill('Create a simple skill that reads the current Vishnu system status.');
  assert.equal(await page.locator('[data-sl-synthesize]').isDisabled(), false);
  const responsePromise = page.waitForResponse(response =>
    response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/skills/synthesize'),
  { timeout: 180000 });
  await page.locator('[data-sl-synthesize]').click();
  const response = await responsePromise;
  const result = await response.json();
  assert.equal(response.status(), 200, `local synthesis failed: ${JSON.stringify(result)}`);
  const blueprint = result.blueprint;
  assert.ok(blueprint?.id && blueprint.name && blueprint.description);
  assert.ok(blueprint.steps?.length > 0);
  assert.ok(blueprint.steps.every(step => step.action === 'system_info'), 'every generated action must remain inside the selected allowlist');
  assert.equal(await page.locator('[data-sl-execute]').count(), 0, 'SIMULATE must not render a real execution control');

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device');
  await page.evaluate(() => window.openModule('labs-directory'));
  await page.locator('[data-skills-lab-entry]').getByRole('button', { name: 'Open Skills Lab' }).click();
  await page.locator("small").filter({ hasText: blueprint.id }).waitFor();
  page.once('dialog', dialog => dialog.accept());
  await page.locator(`[data-sl-delete="${blueprint.id}"]`).click();
  await page.locator("small").filter({ hasText: blueprint.id }).waitFor({ state: 'detached' });
  assert.deepEqual(errors, [], 'model-assisted drafting should not raise browser errors');
  assert.deepEqual(externalRequests, [], 'the real model draft must use only the local provider');
  console.log(`Direct Home Skills Lab local-model synthesis passed: ${status.model.provider.model} generated a validated, persisted data-only draft using only the owner-selected system_info action; no real action ran.`);
} finally {
  await browser.close();
}
