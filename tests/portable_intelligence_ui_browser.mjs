import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const pythonSource = await readFile(new URL('../server/portable_intelligence_ui.py', import.meta.url), 'utf8');
const source = pythonSource.match(/JS = r'''([\s\S]*?)'''/)?.[1];
assert.ok(source, 'the Portable Intelligence UI script should be embedded in its server asset');
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}) });

async function openPage(models) {
  const page = await browser.newPage();
  const calls = [];
  const bindings = [];
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('http://portable.test/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html',
    body: '<main id="moduleBody"><h1>Data &amp; Backups</h1></main>',
  }));
  await page.route('http://portable.test/iphone/api/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace('/iphone/api', '');
    calls.push({ method: request.method(), path, body: request.method() === 'GET' ? null : request.postDataJSON() });
    if (path === '/owner/portable-intelligence/summary') {
      return route.fulfill({ json: { specialist_bindings: bindings, hardware: {}, offline_readiness: {}, activation: {}, vault: {}, contributions: {} } });
    }
    if (path === '/owner/intelligence/training/models') return route.fulfill({ json: { models } });
    if (path === '/owner/portable-intelligence/specialists' && request.method() === 'POST') {
      const body = request.postDataJSON();
      bindings.push({ ...body, binding_id: 'binding-1' });
      return route.fulfill({ json: { ok: true, binding: bindings[0] } });
    }
    return route.fulfill({ status: 404, json: { detail: `Unexpected ${request.method()} ${path}` } });
  });
  await page.addInitScript(() => {
    window.api = async (path, options = {}) => {
      const response = await fetch(`/iphone/api${path}`, {
        ...options,
        headers: { 'content-type': 'application/json', ...(options.headers || {}) },
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.detail || `HTTP ${response.status}`);
      return body;
    };
    window.showToast = message => { window.__lastToast = String(message); };
  });
  await page.goto('http://portable.test/');
  await page.addScriptTag({ content: source });
  await page.locator('#ocPortableIntelligence').waitFor();
  await page.locator('[data-pi-model]').waitFor();
  await page.waitForFunction(() => !document.querySelector('#piSpecialistStatus')?.textContent.includes('Loading'));
  return { page, calls, bindings, errors };
}

try {
  const empty = await openPage([]);
  assert.equal(await empty.page.locator('[data-pi-bind]').isDisabled(), true, 'binding must be disabled when no production-active trained model exists');
  await empty.page.getByRole('status').filter({ hasText: 'No production-active trained specialist models' }).waitFor();
  await empty.page.getByRole('textbox', { name: 'Specialist role' }).waitFor();
  await empty.page.getByRole('textbox', { name: 'Task domain' }).waitFor();
  assert.deepEqual(empty.errors, []);
  await empty.page.close();

  const ready = await openPage([{ model_id: 'trained-coding-v1', status: 'active' }]);
  const role = ready.page.getByRole('textbox', { name: 'Specialist role' });
  const domain = ready.page.getByRole('textbox', { name: 'Task domain' });
  const model = ready.page.getByRole('combobox', { name: 'Select a specialist model' });
  const bind = ready.page.getByRole('button', { name: 'Bind' });
  assert.equal(await bind.isDisabled(), true, 'role and model are required before binding');
  await role.fill('general');
  await model.selectOption('trained-coding-v1');
  assert.equal(await bind.isDisabled(), true, 'the reserved general role cannot be bound as a specialist');
  await role.fill('coding');
  await domain.fill('software');
  assert.equal(await bind.isDisabled(), false, 'a specific role and active trained model enable binding');
  await bind.click();
  await ready.page.getByText('coding · software → trained-coding-v1', { exact: true }).waitFor();
  assert.deepEqual(ready.calls.filter(call => call.path === '/owner/portable-intelligence/specialists').map(call => call.body), [
    { specialist_role: 'coding', task_domain: 'software', model_id: 'trained-coding-v1' },
  ]);
  assert.deepEqual(ready.errors, []);
  await ready.page.close();
  console.log('Portable Intelligence specialist binding UI passed: empty-model disablement, accessible field names, role validation, active-model selection, and canonical bind request.');
} finally {
  await browser.close();
}
