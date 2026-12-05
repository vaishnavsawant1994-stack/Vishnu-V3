import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8784').replace(/\/$/, '');
const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH;
const browser = await chromium.launch({
  headless: true,
  ...(executablePath ? { executablePath } : {}),
});

try {
  const context = await browser.newContext({
    viewport: { width: 1365, height: 900 },
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  const errors = [];
  let statusRequests = 0;
  let googleIdentityRequests = 0;
  let profileMetadataRequests = 0;
  let joinRequestReads = 0;
  page.on('request', request => {
    const pathname = new URL(request.url()).pathname;
    if (pathname === '/iphone/api/profile/metadata') profileMetadataRequests += 1;
    if (pathname === '/iphone/api/access/join/requests') joinRequestReads += 1;
  });
  await page.route('https://accounts.google.com/gsi/client', route => { googleIdentityRequests += 1; return route.abort(); });
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/status*', async route => {
    statusRequests += 1;
    if (statusRequests === 1) {
      // Reproduce a desktop WebView whose first API call races local cookie
      // bootstrap. The entry request and server-authorized retry must recover.
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ detail: { code: 'session_expired', message: 'Local session bootstrap is pending.' } }),
      });
      return;
    }
    await route.continue();
  });

  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device');
  await page.waitForFunction(() => document.body.classList.contains('direct-home-dev'));
  assert.ok(statusRequests >= 2, `a first status 401 should trigger one server-backed local session retry (observed ${statusRequests})`);
  const localModeNotice = page.locator('#directHomeNotice');
  assert.equal(await localModeNotice.isVisible(), true, 'Direct Home must visibly identify the local development session');
  await assert.doesNotReject(() => localModeNotice.getByText('Sign-in is bypassed only for this loopback run. Do not expose this runtime publicly.', { exact: true }).waitFor());
  assert.equal(await page.locator('.reference-owner').isVisible(), false,
    'Direct Home must not display an owner/account identity block');
  assert.equal(await page.locator('.reference-desktop-tools .reference-profile').isVisible(), false,
    'Direct Home must not display a profile/account shortcut that returns to Home');
  assert.equal(await page.locator('.reference-desktop-sidebar [data-app-module="settings"]').isVisible(), true,
    'hiding account affordances must leave normal Settings navigation available');

  const access = await page.evaluate(async () => {
    const response = await fetch('/iphone/api/access/options', { credentials: 'same-origin' });
    const body = await response.json();
    let automationWriteProbe;
    try { await window.api('/automation-visibility/automations/no-such-automation/enabled', { method: 'POST', body: JSON.stringify({ enabled: false }) }); automationWriteProbe = { status: 200 }; }
    catch (error) { automationWriteProbe = { status: error.status, message: error.message }; }
    const create = await fetch('/iphone/api/first-run/create', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ first_name: 'Must not be created', password: 'local-development-password' }),
    });
    return { status: response.status, body, createStatus: create.status, createBody: await create.json(), automationWriteProbe };
  });
  assert.equal(access.status, 200);
  assert.equal(access.body.direct_home_dev, true, 'the backend must identify this as local Direct Home');
  assert.equal(access.body.creation_available, false, 'Direct Home must not offer owner account creation');
  assert.equal(access.body.restore_available, false, 'Direct Home must not offer owner recovery or restore');
  assert.equal(access.body.local_setup_available, false, 'Direct Home must not expose the first-run bootstrap path');
  assert.equal(access.body.setup_in_progress, false);
  assert.equal(access.createStatus, 403, 'the owner-creation API must reject direct requests in Direct Home');
  assert.equal(access.automationWriteProbe.status, 404, 'the trusted local session must reach the scoped Automation control and reject only because the exact record does not exist');
  assert.match(access.createBody.detail, /disabled in Direct Home/);
  assert.equal(await page.locator('#enrollPanel').isVisible(), false,
    'welcome, account setup, sign-in, passkey, device approval, and recovery screens must stay out of the Home flow');
  assert.equal(await page.locator('#message').isVisible(), true, 'the normal Vishnu Home composer should be usable');
  assert.equal(googleIdentityRequests, 0, 'Direct Home should not request the hidden Google sign-in script');
  await page.evaluate(() => window.openModule('labs-directory'));
  await page.waitForFunction(() => document.querySelector('#modulePanel')?.dataset.surface === 'labs-directory');
  assert.equal(await page.locator('[data-lab-module="owner"]').count(), 0,
    'Direct Home must omit the inaccessible owner/account destination from Labs & modules');
  assert.equal(await page.locator('[data-lab-module="settings"]').count(), 1,
    'Direct Home must keep Settings reachable from Labs & modules');
  await page.locator('[data-lab-module="settings"]').click();
  await page.waitForFunction(() => document.querySelector('#modulePanel')?.dataset.surface === 'settings');
  await page.waitForFunction(() => document.querySelector('#moduleBody .settings-hub h1')?.textContent === 'Settings');
  assert.equal(await page.locator('#moduleBody [data-settings-section="profile"]').count(), 0,
    'Direct Home Settings must not offer an owner profile or account destination');
  await page.evaluate(() => { location.hash = '#settings/profile'; });
  await page.waitForFunction(() => location.hash === '#settings/profile' && document.querySelector('#moduleBody .settings-hub h1')?.textContent === 'Settings');
  assert.equal(await page.locator('#moduleBody [data-settings-section="profile"]').count(), 0,
    'Direct Home must redirect a profile deep link to Settings without loading owner profile details');
  await page.evaluate(() => { location.hash = '#settings/security'; });
  await page.waitForFunction(() => location.hash === '#settings/security' && document.querySelector('#moduleBody .settings-hub h1')?.textContent === 'Settings');
  assert.equal(await page.locator('#moduleBody .settings-security-page, #moduleBody [data-passkey-remove], #moduleBody #setOwnerPassword').count(), 0,
    'Direct Home must redirect security and sign-in deep links away from account controls');
  assert.equal(profileMetadataRequests, 0, 'Direct Home must not request owner profile details');
  await page.evaluate(() => window.renderSettings('devices'));
  await page.waitForFunction(() => document.querySelector('#moduleBody #openDevicesSettings'));
  await page.locator('#openDevicesSettings').click();
  await page.waitForFunction(() => document.querySelector('#moduleBody #deviceRefresh'));
  assert.equal(await page.locator('#moduleBody [data-join-decision], #moduleBody .returning-password-label, #moduleBody input[autocomplete="current-password"]').count(), 0,
    'Direct Home Trusted Devices must not expose owner-password device approval controls');
  assert.equal(joinRequestReads, 0, 'Direct Home must not load pending account/device approval requests');
  await page.evaluate(() => window.openModule('home'));
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  assert.deepEqual(errors, [], 'Direct Home bootstrap and directory navigation should not raise browser errors');

  console.log('Direct Home access bypass passed: owner creation, recovery, profile, sign-in and device-approval screens are unavailable; Vishnu Home opens with a trusted local session.');
} finally {
  await browser.close();
}
