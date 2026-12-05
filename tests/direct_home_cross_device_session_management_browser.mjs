import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || '').replace(/\/$/, '');
const remoteSessionId = process.env.DIRECT_HOME_REMOTE_SESSION_ID;
const recoveryCode = process.env.VISHNU_TEST_RECOVERY_CODE;
const ownerPassword = process.env.VISHNU_TEST_OWNER_PASSWORD;
assert.ok(base, 'Set PWA_PREVIEW_URL to an isolated loopback runtime.');
assert.ok(remoteSessionId, 'Seed DIRECT_HOME_REMOTE_SESSION_ID on a second trusted device.');
assert.ok(recoveryCode, 'Seed a one-use recovery code in the isolated normal-mode test database.');
assert.ok(ownerPassword, 'Set the synthetic owner password for the isolated normal-mode test database.');

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1365, height: 900 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  const login = await page.evaluate(async ({ code }) => {
    const response = await fetch('/iphone/api/access/recovery/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, name: 'Owner browser' }),
    });
    return { status: response.status, body: await response.json() };
  }, { code: recoveryCode });
  assert.equal(login.status, 200, 'normal-mode test login must use a valid one-use recovery code');
  assert.equal(login.body.ok, true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device');
  assert.equal(await page.locator('#directHomeNotice').isVisible().catch(() => false), false,
    'authenticated normal mode must not display the Direct Home development notice');

  const before = await page.evaluate(async () => {
    const response = await fetch('/iphone/api/sessions');
    return { status: response.status, body: await response.json() };
  });
  assert.equal(before.status, 200);
  assert.equal(before.body.scope, 'all_trusted_devices');
  const remote = before.body.sessions.find(item => item.id === remoteSessionId);
  assert.ok(remote, 'the owner device should see the active remote session');
  assert.equal(remote.same_device, false);
  assert.equal(remote.device_name, 'Travel phone');

  await page.evaluate(async password => {
    window.requestConfirmation = async () => true;
    window.requestText = async () => password;
    await openModule('settings');
    await renderSettings('security');
  }, ownerPassword);
  await page.getByRole('heading', { name: 'Sessions across trusted devices' }).waitFor();
  await page.getByText('Travel phone · ios').waitFor();
  const remoteSignOut = page.locator(`[data-session-revoke="${remoteSessionId}"]`);
  await remoteSignOut.waitFor();
  assert.equal(await remoteSignOut.getAttribute('data-session-same-device'), 'false');
  await remoteSignOut.click();
  await remoteSignOut.waitFor({ state: 'detached' });

  const after = await page.evaluate(async () => {
    const response = await fetch('/iphone/api/sessions');
    return { status: response.status, body: await response.json() };
  });
  assert.equal(after.status, 200);
  assert.equal(after.body.sessions.some(item => item.id === remoteSessionId), false,
    'the revoked session must disappear from the canonical session list');
  assert.deepEqual(errors, [], 'cross-device session management must not raise browser errors');
  console.log('Cross-device session management passed: owner-wide list, safe device label, remote sign-out, and canonical refresh.');
} finally {
  await browser.close();
}
