import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8771').replace(/\/$/, '');
const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
try {
  const page = await browser.newPage();
  let identityScriptLoads = 0;
  let statusCalls = 0;
  let googleLoginCalls = 0;
  await page.route('**/api/status', route => {
    statusCalls += 1;
    return route.fulfill({
      status: statusCalls === 1 ? 401 : 200, contentType: 'application/json',
      body: JSON.stringify(statusCalls === 1 ? { detail: 'Sign in required' } : { ok: true }),
    });
  });
  await page.route('**/api/access/google/login', async route => {
    googleLoginCalls += 1;
    assert.equal(route.request().postDataJSON().credential, 'fixture-google-credential');
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
  });
  await page.route('**/api/access/options', route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ direct_home_dev: false, creation_available: false, restore_available: false, google_available: true,
      google_client_id: 'fixture-client-id', password_available: true, passkey_available: false }),
  }));
  await page.route('https://accounts.google.com/gsi/client', route => {
    identityScriptLoads += 1;
    return route.fulfill({ status: 200, contentType: 'application/javascript', body: `
      window.google={accounts:{id:{initialize(config){window.__googleIdentityConfig=config},renderButton(host){
        const button=document.createElement('button');button.type='button';button.dataset.googleLoginTest='true';button.textContent='Continue with Google';
        button.onclick=()=>window.__googleIdentityConfig.callback({credential:'fixture-google-credential'});host.append(button);
      }}}};
    ` });
  });
  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.locator('#vlRoot').waitFor();
  await page.waitForFunction(() => Boolean(window.google?.accounts?.id));
  await page.locator('#enrollPanel [aria-label="Returning owner login"]').waitFor();
  assert.equal(identityScriptLoads, 1, 'configured Google login should load the Identity script on the normal sign-in screen');
  assert.equal(await page.locator('#enrollPanel').isVisible(), true);
  assert.equal(await page.locator('#enrollPanel [aria-label="Returning owner login"]').count(), 1);
  const googleButton = page.locator('#googleLogin [data-google-login-test]');
  await googleButton.waitFor();
  const sessionCheck = page.waitForResponse(response => response.url().includes('/api/status') && response.status() === 200);
  await googleButton.click();
  await sessionCheck;
  assert.equal(googleLoginCalls, 1, 'Google credentials must be sent to the canonical owner-login API');
  assert.ok(statusCalls >= 2, 'successful canonical sign-in must recheck the trusted session');
  console.log('PWA Google sign-in passed: normal auth lazily loads and mounts the provider button, then sends its credential to the canonical login API.');
} finally {
  await browser.close();
}
