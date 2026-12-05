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
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, serviceWorkers: 'block' });
  const errors = [];
  const externalRequests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    const url = new URL(request.url());
    const local = url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    if (url.protocol !== 'data:' && !local) externalRequests.push(`${url.origin}${url.pathname}`);
  });

  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device');
  await page.evaluate(() => window.openModule('settings'));
  await page.getByRole('heading', { name: 'Settings', exact: true }).waitFor();
  await page.locator('[data-settings-section="storage"]').click();
  await page.getByRole('heading', { name: 'Data & Storage', exact: true }).waitFor();
  await page.locator('#dataPlanePolicy').waitFor();
  await page.locator('[data-entity-policy="project"]').waitFor();
  await page.getByText('These defaults apply only when new data is registered.', { exact: false }).waitFor();
  await page.getByRole('heading', { name: 'Storage providers', exact: true }).waitFor();

  const readOverview = async () => page.evaluate(async () => {
    const response = await fetch('/iphone/api/data-plane/overview', {
      credentials: 'same-origin',
      cache: 'no-store',
    });
    return { status: response.status, body: await response.json() };
  });
  const before = await readOverview();
  assert.equal(before.status, 200, 'trusted Direct Home should read the canonical storage overview');
  assert.ok(before.body.providers.some(provider => provider.provider_id === 'local'),
    'the local provider should be represented in the inventory');
  assert.ok(before.body.providers.filter(provider => provider.provider_id !== 'local').every(provider => !provider.configured),
    'fresh local data should not enable any remote storage provider');
  assert.deepEqual(
    [...await page.locator('#dataPlanePolicy option').evaluateAll(nodes => nodes.map(node => node.value))].sort(),
    ['device_only', 'on_demand', 'progress_only', 'sync_everywhere'].sort(),
    'all canonical storage policies should be available',
  );
  assert.equal(await page.locator('[data-entity-policy="project"]').inputValue(), 'inherit');

  let failNextWrite = true;
  await page.route('**/api/data-plane/settings', async route => {
    if (route.request().method() === 'PUT' && failNextWrite) {
      failNextWrite = false;
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ detail: 'Temporary local storage write failure' }),
      });
      return;
    }
    await route.continue();
  });

  await page.locator('#dataPlanePolicy').selectOption('on_demand');
  assert.equal(await page.locator('[data-entity-policy="project"]').inputValue(), 'inherit',
    'an unconfigured type should remain explicitly linked to the general default');
  await page.locator('[data-entity-policy="project"]').selectOption('device_only');
  const failedSave = page.waitForResponse(response =>
    response.request().method() === 'PUT'
      && new URL(response.url()).pathname.endsWith('/data-plane/settings'));
  await page.locator('#dataPlaneSave').click();
  const failedResponse = await failedSave;
  assert.equal(failedResponse.status(), 503, 'the first write should exercise the visible failure path');
  await page.locator('#dataPlaneSaveStatus[role="alert"]').waitFor();
  const afterFailure = await readOverview();
  assert.equal(afterFailure.body.settings.default_policy, before.body.settings.default_policy,
    'a failed save must not change the persisted default policy');
  assert.deepEqual(afterFailure.body.settings.entity_type_policies, before.body.settings.entity_type_policies,
    'a failed save must not change persisted per-type policies');

  const successfulSave = page.waitForResponse(response =>
    response.request().method() === 'PUT'
      && new URL(response.url()).pathname.endsWith('/data-plane/settings'));
  await page.locator('#dataPlaneSave').click();
  assert.equal((await successfulSave).status(), 200, 'retry should persist through the real owner API');
  await page.waitForFunction(() => document.querySelector('#dataPlanePolicy')?.value === 'on_demand');
  const afterSave = await readOverview();
  assert.equal(afterSave.body.settings.default_policy, 'on_demand');
  assert.deepEqual(afterSave.body.settings.entity_type_policies, { project: 'device_only' });
  assert.equal(await page.locator('[data-entity-policy="project"]').inputValue(), 'device_only',
    'the type-specific policy should survive the settings refresh');
  assert.deepEqual(afterSave.body.counts, before.body.counts,
    'changing the default must not move existing items or change storage counts');
  assert.equal(afterSave.body.settings.cloud_enabled, before.body.settings.cloud_enabled,
    'changing placement policy must not silently enable online storage');
  assert.equal(afterSave.body.settings.encrypted_backup_enabled, before.body.settings.encrypted_backup_enabled,
    'changing placement policy must not silently enable backups');

  await page.locator('#dataPlanePolicy').selectOption('device_only');
  const equalPolicySave = page.waitForResponse(response =>
    response.request().method() === 'PUT'
      && new URL(response.url()).pathname.endsWith('/data-plane/settings'));
  await page.locator('#dataPlaneSave').click();
  assert.equal((await equalPolicySave).status(), 200, 'saving a global policy equal to an explicit type override should succeed');
  const afterEqualSave = await readOverview();
  assert.equal(afterEqualSave.body.settings.default_policy, 'device_only');
  assert.deepEqual(afterEqualSave.body.settings.entity_type_policies, { project: 'device_only' },
    'an explicit type override equal to the general policy must remain an override');
  for (const provider of afterSave.body.providers) {
    assert.equal('config' in provider, false, 'storage provider secrets/config must not reach the page API');
    assert.equal('credential_ref' in provider, false, 'storage credential references must not reach the page API');
  }

  await page.setViewportSize({ width: 390, height: 844 });
  const layout = await page.evaluate(() => ({
    viewport: window.innerWidth,
    page: document.documentElement.scrollWidth,
  }));
  assert.ok(layout.page <= layout.viewport, `phone Data & Storage layout overflows: ${JSON.stringify(layout)}`);
  assert.deepEqual(errors, [], 'the storage policy journey should not produce browser errors');
  assert.deepEqual(externalRequests, [], 'Direct Home Data & Storage should not contact external services');
  console.log('Direct Home Data & Storage policy journey passed: all policies, visible save failure and retry, canonical persistence, no silent data movement/online enablement, secret-free provider projection, and phone layout.');
} finally {
  await browser.close();
}
