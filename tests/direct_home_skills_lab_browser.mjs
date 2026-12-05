import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const AxeBuilder = require('@axe-core/playwright').default;
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8784').replace(/\/$/, '');
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}) });
async function auditSkillsLab(page,label){
  const result=await new AxeBuilder({page}).include('.sl-page').withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
  assert.deepEqual(result.violations.map(item=>({id:item.id,impact:item.impact,help:item.help,nodes:item.nodes.map(node=>node.target)})),[],`${label} Skills Lab should pass WCAG 2.1 A/AA`);
  const bounds=await page.evaluate(()=>({scroll:document.documentElement.scrollWidth,client:document.documentElement.clientWidth}));
  assert.ok(bounds.scroll<=bounds.client+1,`${label} Skills Lab should not overflow horizontally`);
}

try {
  const context = await browser.newContext({ viewport: { width: 1365, height: 900 }, serviceWorkers: 'block' });
  const page = await context.newPage();
  const errors = [];
  const responses = [];
  let modelSynthesisReady = false;
  let showStoredBlueprints = false;
  let modelDraft = null;
  const modelSynthesisRequests = [];
  const manualDraftRequests = [];
  const qualificationRequests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => {
    if (response.request().method() === 'GET' && new URL(response.url()).pathname.endsWith('/api/owner/intelligence-lab/skills')) {
      responses.push({ url: response.url(), status: response.status() });
    }
  });
  // Exercise the explicit no-provider UI branch without adding credentials or
  // making any external model call, then enable a controlled provider response
  // to exercise the visible model-draft workflow.
  const mockSkillsApi = async route => {
    const request = route.request();
    if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/synthesize')) {
      if (!modelSynthesisReady) return route.continue();
      modelSynthesisRequests.push(request.postDataJSON());
      modelDraft = {
        id: 'browser-model-draft', name: 'Model drafted status',
        description: 'A controlled model proposal for the browser journey.',
        input_schema: {}, version: 1,
        steps: [{ action: 'system_info', parameters: {}, rationale: 'Read the current status.', risk: 'low' }],
      };
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ blueprint: modelDraft }) });
    }
    if (request.method() !== 'GET') {
      const pathname = new URL(request.url()).pathname;
      if (request.method() === 'POST' && pathname.endsWith('/skills/draft')) manualDraftRequests.push(request.postDataJSON());
      if (request.method() === 'POST' && pathname.endsWith('/skills/qualify')) qualificationRequests.push(request.postDataJSON());
      if (request.method() === 'POST' && (new URL(request.url()).pathname.endsWith('/draft') || new URL(request.url()).pathname.includes('/revise'))) showStoredBlueprints = true;
      return route.continue();
    }
    const response = await route.fetch();
    const body = await response.json();
    const blueprints = Array.isArray(body.blueprints) ? body.blueprints : [];
    const projection = {
      ...body,
      can_synthesize: modelSynthesisReady,
      blueprints: [...(showStoredBlueprints ? blueprints : []), ...(modelDraft ? [modelDraft] : [])],
    };
    await route.fulfill({ status: response.status(), contentType: 'application/json', body: JSON.stringify(projection) });
  };
  await page.route('**/api/owner/intelligence-lab/skills*', mockSkillsApi);
  await page.route('**/api/owner/intelligence-lab/skills/**', mockSkillsApi);
  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'), { timeout: 20000 });
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 20000 });
  await page.locator('[data-app-module="labs-directory"]').first().click();
  await page.locator('[data-skills-lab-entry]').getByRole('button', { name: 'Open Skills Lab' }).click();
  await page.getByRole('heading', { name: 'Skills Lab', exact: true }).waitFor();
  await page.getByText('Draft a skill', { exact: true }).waitFor();
  await page.getByText('No skill drafts yet. Drafts appear here after synthesis or manual creation.', { exact: true }).waitFor();
  await page.getByText('Qualified packages', { exact: true }).waitFor();
  await auditSkillsLab(page,'desktop empty state');
  const data = await page.evaluate(async () => {
    const response = await fetch('/iphone/api/owner/intelligence-lab/skills', { credentials: 'same-origin' });
    return { status: response.status, body: await response.json() };
  });
  assert.equal(data.status, 200, 'Direct Home owner session must read the attached Skills Lab');
  assert.equal(data.body.level, 'SIMULATE');
  assert.equal(data.body.execution, 'simulation_only');
  assert.equal(data.body.can_execute, false, 'Direct Home SIMULATE mode must never advertise a real-run control');
  assert.equal(data.body.can_synthesize, false, 'the simulated no-provider UI state must disable model synthesis');
  assert.ok(Array.isArray(data.body.actions), 'Registered tools should be projected as the explicit action list');
  assert.ok(data.body.actions.includes('system_info'), 'The local read-only system status tool should be available');
  const actionPicker = page.locator('fieldset.sl-action-picker').first();
  const actionSearch = actionPicker.locator('[data-sl-action-search]');
  const filteredAction = data.body.actions.find(action => action !== 'system_info');
  assert.ok(filteredAction, 'the Skills Lab action picker should expose searchable registered actions');
  await actionSearch.fill(filteredAction);
  const matchingAction = actionPicker.locator('input[data-sl-action][value="' + filteredAction + '"]');
  const systemInfoAction = actionPicker.locator('input[data-sl-action][value="system_info"]');
  assert.equal(await matchingAction.evaluate(input => !input.closest('label').hidden), true,
    'filtering should keep matching registered actions visible');
  assert.equal(await systemInfoAction.evaluate(input => input.closest('label').hidden), true,
    'filtering should hide nonmatching actions without removing them');
  await matchingAction.check();
  await actionSearch.fill('no-registered-action-matches-this');
  assert.equal(await matchingAction.isChecked(), true, 'filtering must not change a hidden action selection');
  await actionSearch.fill('');
  assert.equal(await matchingAction.isChecked(), true, 'clearing the filter must restore the selected action');
  await matchingAction.uncheck();
  await page.getByRole('button', { name: 'Open Models & Intelligence settings' }).click();
  await page.getByRole('heading', { name: 'Models & Intelligence', exact: true }).waitFor();
  await page.locator('#modelProviderTest').waitFor({ state: 'visible' });
  await page.evaluate(() => window.vishnuOpenSkillsLab());
  await page.getByRole('heading', { name: 'Skills Lab', exact: true }).waitFor();
  assert.equal(await page.locator('[data-sl-synthesize]').isDisabled(), true, 'model drafting must stay disabled while no provider is ready');
  modelSynthesisReady = true;
  await page.evaluate(() => window.vishnuOpenSkillsLab());
  await page.locator('[data-sl-synthesize]').waitFor({ state: 'visible' });
  assert.equal(await page.locator('[data-sl-synthesize]').isDisabled(), true, 'model drafting must wait for a goal and at least one selected registered action');
  await page.locator('[data-sl-action][value="system_info"]').check();
  assert.equal(await page.locator('[data-sl-synthesize]').isDisabled(), true, 'selecting an action without a goal must not enable submission');
  await page.locator('[data-sl-goal]').fill('Read the current system status');
  assert.equal(await page.locator('[data-sl-synthesize]').isDisabled(), false, 'valid goal and selected action should enable model drafting');
  await page.locator('[data-sl-synthesize]').click();
  await page.waitForFunction(() => [...document.querySelectorAll('.sl-card h3')].some(node => node.textContent.trim() === 'Model drafted status'), null, { timeout: 20000 });
  await page.getByRole('heading', { name: 'Model drafted status', exact: true }).waitFor();
  assert.deepEqual(modelSynthesisRequests, [{ goal: 'Read the current system status', allowed_actions: ['system_info'] }], 'the selected registered actions and owner goal should be sent to the synthesis route');
  assert.equal(await page.locator('[data-sl-execute]').count(), 0, 'model-generated drafts must not gain an execution control in SIMULATE mode');
  const unrelatedAction = data.body.actions.find(action => action !== 'system_info');
  assert.ok(unrelatedAction, 'the registered action list should contain an unrelated action for allowlist isolation');
  await page.getByRole('checkbox', { name: `Allow ${unrelatedAction}`, exact: true }).check();
  assert.equal(await page.locator('[data-sl-manual-draft]').isDisabled(), true,
    'manual draft creation must require its own explicit allowed-action selection');
  await page.getByRole('checkbox', { name: 'Allow system_info for manual draft', exact: true }).check();
  assert.equal(await page.locator('[data-sl-manual-draft]').isDisabled(), false,
    'the manual draft form should enable after its own allowlist is selected');
  await page.locator('[data-sl-manual-name]').fill('Read local status');
  await page.locator('[data-sl-manual-description]').fill('Read the current system status without executing other actions.');
  await page.locator('[data-sl-manual-schema]').fill('{}');
  await page.locator('[data-sl-manual-steps]').fill(JSON.stringify([
    { action: 'system_info', parameters: {}, rationale: 'Read the current status.', risk: 'low' },
  ]));
  const manualDraftRequest = page.waitForRequest(request => new URL(request.url()).pathname.endsWith('/api/owner/intelligence-lab/skills/draft') && request.method() === 'POST');
  await page.locator('[data-sl-manual-draft]').click();
  await manualDraftRequest;
  await page.getByText('Read local status', { exact: true }).waitFor();
  assert.deepEqual(manualDraftRequests.at(-1).allowed_actions, ['system_info'],
    'manual drafts should submit their own allowlist, independent of synthesis selection');
  const qualify = page.locator('[data-sl-qualify]').first();
  const qualificationRequest = page.waitForRequest(request => new URL(request.url()).pathname.endsWith('/api/owner/intelligence-lab/skills/qualify') && request.method() === 'POST');
  await qualify.click();
  await qualificationRequest;
  await page.locator('[data-sl-run]').waitFor();
  assert.deepEqual(qualificationRequests.at(-1).allowed_actions, ['system_info'],
    'qualification must derive allowed actions from the saved draft, not the shared synthesis selection');
  const run = page.locator('[data-sl-run]').first();
  await run.waitFor();
  assert.equal(await page.locator('[data-sl-execute]').count(), 0, 'SIMULATE mode must not render a real execution button');
  const packageId = await run.getAttribute('data-sl-run');
  await run.click();
  await page.locator(`[data-sl-run-result="${packageId}"]`).getByText('Simulation complete · no actions executed', { exact: true }).waitFor();
  await page.getByRole('checkbox', { name: 'Allow system_info for manual draft', exact: true }).check();
  await page.locator('[data-sl-manual-name]').fill('Disposable draft');
  await page.locator('[data-sl-manual-description]').fill('A local draft created to verify reversible Lab cleanup.');
  await page.locator('[data-sl-manual-schema]').fill('{}');
  await page.locator('[data-sl-manual-steps]').fill(JSON.stringify([
    { action: 'system_info', parameters: {}, rationale: 'Read the current status.', risk: 'low' },
  ]));
  await page.locator('[data-sl-manual-draft]').click();
  await page.getByRole('heading', { name: 'Disposable draft', exact: true }).waitFor();
  const disposableDraft = page.locator('.sl-card').filter({ has: page.getByRole('heading', { name: 'Disposable draft', exact: true }) });
  const disposableDraftId = await disposableDraft.locator('[data-sl-delete]').getAttribute('data-sl-delete');
  await disposableDraft.locator('summary').filter({hasText:'Create a revised draft'}).click();
  const revisionForm=disposableDraft.locator('[data-sl-revise-form]');
  await revisionForm.locator('[data-sl-revise-name]').fill('Disposable draft revision');
  await revisionForm.locator('[data-sl-revise-description]').fill('A revised local draft; the source remains unchanged.');
  await revisionForm.locator('[data-sl-revise]').click();
  await page.getByRole('heading',{name:'Disposable draft revision',exact:true}).waitFor();
  await page.getByRole('heading',{name:'Disposable draft',exact:true}).waitFor();
  const revisedDraft=page.locator('.sl-card').filter({has:page.getByRole('heading',{name:'Disposable draft revision',exact:true})});
  const revisedDraftId=await revisedDraft.locator('[data-sl-delete]').getAttribute('data-sl-delete');
  const revisionRecord=await page.evaluate(async id=>{
    const response=await fetch('/iphone/api/owner/intelligence-lab/skills',{credentials:'same-origin',cache:'no-store'});
    const payload=await response.json();return payload.blueprints.find(item=>item.id===id);
  },revisedDraftId);
  assert.equal(revisionRecord.revision_of,disposableDraftId,'revision should retain explicit source lineage');
  assert.equal(revisionRecord.version,2,'revised draft should increment the skill version');
  page.once('dialog', dialog => dialog.accept());
  await disposableDraft.locator('[data-sl-delete]').click();
  await page.getByRole('heading', { name: 'Disposable draft', exact: true }).waitFor({ state: 'detached' });
  await page.getByRole('heading',{name:'Disposable draft revision',exact:true}).waitFor();
  page.once('dialog', dialog => dialog.accept());
  await revisedDraft.locator('[data-sl-delete]').click();
  await page.getByRole('heading',{name:'Disposable draft revision',exact:true}).waitFor({state:'detached'});
  const retained = await page.evaluate(async () => {
    const response = await fetch('/iphone/api/owner/intelligence-lab/skills', { credentials: 'same-origin', cache: 'no-store' });
    return { status: response.status, body: await response.json() };
  });
  assert.equal(retained.status, 200, 'Skills Lab should remain available after deleting a draft');
  assert.ok(retained.body.packages.some(item => item.id === packageId), `Deleting a draft must preserve its separately qualified package: ${JSON.stringify(retained.body.packages.map(item => item.id))}`);
  assert.equal(await page.locator(`[data-sl-run="${packageId}"]`).count(), 1, `Deleting a draft must preserve its separately qualified package and simulation evidence; visible package cards: ${JSON.stringify(await page.locator('.sl-card').allTextContents())}`);
  await auditSkillsLab(page,'desktop populated state');
  await page.setViewportSize({width:390,height:844});
  await auditSkillsLab(page,'phone populated state');
  page.once('dialog', dialog => dialog.accept());
  await page.locator(`[data-sl-revoke="${packageId}"]`).click();
  await page.getByText('This package is revoked and cannot be run.', { exact: true }).waitFor();
  assert.equal(await page.locator(`[data-sl-run="${packageId}"]`).count(), 0, 'revoked packages must lose the simulation control');
  const revoked = await page.evaluate(async id => {
    const response = await fetch(`/iphone/api/owner/intelligence-lab/skills/${encodeURIComponent(id)}/simulate`, {
      method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ inputs: {} }),
    });
    return { status: response.status, body: await response.json() };
  }, packageId);
  assert.equal(revoked.status, 409, 'the canonical API must refuse to simulate a revoked package');
  const retainedEvidence = await page.evaluate(async id => {
    const response = await fetch('/iphone/api/owner/intelligence-lab/skills', { credentials: 'same-origin', cache: 'no-store' });
    const payload = await response.json();
    return payload.packages.find(item => item.id === id);
  }, packageId);
  assert.equal(retainedEvidence.status, 'revoked', 'revocation should persist in the canonical package record');
  assert.ok(retainedEvidence.evidence?.length, 'revocation should preserve the audit evidence');
  let refreshRead = 0;
  await page.route('**/api/owner/intelligence-lab/skills', async route => {
    const ordinal = ++refreshRead;
    const upstream = await route.fetch();
    const payload = await upstream.json();
    payload.level = ordinal === 1 ? 'SIMULATE-STALE' : 'SIMULATE-LATEST';
    await new Promise(resolve => setTimeout(resolve, ordinal === 1 ? 900 : 50));
    return route.fulfill({ status: upstream.status(), contentType: 'application/json', body: JSON.stringify(payload) });
  });
  await page.evaluate(() => { window.vishnuSkillsLab.load(); window.vishnuSkillsLab.load(); });
  await page.getByText(/LOCAL DEVELOPMENT · SIMULATE-LATEST/).waitFor();
  await page.waitForTimeout(1000);
  assert.equal(await page.getByText(/SIMULATE-STALE/).count(), 0, 'an older slow Skills Lab load must not replace the latest owner API state');
  await page.unroute('**/api/owner/intelligence-lab/skills');
  await auditSkillsLab(page,'phone revoked state');
  assert.ok(responses.length >= 2, 'Skills Lab screen and its authorized data reload should use the owner API');
  assert.ok(responses.every(item => item.status === 200), 'Skills Lab owner API reads should succeed for Direct Home');
  assert.deepEqual(errors, [], 'Skills Lab route should not produce uncaught browser errors');
  console.log(`Direct Home Skills Lab passed: route navigation, owner API, SIMULATE level, ${data.body.actions.length} registered actions, controlled model-draft submission, model-free draft, non-destructive draft revision, qualification, simulation-only run, and evidence-preserving package revocation.`);
} finally {
  await browser.close();
}
