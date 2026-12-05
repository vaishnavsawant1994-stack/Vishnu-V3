import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const source = await readFile(new URL('../pwa/index.html', import.meta.url), 'utf8');
const start = source.indexOf("document.querySelectorAll('[data-session-revoke]')");
const end = source.indexOf("if($('addPasskey'))", start);
assert.ok(start >= 0 && end > start, 'Security settings must bind per-session and revoke-others controls');
const handler = source.slice(start, end);
assert.match(source, /item\.current\?'<span class=\"settings-value status-good\">Current<\/span>'/,
  'the current browser must not receive an individual sign-out control');
assert.match(source, /Sessions on this trusted device/);
assert.match(source, /item\.kind==='native'\?'native app':'browser'/,
  'native app sessions must be identified accurately');
assert.match(source, /sessionList\.scope==='all_trusted_devices'/,
  'device administrators must see the owner-wide session list');
assert.match(source, /sessionSameDevice==='false'\)await verifyOwnerForModelChange\('sign out a session on another trusted device'\)/,
  'remote session revocation must use the owner reauthentication flow');

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.setContent('<button data-session-revoke="other/session" data-session-same-device="true">Sign out</button><button id="securitySignOutOtherSessions">Sign out others</button><button id="securitySessionsRefresh">Refresh</button>');
  await page.evaluate(code => {
    window.$ = id => document.getElementById(id);
    window.calls = [];
    window.requestConfirmation = async message => { calls.push(`confirm ${message}`); return true; };
    window.api = async (path, options) => { calls.push(`${options.method} ${path}`); return { revoked: 2 }; };
    window.showToast = message => calls.push(`toast ${message}`);
    window.renderSettings = async section => calls.push(`render ${section}`);
    window.verifyOwnerForModelChange = async () => calls.push('verify owner');
    new Function(code)();
  }, handler);
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await page.waitForFunction(() => window.calls.includes('render security'));
  let calls = await page.evaluate(() => window.calls);
  assert.ok(calls[0].startsWith('confirm '));
  assert.ok(calls.includes('POST /sessions/other%2Fsession/revoke'));
  assert.ok(!calls.includes('verify owner'), 'same-device sign-out should keep its current flow');
  assert.equal(calls.at(-1), 'render security');

  await page.evaluate(code => {
    document.body.innerHTML = '<button data-session-revoke="remote/session" data-session-same-device="false">Sign out</button>';
    window.$ = id => document.getElementById(id);
    window.calls = [];
    window.requestConfirmation = async () => { calls.push('confirm'); return true; };
    window.api = async (path, options) => { calls.push(`${options.method} ${path}`); return {}; };
    window.verifyOwnerForModelChange = async () => calls.push('verify owner');
    window.showToast = message => calls.push(`toast ${message}`);
    window.renderSettings = async section => calls.push(`render ${section}`);
    new Function(code)();
  }, handler);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.waitForFunction(() => window.calls.includes('render security'));
  calls = await page.evaluate(() => window.calls);
  assert.ok(calls.indexOf('verify owner') >= 0);
  assert.ok(calls.indexOf('verify owner') < calls.findIndex(call => call.includes('POST /sessions/remote%2Fsession/revoke')),
    'remote sign-out must verify the owner before calling the revoke endpoint');

  await page.evaluate(code => {
    document.body.innerHTML = '<button data-session-revoke="cancel-me">Sign out</button>';
    window.$ = id => document.getElementById(id);
    window.calls = [];
    window.requestConfirmation = async () => { calls.push('confirm'); return false; };
    new Function(code)();
  }, handler);
  await page.getByRole('button', { name: 'Sign out' }).click();
  assert.deepEqual(await page.evaluate(() => window.calls), ['confirm'], 'cancelling must not call the revoke API');

  await page.evaluate(code => {
    document.body.innerHTML = '<button id="securitySignOutOtherSessions">Sign out others</button>';
    window.$ = id => document.getElementById(id);
    window.calls = [];
    window.requestConfirmation = async () => { calls.push('confirm'); return true; };
    window.api = async (path, options) => { calls.push(`${options.method} ${path}`); return { revoked: 2 }; };
    window.showToast = message => calls.push(`toast ${message}`);
    window.renderSettings = async section => calls.push(`render ${section}`);
    new Function(code)();
  }, handler);
  await page.getByRole('button', { name: 'Sign out others' }).click();
  await page.waitForFunction(() => window.calls.includes('render security'));
  calls = await page.evaluate(() => window.calls);
  assert.ok(calls.includes('POST /sessions/revoke-others'));
  assert.ok(calls.some(call => call.includes('2 other session(s) signed out.')));
  console.log('PWA session controls passed: same-device actions stay scoped, remote sign-out uses owner reauthentication, and the current-session safeguard remains.');
} finally {
  await browser.close();
}
