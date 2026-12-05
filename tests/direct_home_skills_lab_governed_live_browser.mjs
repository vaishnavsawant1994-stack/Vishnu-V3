import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8771').replace(/\/$/, '');
assert.match(base, /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/, 'the live Skills test must use a loopback-only runtime');

const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
});
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
  const page = await context.newPage();
  const externalRequests = [];
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', dialog => dialog.accept());
  page.on('request', request => {
    const url = new URL(request.url());
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) externalRequests.push(url.origin);
  });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    return ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
      ? route.continue()
      : route.abort();
  });

  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 30000 });
  const result = await page.evaluate(async () => {
    const root = '/iphone/api/owner/intelligence-lab/skills';
    const api = async (path = '', options = {}) => {
      const response = await fetch(root + path, {
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        ...options,
      });
      const body = await response.json();
      if (!response.ok && response.status !== 202) throw new Error(`${response.status}: ${JSON.stringify(body)}`);
      return { status: response.status, body };
    };
    const state = (await api()).body;
    if (state.level !== 'GOVERNED_EXECUTION') throw new Error(`Expected explicit GOVERNED_EXECUTION opt-in; got ${state.level}`);
    if (!state.can_execute) throw new Error('Direct Home did not expose the fresh synthetic local owner session to the governed Skills path.');
    if (!state.actions.includes('system_info')) throw new Error('Read-only system_info is not registered in Core.');

    const draft = await api('/draft', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Direct Home read-only status check',
        description: 'Ask Vishnu Core to read current runtime status.',
        input_schema: {},
        steps: [{ action: 'system_info', parameters: {}, rationale: 'Read current runtime status only.', risk: 'low' }],
        allowed_actions: ['system_info'],
      }),
    });
    const qualified = await api('/qualify', {
      method: 'POST',
      body: JSON.stringify({ blueprint_id: draft.body.blueprint.id, allowed_actions: ['system_info'], test_cases: [{ inputs: {} }] }),
    });
    if (qualified.body.package.status !== 'verified') throw new Error('The read-only skill did not qualify.');
    return { level: state.level, can_execute: state.can_execute,
      package: qualified.body.package.status, package_id: qualified.body.package.id };
  });
  await page.locator('[data-app-module="labs-directory"]').first().click();
  await page.locator('[data-skills-lab-entry]').getByRole('button', { name: 'Open Skills Lab' }).click();
  const execute = page.locator(`[data-sl-execute="${result.package_id}"]`);
  await execute.waitFor();
  const runResponse = page.waitForResponse(response => response.request().method() === 'POST' &&
    new URL(response.url()).pathname.endsWith(`/skills/${result.package_id}/run`), { timeout: 120000 });
  await execute.click();
  let response;
  try {
    response = await runResponse;
  } catch (error) {
    const message = await page.locator(`[data-sl-run-result="${result.package_id}"]`).innerText().catch(() => '(result panel unavailable)');
    throw new Error(`Skills Lab execute button did not reach the Core run API: ${message}`, { cause: error });
  }
  const runBody = await response.json();
  const runResult = page.locator(`[data-sl-run-result="${result.package_id}"]`);
  if (response.status() === 202) {
    if (runBody.status !== 'approval_required' || !runBody.approval_id || runBody.executed !== false) {
      throw new Error('Core returned an invalid or unsafe approval handoff.');
    }
    await runResult.getByText('Vishnu Core requested owner approval.', { exact: true }).waitFor();
    await runResult.getByRole('button', { name: 'Review approvals' }).waitFor();
    result.outcome = 'approval_required';
  } else {
    if (response.status() !== 200 || runBody.executed !== true || runBody.status !== 'core_returned' ||
        runBody.steps_returned !== 1 || Object.hasOwn(runBody, 'steps')) {
      throw new Error(`Core did not complete the single read-only step (HTTP ${response.status()}).`);
    }
    await runResult.getByText('Vishnu Core returned from the governed request.', { exact: true }).waitFor();
    await runResult.getByRole('button', { name: 'Review Activities' }).waitFor();
    const resultText = await runResult.innerText();
    assert.equal(resultText.includes(JSON.stringify(runBody)), false, 'Skills Lab must show only its bounded user-facing status');
    result.outcome = 'core_completed_read_only_step';
  }
  assert.deepEqual(errors, [], 'the real governed Skills Lab UI path must not produce browser errors');
  assert.deepEqual(externalRequests, [], `the test must not contact any external host: ${JSON.stringify(externalRequests)}`);
  console.log(`Direct Home governed Skills passed: ${JSON.stringify(result)}; no external browser requests and no write-capable skill actions were used.`);
  await context.close();
} finally {
  await browser.close();
}
