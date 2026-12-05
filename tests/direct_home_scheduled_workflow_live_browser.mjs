import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8771').replace(/\/$/, '');
const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}),
});

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', undefined, { timeout: 20000 });
  await page.evaluate(() => window.openModule('workflows'));
  await page.locator('[data-rp-create-workflow]').waitFor({ state: 'visible' });
  await page.locator('[data-rp-create-workflow]').click();
  await page.locator('#workflowEditorDialog[open]').waitFor();
  await page.locator('#workflowEditorName').fill('Direct Home scheduled set check');
  await page.locator('#workflowEditorTriggerType').selectOption('schedule');
  await page.locator('#workflowEditorNextRun').fill('2000-01-01T00:00');
  await page.locator('#workflowEditorRepeat').selectOption('once');
  await page.locator('[data-step-kind="0"]').selectOption('set');
  await page.locator('[data-step-key="0"]').fill('scheduled_marker');
  await page.locator('[data-step-value="0"]').fill('"scheduled-run-completed"');
  const createdResponse = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/workflows') && response.request().method() === 'POST');
  await page.locator('#workflowEditorSave').click();
  const createResponse = await createdResponse;
  assert.equal(createResponse.status(), 200, 'the workflow editor must save through the owner workflow API');
  const workflow = await createResponse.json();
  const workflowId = workflow.id;
  assert.ok(workflowId, 'the canonical workflow must have an ID');
  await page.locator('#workflowEditorDialog').waitFor({ state: 'hidden' });
  await page.locator(`.rp-workflow-card[data-rp-workflow="${workflowId}"]`).waitFor();
  assert.equal(await page.evaluate(id => document.activeElement?.matches(`[data-rp-workflow="${CSS.escape(String(id))}"]`), workflowId), true,
    'saving a workflow should focus the selected saved workflow row');
  assert.equal(await page.locator(`.rp-workflow-card[data-rp-workflow="${workflowId}"]`).getAttribute('aria-expanded'), 'true',
    'the saved workflow should open in the detail pane');

  await page.waitForFunction(async id => {
    const data = await window.api('/workflows');
    const saved = data.workflows.find(item => String(item.id) === String(id));
    const run = data.runs.find(item => String(item.workflow_id) === String(id));
    return Boolean(saved && saved.next_run_at === null && run && run.status === 'completed');
  }, workflowId, { timeout: 30000 });

  const run = await page.evaluate(async id => {
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      const detail = await window.api(`/automation-visibility/runs?workflow_id=${encodeURIComponent(id)}&limit=10`);
      const completed = detail.runs.find(item => String(item.workflow_id) === String(id) && item.status === 'completed');
      if (completed) return completed;
      await new Promise(resolve => setTimeout(resolve, 150));
    }
    return null;
  }, workflowId);
  assert.ok(run, 'the scheduler-created run must appear as completed in the owner-safe run projection');
  assert.equal(run.status, 'completed');
  assert.equal(run.result?.context?.scheduled_marker, 'scheduled-run-completed', 'the local Set step result must be persisted');
  assert.deepEqual(errors, [], 'the scheduled workflow journey must not raise browser errors');

  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true,
    'the selected workflow detail should fit a phone viewport without horizontal overflow');
  await page.locator(`[data-rp-workflow-edit="${workflowId}"]`).click();
  await page.locator('#workflowEditorDialog[open]').waitFor();
  const scheduleEditorState = await page.evaluate(() => ({
    trigger: document.querySelector('#workflowEditorTriggerType')?.value,
    repeat: document.querySelector('#workflowEditorRepeat')?.value,
    nextRun: document.querySelector('#workflowEditorNextRun')?.value,
    help: [...document.querySelectorAll('.workflow-editor-help')].map(node => node.innerText),
  }));
  assert.equal(scheduleEditorState.nextRun, '',
    'a completed one-time workflow must not inherit the consumed timestamp from its stored trigger');
  assert.ok(scheduleEditorState.help.includes('This one-time schedule has already run. Choose a new time to schedule it again.'),
    `the completed one-time schedule should explain how to rearm it: ${JSON.stringify(scheduleEditorState)}`);
  const editorBounds = await page.locator('#workflowEditorDialog').boundingBox();
  assert.ok(editorBounds && editorBounds.width <= 390 && editorBounds.height <= 844,
    'the full workflow editor should remain inside the phone viewport');
  await page.locator('#workflowEditorName').fill('Direct Home scheduled set check edited');
  await page.locator('#workflowEditorNextRun').fill(await page.evaluate(() => {
    const local = new Date(Date.now() + 60 * 60 * 1000 - new Date().getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 16);
  }));
  const updatedResponse = page.waitForResponse(response => new URL(response.url()).pathname.endsWith(`/workflows/${workflowId}`) && response.request().method() === 'PUT', { timeout: 5000 }).catch(() => null);
  await page.locator('#workflowEditorSave').click();
  const updateResult = await updatedResponse;
  if (!updateResult) {
    const editorState = await page.evaluate(() => ({
      error: document.querySelector('#workflowEditorError')?.textContent,
      trigger: document.querySelector('#workflowEditorTriggerType')?.value,
      nextRun: document.querySelector('#workflowEditorNextRun')?.value,
      repeat: document.querySelector('#workflowEditorRepeat')?.value,
      formValid: document.querySelector('#workflowEditorForm')?.checkValidity(),
    }));
    assert.fail(`the active workflow route must save edits through the owner workflow API; editor=${JSON.stringify(editorState)}`);
  }
  assert.equal(updateResult.status(), 200, 'the active workflow route must save edits through the owner workflow API');
  await page.locator('#workflowEditorDialog').waitFor({ state: 'hidden' });
  await page.locator(`.rp-workflow-card[data-rp-workflow="${workflowId}"]`).getByText('Direct Home scheduled set check edited').waitFor();
  assert.equal(await page.evaluate(id => document.activeElement?.matches(`[data-rp-workflow="${CSS.escape(String(id))}"]`), workflowId), true,
    'saving edits should return focus to the selected workflow row');

  await page.locator(`.rp-workflow-card[data-rp-workflow="${workflowId}"]`).click();
  await page.locator(`[data-rp-workflow-pause="${workflowId}"]`).waitFor();
  await page.locator(`[data-rp-workflow-pause="${workflowId}"]`).click();
  await page.waitForFunction(id => document.querySelector(`[data-rp-workflow-pause="${id}"]`)?.textContent.trim() === 'Resume', workflowId);
  await page.locator(`[data-rp-workflow-pause="${workflowId}"]`).click();
  await page.waitForFunction(id => document.querySelector(`[data-rp-workflow-pause="${id}"]`)?.textContent.trim() === 'Pause', workflowId);

  await page.locator('[data-rp-create-workflow]').click();
  await page.locator('#workflowEditorDialog[open]').waitFor();
  await page.locator('#workflowEditorName').fill('Direct Home manual run check');
  await page.locator('#workflowEditorTriggerType').selectOption('manual');
  await page.locator('[data-step-kind="0"]').selectOption('set');
  await page.locator('[data-step-key="0"]').fill('manual_marker');
  await page.locator('[data-step-value="0"]').fill('"manual-run-completed"');
  const manualCreate = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/workflows') && response.request().method() === 'POST');
  await page.locator('#workflowEditorSave').click();
  const manualWorkflow = await manualCreate;
  assert.equal(manualWorkflow.status(), 200, 'the manual workflow must be saved through the owner API');
  const manualWorkflowId = (await manualWorkflow.json()).id;
  assert.ok(manualWorkflowId, 'the manual workflow must have a canonical ID');
  const runResponse = page.waitForResponse(response => new URL(response.url()).pathname.endsWith(`/workflows/${manualWorkflowId}/run`) && response.request().method() === 'POST');
  await page.locator(`[data-rp-workflow-run="${manualWorkflowId}"]`).click();
  const queued = await runResponse;
  assert.equal(queued.status(), 200, 'Run now must reach the owner-protected canonical workflow run route');
  const queuedBody = await queued.json();
  assert.equal(queuedBody.workflow_id, manualWorkflowId);
  assert.equal(queuedBody.status, 'queued');
  assert.ok(queuedBody.run_id, 'the canonical workflow API must return the durable run ID');
  await page.waitForFunction(async id => {
    const detail = await window.api(`/automation-visibility/runs?workflow_id=${encodeURIComponent(id)}&limit=10`);
    return detail.runs.some(run => run.workflow_id === id && run.status === 'completed' && run.result?.context?.manual_marker === 'manual-run-completed');
  }, manualWorkflowId, { timeout: 30000 });
  assert.deepEqual(errors, [], 'the scheduled and manual workflow journeys must not raise browser errors');
  console.log('Direct Home Workflow passed: due schedule execution, one-time schedule consumption, pause/resume, plus owner-authenticated Run now and persisted local step result.');
} finally {
  await browser.close();
}
