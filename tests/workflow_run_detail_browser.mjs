import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const AxeBuilder = require('@axe-core/playwright').default;
const source = await readFile(new URL('../pwa/index.html', import.meta.url), 'utf8');
const start = source.indexOf('async function openWorkflowRunDetail(button)');
const end = source.indexOf('\nlet workflowEditorState=null,workflowEditorReturnFocus=null;', start);
assert.ok(start >= 0 && end > start, 'PWA run outcome detail action must exist');
assert.match(source, /document\.querySelectorAll\('\[data-run-detail\]'\)[\s\S]{0,200}openWorkflowRunDetail\(button\)/,
  'Workflow history must bind its View outcome buttons');
const helper = source.slice(start, end);
const browser = await chromium.launch({ headless: true });

try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await page.setContent('<main id="moduleBody"><button id="show">View outcome</button></main>');
  await page.evaluate(code => {
    window.$ = id => document.getElementById(id);
    window.failed = false;
    window.calls = [];
    window.api = async path => {
      window.calls.push(path);
      if (window.failed) throw new Error('Trusted session expired.');
      return { runs: [{
        run_id: 'run-7', workflow_id: 'workflow-2', status: 'completed', current_step: 2,
        started_at: '2026-11-23T10:00:00Z', updated_at: '2026-11-23T10:01:00Z',
        completed_at: '2026-11-23T10:01:00Z', error: null,
        result: { answer: '<img src=x onerror=alert(1)>', api_key: '[redacted]' },
      }] };
    };
    window.show = document.querySelector('#show');
    window.show.dataset.runDetail = 'run-7';
    window.show.dataset.workflowId = 'workflow-2';
    window.openRunDetails = new Function(code + '; return openWorkflowRunDetail')();
  }, helper);

  await page.evaluate(() => openRunDetails(show));
  const dialog = page.getByRole('dialog', { name: 'Workflow run outcome' });
  await dialog.waitFor();
  await dialog.getByRole('heading', { name: 'Recorded outcome' }).waitFor();
  const geometry = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
    dialog: document.querySelector('dialog.workflow-run-detail-dialog').getBoundingClientRect().width,
  }));
  assert.ok(geometry.scroll <= geometry.viewport + 2, `phone workflow outcome must not overflow: ${JSON.stringify(geometry)}`);
  assert.ok(geometry.dialog <= geometry.viewport, `outcome dialog must fit the phone: ${JSON.stringify(geometry)}`);
  const output = dialog.locator('.workflow-run-detail-output');
  assert.match(await output.textContent(), /<img src=x onerror=alert\(1\)>/,
    'model output is presented as inert text');
  assert.equal(await dialog.locator('img').count(), 0, 'untrusted output must not become markup');
  assert.match(await output.textContent(), /\[redacted\]/, 'redacted server output remains visible');
  assert.match(await dialog.innerText(), /completed/i);
  assert.match(await dialog.innerText(), /Started/);
  assert.match(await dialog.innerText(), /Private run context is not shown/);
  const accessibility = await new AxeBuilder({ page })
    .include('dialog.workflow-run-detail-dialog')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  assert.deepEqual(accessibility.violations.map(item => item.id), [],
    'Workflow outcome dialog should meet WCAG 2.1 A/AA');
  assert.deepEqual(await page.evaluate(() => calls),
    ['/automation-visibility/runs?workflow_id=workflow-2&limit=100']);
  await dialog.getByRole('button', { name: 'Close' }).click();
  await page.waitForFunction(() => document.querySelectorAll('dialog.workflow-run-detail-dialog').length === 0);

  await page.evaluate(() => { failed = true; openRunDetails(show); });
  const failureDialog = page.getByRole('dialog', { name: 'Workflow run outcome' });
  await failureDialog.getByRole('alert').waitFor();
  assert.match(await failureDialog.innerText(), /Trusted session expired/);
  assert.equal(await page.locator('#show').isEnabled(), true, 'a failed read leaves the control retryable');
  await failureDialog.getByRole('button', { name: 'Close' }).click();
  console.log('Workflow run detail browser checks passed: session-filtered outcome, inert rendering, close, and retryable read failure.');
} finally {
  await browser.close();
}
