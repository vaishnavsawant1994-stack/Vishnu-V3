import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const source = await readFile(new URL('../pwa/index.html', import.meta.url), 'utf8');
const start = source.indexOf("document.querySelectorAll('[data-passkey-remove]')");
const end = source.indexOf("if($('setOwnerPassword'))", start);
assert.ok(start >= 0 && end > start, 'Security settings must bind passkey removal controls');
const handler = source.slice(start, end);

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.setContent('<button type="button" data-passkey-remove="credential-id">Remove</button>');
  await page.evaluate(code => {
    window.calls = [];
    window.requestConfirmation = async () => { calls.push('confirm'); return true; };
    window.verifyOwnerForModelChange = async () => { calls.push('reauth'); };
    window.api = async (path, options) => { calls.push(`${options.method} ${path}`); };
    window.showToast = message => calls.push(`toast ${message}`);
    window.renderSettings = async section => calls.push(`render ${section}`);
    new Function(code)();
  }, handler);
  await page.getByRole('button', { name: 'Remove' }).click();
  await page.waitForFunction(() => window.calls.includes('render security'));
  const calls = await page.evaluate(() => window.calls);
  assert.deepEqual(calls.slice(0, 4), [
    'confirm', 'reauth', 'DELETE /access/passkeys/credential-id', 'toast Passkey removed.',
  ]);
  assert.equal(calls.at(-1), 'render security');

  await page.evaluate(code => {
    document.body.innerHTML = '<button type="button" data-passkey-remove="cancelled-id">Remove</button>';
    window.calls = [];
    window.requestConfirmation = async () => { calls.push('confirm'); return false; };
    new Function(code)();
  }, handler);
  await page.getByRole('button', { name: 'Remove' }).click();
  assert.deepEqual(await page.evaluate(() => window.calls), ['confirm'], 'cancel must not reauthenticate or call the removal API');
  console.log('Passkey removal browser wiring passed: confirmation, owner reauth, delete, refresh, and cancellation boundary.');
} finally {
  await browser.close();
}
