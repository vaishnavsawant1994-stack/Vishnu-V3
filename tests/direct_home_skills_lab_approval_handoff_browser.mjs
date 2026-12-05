import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8785').replace(/\/$/, '');
const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}),
});

try {
  const page = await browser.newPage({ viewport: { width: 1365, height: 900 } });
  const errors = [];
  const requestBodies=[];
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', dialog => dialog.accept());
  await page.route(/\/(?:iphone\/)?api\/owner\/intelligence-lab\/skills(?:\/[^/?]+\/run)?(?:\?.*)?$/, async route => {
    const request = route.request();
    if (request.method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
        level: 'GOVERNED_EXECUTION', execution: 'core_governed', can_execute: true,
        can_synthesize: false, actions: ['file.write'], blueprints: [], packages: [{
          id: 'package-approval-handoff', status: 'verified', package_hash: 'sha256-safe', evidence: ['simulation:evidence'],
          blueprint: { name: 'Prepare report', description: 'Ask Core to prepare a report.', input_schema: {}, steps: [{ action: 'file.write', rationale: 'Prepare the report.' }] },
        }, {
          id: 'package-core-completed', status: 'verified', package_hash: 'sha256-completed', evidence: ['simulation:evidence'],
          blueprint: { name: 'Core completed report', description: 'Ask Core to complete a governed action.', input_schema: {}, steps: [{ action: 'file.write', rationale: 'Prepare the report.' }] },
        }, {
          id: 'package-core-failed', status: 'verified', package_hash: 'sha256-failed', evidence: ['simulation:evidence'],
          blueprint: { name: 'Two-step read', description: 'Read status and its evidence.', input_schema: {}, steps: [{ action: 'read_status', rationale: 'Read status.' }, { action: 'read_evidence', rationale: 'Read supporting evidence.' }] },
        }],
      }) });
      return;
    }
    if (request.method() === 'POST' && request.url().endsWith('/package-approval-handoff/run')) {
      requestBodies.push(request.postDataJSON());
      await route.fulfill({ status: 202, contentType: 'application/json', body: JSON.stringify({
        executed: false, status: 'approval_required', approval_id: 'approval-bound-1',
        execution_id: 'execution-bound-1', tool: 'file.write', expires_at: 1_900_000_000,
      }) });
      return;
    }
    if (request.method() === 'POST' && request.url().endsWith('/package-core-completed/run')) {
      requestBodies.push(request.postDataJSON());
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
        executed: true, package_id: 'package-core-completed',
        steps: [{ executed: true, result: 'SECRET_UNTRUSTED_CORE_RESULT' }],
      }) });
      return;
    }
    if (request.method() === 'POST' && request.url().endsWith('/package-core-failed/run')) {
      requestBodies.push(request.postDataJSON());
      await route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({
        detail: 'Core-governed skill run failed or stopped. Check Activities and Approvals for earlier outcomes before retrying.',
      }) });
      return;
    }
    await route.continue();
  });

  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'), { timeout: 20000 });
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 20000 });
  await page.locator('[data-app-module="labs-directory"]').first().click();
  await page.locator('[data-skills-lab-entry]').getByRole('button', { name: 'Open Skills Lab' }).click();
  const run = page.locator('[data-sl-execute="package-approval-handoff"]');
  await run.waitFor();
  await run.click();
  const result = page.locator('[data-sl-run-result="package-approval-handoff"]');
  await result.getByText('Vishnu Core requested owner approval.', { exact: true }).waitFor();
  assert.ok((await result.innerText()).includes('approval-bound-1'));
  await result.getByRole('button', { name: 'Review approvals' }).click();
  const timeline = page.locator('#conversationDrawer:not(.hidden)');
  await timeline.waitFor();
  assert.equal(await timeline.getAttribute('data-mode'), 'timeline');
  assert.equal(await page.locator('[data-conversation-filter="attention"]').getAttribute('aria-pressed'), 'true');
  await page.locator('#timelineCloseDrawer').click();
  await page.locator('#conversationDrawer').waitFor({ state: 'hidden' });

  const completedRun=page.locator('[data-sl-execute="package-core-completed"]');
  await completedRun.waitFor();
  await completedRun.click();
  const completedResult=page.locator('[data-sl-run-result="package-core-completed"]');
  await completedResult.getByText('Vishnu Core returned from the governed request.',{exact:true}).waitFor();
  assert.equal((await completedResult.innerText()).includes('SECRET_UNTRUSTED_CORE_RESULT'),false,
    'Skills Lab must not echo arbitrary Core/tool result content into its UI');
  await completedResult.getByRole('button',{name:'Review Activities'}).click();
  await page.waitForFunction(()=>document.querySelector('#moduleTitle')?.textContent==='Activities',
    null,{timeout:10000});
  await page.evaluate(() => window.vishnuOpenSkillsLab());
  await page.getByRole('heading', { name: 'Skills Lab', exact: true }).waitFor();
  const failedRun=page.locator('[data-sl-execute="package-core-failed"]');
  await failedRun.click();
  const failedResult=page.locator('[data-sl-run-result="package-core-failed"]');
  const failureNotice=failedResult.locator('[role="alert"]');
  await failureNotice.waitFor({state:'visible'});
  const failedResultText=await failureNotice.innerText();
  assert.equal(failedResultText, 'Core-governed skill run failed or stopped. Check Activities and Approvals for earlier outcomes before retrying.',
    `the governed failure must show a sanitized, actionable message: ${failedResultText}`);
  assert.equal(await page.locator('#modulePanel').getAttribute('data-surface'),'skills-lab',
    'a late Activities response must not replace the Skills Lab failure result');
  assert.equal(requestBodies.length, 3, 'approval, success, and failed-run cases must all reach the controlled Core fixture');
  assert.equal(await failedRun.isEnabled(),true,'a failed multi-step run must remain retryable after the owner reviews earlier outcomes');
  assert.equal((await failedResult.innerText()).includes('PRIVATE_TOOL_ERROR'),false,'Core tool errors must not be echoed into the Lab');
  assert.deepEqual(requestBodies,[{inputs:{},confirm_execution:true},{inputs:{},confirm_execution:true},{inputs:{},confirm_execution:true}]);
  assert.deepEqual(errors, [], 'Approval handoff should not produce uncaught browser errors');
  console.log('Direct Home Skills Lab governance UI passed: approval handoff, bounded success receipt, and sanitized retryable multi-step failure.');
} finally {
  await browser.close();
}
