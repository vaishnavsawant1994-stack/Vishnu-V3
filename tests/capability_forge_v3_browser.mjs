import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const source = await readFile(new URL('../server/capability_forge_v3_ui.py', import.meta.url), 'utf8');
const match = source.match(/_PAGE = r'''([\s\S]*?)'''/);
assert.ok(match, 'Capability Forge V3 HTML should be embedded in its UI module');
const html = match[1];
let connected = true;
const requests = [];
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}) });
try {
  const page = await browser.newPage();
  await page.route('http://127.0.0.1:18771/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    if (url.pathname === '/test') return route.fulfill({ status: 200, contentType: 'text/html', body: html });
    requests.push({ path: url.pathname, method, body: request.postDataJSON() });
    if (url.pathname.endsWith('/readiness')) return route.fulfill({ json: { checks: {}, blockers: ['test only'] } });
    if (url.pathname.endsWith('/oauth/providers')) return route.fulfill({ json: { items: [{ id: 'google', scopes: ['profile'] }, { id: 'github', scopes: ['read:user'] }] } });
    if (url.pathname.endsWith('/oauth/v3-ui-fail/status')) return route.fulfill({ status: 503, json: { detail: 'temporarily unavailable' } });
    if (url.pathname.endsWith('/oauth/v3-ui-test/status')) return route.fulfill({ json: { capability_id: 'v3-ui-test', connected } });
    if (url.pathname.endsWith('/oauth/v3-ui-test/google/revoke')) {
      connected = false;
      return route.fulfill({ json: { capability_id: 'v3-ui-test', revoked: true, provider_revocation: 'confirmed' } });
    }
    if (url.pathname.endsWith('/forge/capabilities')) return route.fulfill({ json: { items: [] } });
    return route.fulfill({ status: 404, json: { detail: `Unexpected test request: ${url.pathname}` } });
  });
  await page.goto('http://127.0.0.1:18771/test');
  const revoke = page.locator('#oauth-revoke');
  assert.equal(await revoke.isDisabled(), true, 'Revoke must start disabled');
  await page.locator('#oauth-cap').fill('v3-ui-test');
  await page.waitForFunction(() => document.querySelector('#oauth-provider option[value="google"]'));
  await page.locator('#oauth-provider').selectOption('google');
  await page.locator('#oauth-status').click();
  await page.waitForFunction(() => document.querySelector('#oauth-revoke').disabled === false);
  await page.locator('#oauth-cap').fill('different-capability');
  assert.equal(await revoke.isDisabled(), true, 'Changing the capability must invalidate the connection check');
  await page.locator('#oauth-cap').fill('v3-ui-test');
  await page.locator('#oauth-status').click();
  await page.waitForFunction(() => document.querySelector('#oauth-revoke').disabled === false);
  await page.locator('#oauth-provider').selectOption('github');
  assert.equal(await revoke.isDisabled(), true, 'Changing the provider must invalidate the connection check');
  await page.locator('#oauth-provider').selectOption('google');
  await page.locator('#oauth-status').click();
  await page.waitForFunction(() => document.querySelector('#oauth-revoke').disabled === false);
  page.once('dialog', dialog => dialog.accept());
  await revoke.click();
  await page.waitForFunction(() => document.querySelector('#oauth-out').textContent.includes('revoked'));
  assert.equal(await revoke.isDisabled(), true, 'Revoke must disable itself after success');
  const revokeRequest = requests.find(item => item.path.endsWith('/oauth/v3-ui-test/google/revoke'));
  assert.deepEqual(revokeRequest, { path: '/iphone/api/owner/forge/v3/oauth/v3-ui-test/google/revoke', method: 'POST', body: {} });
  await page.locator('#oauth-status').click();
  assert.equal(await revoke.isDisabled(), true, 'A later disconnected status must keep Revoke disabled');
  await page.locator('#oauth-cap').fill('v3-ui-fail');
  await page.locator('#oauth-status').click();
  await page.waitForFunction(() => document.querySelector('#oauth-out').textContent.includes('temporarily unavailable'));
  assert.equal(await revoke.isDisabled(), true, 'A failed status check must leave Revoke disabled');
  console.log('Capability Forge V3 OAuth revoke browser behavior passed.');
} finally {
  await browser.close();
}
