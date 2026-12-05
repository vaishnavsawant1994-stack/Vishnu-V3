import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || '').replace(/\/$/, '');
assert.ok(base, 'Set PWA_PREVIEW_URL to an isolated loopback Direct Home runtime.');
const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}),
});

try {
  const page = await browser.newPage({ viewport: { width: 1365, height: 900 }, serviceWorkers: 'block' });
  const errors = [];
  const externalRequests = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.protocol === 'data:' || (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))) {
      return route.continue();
    }
    externalRequests.push(`${url.origin}${url.pathname}`);
    return route.abort();
  });

  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device');
  const overview = async () => page.evaluate(async () => {
    const response = await fetch('/iphone/api/data-plane/overview', { credentials: 'same-origin', cache: 'no-store' });
    return { status: response.status, body: await response.json() };
  });
  const before = await overview();
  assert.equal(before.status, 200);

  await page.evaluate(() => window.openModule('files'));
  await page.getByRole('heading', { name: 'My Files & AI Analysis', exact: true }).waitFor();
  await page.locator('[data-p3fl-view="storage"]').click();
  await page.getByRole('heading', { name: 'Storage providers', exact: true }).waitFor();
  const typePolicies = {
    file: 'device_only',
    knowledge_document: 'progress_only',
    memory: 'sync_everywhere',
    product: 'on_demand',
    project: 'device_only',
    project_task: 'progress_only',
    project_milestone: 'sync_everywhere',
    project_file: 'on_demand',
    sensorium_episode: 'device_only',
  };
  const controls = page.locator('[data-p3fl-entity-policy]');
  assert.equal(await controls.count(), Object.keys(typePolicies).length, 'all nine data-type controls must be rendered');
  const sensoriumPolicy = page.locator('[data-p3fl-entity-policy="sensorium_episode"]');
  assert.equal(await sensoriumPolicy.isDisabled(), true, 'Sensorium privacy policy must stay locked to this device');
  assert.equal(await sensoriumPolicy.inputValue(), 'device_only');
  await page.getByText('Sensorium episodes always stay on this device under privacy controls.', { exact: true }).waitFor();
  for (const [entityType, policy] of Object.entries(typePolicies)) {
    if (entityType === 'sensorium_episode') continue;
    await page.locator(`[data-p3fl-entity-policy="${entityType}"]`).selectOption(policy);
  }
  const saved = page.waitForResponse(response => response.request().method() === 'PUT'
    && new URL(response.url()).pathname.endsWith('/data-plane/settings'));
  await page.locator('[data-p3fl-policy-save]').click();
  assert.equal((await saved).status(), 200, 'all nine type policies should save through the canonical owner API');
  const after = await overview();
  assert.equal(after.status, 200);
  assert.deepEqual(after.body.settings.entity_type_policies, typePolicies);
  assert.deepEqual(after.body.counts, before.body.counts, 'policy changes must not move existing data');
  assert.equal(after.body.settings.cloud_enabled, before.body.settings.cloud_enabled, 'policy changes must not enable cloud storage');
  assert.equal(after.body.settings.encrypted_backup_enabled, before.body.settings.encrypted_backup_enabled, 'policy changes must not enable backup');

  await page.locator('[data-p3fl-storage-refresh]').click();
  for (const [entityType, policy] of Object.entries(typePolicies)) {
    await page.waitForFunction(({ entityType, policy }) =>
      document.querySelector(`[data-p3fl-entity-policy="${entityType}"]`)?.value === policy,
    { entityType, policy });
  }
  assert.deepEqual(errors, [], 'the nine-type policy journey must not raise browser errors');
  assert.deepEqual(externalRequests, [], 'local Data Plane settings must not contact public services');
  console.log('Direct Home Files storage passed: nine per-type policies saved, read back after refresh, no data moved, and no cloud/backup opt-in or public request occurred.');
} finally {
  await browser.close();
}
