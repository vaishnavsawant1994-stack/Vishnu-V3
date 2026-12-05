import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = new URL('../', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8');
const [css, source] = await Promise.all([read('pwa/reference-pages.css'), read('pwa/reference-pages.js')]);
const fixture = `
    window.escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    window.sectionIcon = () => '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/></svg>';
    window.sectionCap = value => String(value || "").replace(/[-_]+/g, " ").replace(/\b\w/g, c => c.toUpperCase());
    window.knowledgeTypeLabel = item => String(item?.metadata?.knowledge_kind || item?.media_type || 'Knowledge item');
    window.showToast = message => { window.lastToast = String(message || ''); };
    window.previewMutations = [];
    window.createdConversations = 0;
    window.createConversation = async () => { window.createdConversations++; return { id: 'new' }; };
    window.openConversation = async id => { document.body.dataset.openConversation = id; };
    window.updateSidebarPin = async () => {};
    window.openMemoryDetail = async () => {};
    window.openKnowledgeDetail = async () => {};
    window.openProject = async () => {};
    window.openAppDrawer = () => { let drawer = document.getElementById('fixtureDrawer'); if (!drawer) { drawer = document.createElement('aside'); drawer.id = 'fixtureDrawer'; drawer.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#111'; drawer.innerHTML = '<button id="appConversations">Conversations</button>'; document.body.append(drawer); } drawer.hidden = false; };
    window.closeAllDrawers = () => { const drawer = document.getElementById('fixtureDrawer'); if (drawer) drawer.hidden = true; };
    window.api = async (path, options = {}) => {
      if (!['GET','HEAD'].includes(String(options.method || 'GET').toUpperCase())) window.previewMutations.push({path, method:options.method});
      if (path.startsWith('/everyday/timeline')) return { items: [
        { id:'task-1',kind:'task',title:'Review Personal AI mobile UI',description:'Review screens',due_at:new Date(new Date().setHours(9,30,0,0)).toISOString(),status:'scheduled' },
        { id:'meeting-1',kind:'commitment',title:'Design review',due_at:new Date(new Date().setHours(11,0,0,0)).toISOString(),status:'scheduled' },
        { id:'plan-1',kind:'plan',title:'Plan tomorrow',due_at:new Date(new Date().setHours(16,30,0,0)).toISOString(),status:'scheduled' }
      ]};
      if (path.startsWith('/projects/timeline')) return { items: [] };
      if (path.startsWith('/conversations')) return { conversations: [{ id:'conversation-1',title:'Today page spacing review',preview:'Review the spacing changes.',updated_at:new Date().toISOString() }] };
      if (path === '/preferences') return { pinned_sidebar_items: [] };
      return { items: [], memories: [], collections: [], sources: [], activities: [] };
    };
    window.openModule = name => { window.closeAllDrawers(); document.getElementById('modulePanel').dataset.surface = name; return Promise.resolve(); };
`;
const browser = await chromium.launch({ headless: true });
try {
  for (const viewport of [{ width: 390, height: 844 }, { width: 768, height: 1024 }, { width: 1440, height: 900 }]) {
    const page = await browser.newPage({ viewport, isMobile: viewport.width < 500, hasTouch: viewport.width < 500 });
    await page.setContent('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><div class="app-shell"><header class="topbar">Vishnu</header><nav class="nav">Home</nav><section class="module-panel open" id="modulePanel"><header class="module-head">Old module header</header><div class="module-body" id="moduleBody"></div></section></div>');
    await page.addStyleTag({ content: css });
    await page.addScriptTag({ content: fixture });
    await page.addScriptTag({ content: source.replace("const preview=()=>new URLSearchParams(location.search).get('uiDemo')==='1';", 'const preview=()=>true;') });
    await page.evaluate(() => window.openModule('today'));
    await page.locator('.rp-page[data-rp-page="today"]').waitFor();
    await page.getByRole('button', { name: /2 Tasks/ }).waitFor();
    await page.getByRole('button', { name: /1 Meetings/ }).waitFor();
    await page.getByRole('button', { name: /1 Plans/ }).waitFor();
    const layout = await page.evaluate(() => ({
      width: innerWidth,
      bodyWidth: document.documentElement.scrollWidth,
      mainWidth: document.querySelector('.rp-main').clientWidth,
      pageWidth: document.querySelector('.rp-page').getBoundingClientRect().width,
      topbarDisplay: getComputedStyle(document.querySelector('.topbar')).display,
      headingCount: document.querySelectorAll('.rp-heading').length,
      menuCount: document.querySelectorAll('.rp-top-mobile [data-rp-menu]').length,
      pageName: document.querySelector('.rp-page').dataset.rpPage
    }));
    assert.ok(layout.bodyWidth <= layout.width + 1, `No horizontal page overflow at ${viewport.width}px: ${JSON.stringify(layout)}`);
    assert.equal(layout.headingCount, 1, 'One page heading should render');
    assert.equal(layout.menuCount, 1, 'One working hamburger should render');
    assert.equal(layout.topbarDisplay, 'none', 'Global app header should not duplicate reference page header');
    if (viewport.width <= 760) {
      assert.equal(await page.locator('.rp-page[data-rp-page="today"] .rp-top-mobile strong').evaluate(el => getComputedStyle(el).display), 'block');
      assert.equal(await page.locator('.rp-page[data-rp-page="today"] .rp-heading h1 .rp-mobile-date').evaluate(el => getComputedStyle(el).display), 'inline');
      const order = await page.evaluate(() => ['.rp-summary','.rp-focus','.rp-timeline-wrap','.rp-sidebar>.rp-panel:not(.rp-focus)'].map(selector => document.querySelector(selector)?.getBoundingClientRect().top));
      assert.ok(order[0] < order[1] && order[1] < order[2] && order[2] < order[3], `Today mobile content should follow the reference order: ${order}`);
    }
    if (viewport.width <= 760) {
      await page.locator('[data-rp-menu]').click();
      await page.locator('#appConversations').click();
    } else {
      await page.evaluate(() => window.openModule('conversations'));
    }
    await page.locator('.rp-page[data-rp-page="conversations"]').waitFor();
    assert.equal(await page.locator('#fixtureDrawer').isVisible(), false, 'Conversation navigation should leave the drawer and open the page');
    assert.equal(await page.locator('.rp-page[data-rp-page="conversations"] .rp-conversation-layout').count(), 1);
    assert.equal(await page.locator('.rp-conv-tools>.rp-search').count(), 1, 'Conversation search should share the toolbar with its filters');
    assert.equal(await page.locator('.rp-page[data-rp-page="conversations"] .rp-actions-group .rp-button').isVisible(), true);
    if (viewport.width > 760) {
      const toolbarRows = await page.locator('.rp-conv-tools').evaluate(el => [...el.children].map(child => Math.round(child.getBoundingClientRect().top)));
      assert.ok(Math.max(...toolbarRows)-Math.min(...toolbarRows) <= 4, `Search, filters and sort should share one desktop toolbar row: ${toolbarRows}`);
      assert.equal(await page.locator('.rp-page[data-rp-page="conversations"] .rp-actions>[data-rp-new-chat]').isVisible(), false, 'Conversation footer should not duplicate New chat actions');
    }
    await page.evaluate(() => window.openModule('tools'));
    await page.locator('.rp-page[data-rp-page="tools"]').waitFor();
    assert.equal(await page.locator('.rp-page[data-rp-page="tools"] .rp-heading').count(), 1, 'Tools should have one page heading and shell');
    await page.locator('.rp-tool-card').filter({ hasText: 'Web research' }).waitFor();
    assert.equal(await page.locator('.rp-tool-card').count(), 5, 'Tools page should show all five reference capabilities');
    assert.equal(await page.getByText('Tools run when you ask Vishnu to use them.').count(), 1);
    await page.getByPlaceholder('Search tools').fill('image');
    assert.equal(await page.locator('.rp-tool-card').count(), 1, 'Tools search should filter tool cards');
    await page.getByPlaceholder('Search tools').fill('');
    await page.getByRole('button', { name: 'Plan', exact: true }).click();
    assert.equal(await page.locator('.rp-tool-card').count(), 1, 'Tools category chips should filter by category');
    await page.getByPlaceholder('Search tools').fill('no such capability');
    await page.getByRole('button', { name: 'Clear search and filters' }).first().click();
    assert.equal(await page.locator('.rp-tool-card').count(), 5, 'Tools empty-state reset should restore the full list');
    if (viewport.width <= 760) {
      await page.locator('[data-rp-tool-select="web-research"]').click();
      assert.equal(await page.locator('.rp-tool-detail.open').count(), 1, 'Mobile tool details should open as a detail view');
      await page.locator('[data-rp-tool-back]').click();
    }
    assert.equal(await page.locator('.rp-page[data-rp-page="tools"] .rp-actions').isVisible(), true);
    await page.evaluate(() => window.openModule('workflows'));
    await page.locator('.rp-page[data-rp-page="workflows"]').waitFor();
    assert.equal(await page.locator('.rp-page[data-rp-page="workflows"] .rp-heading').count(), 1, 'Workflows should have one page heading and shell');
    await page.locator('.rp-workflow-card').first().waitFor();
    assert.equal(await page.locator('.rp-workflow-card').count(), 5, 'Workflow preview includes fifth active item for truthful summary totals');
    assert.match(await page.locator('.rp-workflow-summary').innerText(), /3\s+active[\s\S]*1\s+paused[\s\S]*1\s+needs review/);
    await page.getByPlaceholder('Search workflows').fill('weekly planning');
    assert.equal(await page.locator('.rp-workflow-card').count(), 1, 'Workflow search should filter the persisted/demo source list');
    await page.getByPlaceholder('Search workflows').fill('');
    assert.equal(await page.locator('.rp-page[data-rp-page="workflows"] .rp-actions').isVisible(), true);
    await page.locator('[data-rp-create-workflow]').click();
    assert.equal(await page.locator('dialog.rp-add-dialog').count(), 0, 'Preview workflow creation must not open a writable form');
    assert.match(await page.evaluate(() => window.lastToast), /Preview only/);
    await page.locator('[data-rp-workflow-run]').first().click();
    assert.match(await page.evaluate(() => window.lastToast), /not started/);
    await page.locator('[data-rp-workflow-pause]').first().click();
    assert.match(await page.evaluate(() => window.lastToast), /not changed/);
    await page.evaluate(() => window.openModule('automations'));
    await page.locator('.rp-page[data-rp-page="automations"] h1').waitFor();
    await page.locator('[data-rp-automation="demo-automation"]').waitFor();
    assert.match(await page.locator('.rp-page[data-rp-page="automations"]').innerText(), /Preview records.*sample only/);
    await page.locator('[data-rp-automation-toggle]').click();
    assert.match(await page.evaluate(() => window.lastToast), /Preview only.*not changed/);
    assert.equal(await page.evaluate(() => window.vishnuReferencePages.openAutomationReference('demo-automation')), true, 'exact Automation reference should open its own destination');
    assert.equal(await page.evaluate(() => window.vishnuReferencePages.openAutomationReference('missing-automation')), false, 'stale Automation reference must fail closed');
    assert.equal(await page.locator('.rp-page[data-rp-page="automations"] h2').innerText(), 'Morning briefing');
    await page.evaluate(() => window.openModule('today'));
    await page.locator('.rp-page[data-rp-page="today"]').waitFor();
    await page.locator('[data-rp-add]').click();
    assert.match(await page.evaluate(() => window.lastToast), /not saved/);
    await page.evaluate(() => window.openModule('memory'));
    await page.locator('.rp-page[data-rp-page="memory"]').waitFor();
    await page.locator('.rp-page[data-rp-page="memory"] [data-rp-add]').click();
    assert.match(await page.evaluate(() => window.lastToast), /not saved/);
    await page.evaluate(() => window.openModule('knowledge'));
    await page.locator('.rp-page[data-rp-page="knowledge"]').waitFor();
    await page.locator('.rp-page[data-rp-page="knowledge"] [data-rp-add]:visible').first().click();
    assert.match(await page.evaluate(() => window.lastToast), /not saved/);
    await page.evaluate(() => window.openModule('conversations'));
    await page.locator('.rp-page[data-rp-page="conversations"]').waitFor();
    await page.locator('.rp-page[data-rp-page="conversations"] [data-rp-new-chat]').first().click();
    assert.match(await page.evaluate(() => window.lastToast), /no conversation is created/);
    assert.equal(await page.evaluate(() => window.createdConversations), 0, 'Preview New Chat must not create an owner conversation');
    assert.deepEqual(await page.evaluate(() => window.previewMutations), [], 'Preview actions must never call a mutating API');
    await page.close();
  }
  const actionPage = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await actionPage.route('http://vishnu.test/**', route => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }));
  await actionPage.goto('http://vishnu.test/');
  await actionPage.setContent('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><div class="app-shell"><header class="topbar">Vishnu</header><nav class="nav">Home</nav><section class="module-panel open" id="modulePanel"><header class="module-head">Old module header</header><div class="module-body" id="moduleBody"></div></section></div>');
  await actionPage.addStyleTag({ content: css });
  await actionPage.addScriptTag({ content: fixture });
  await actionPage.addScriptTag({ content: source });
  await actionPage.evaluate(() => {
    window.calls = [];
    window.confirmations = [];
    window.confirmNext = true;
    window.failWorkflowAction = '';
    window.workflows = ['approve','reject','cancel','resume','recovery','confirm','retry'].map(kind => ({
      id: `wf-${kind}`, title: `Workflow ${kind}`, enabled: true, paused: false,
      trigger: { type: 'manual' }, data_scope: 'Fixture only', steps: [{ kind: 'prompt', prompt: `Safe ${kind} fixture.` }],
    }));
    window.workflowRunRequests = [];
    window.automations = [{ automation_id: 'auto-exact', title: 'Fixture automation', enabled: false, last_run_at: null, next_run_at: null }];
    window.workflowRuns = [
      { id: 'run-approve', workflow_id: 'wf-approve', status: 'waiting_approval', current_step: 1, updated_at: new Date().toISOString() },
      { id: 'run-reject', workflow_id: 'wf-reject', status: 'waiting_approval', current_step: 1, updated_at: new Date().toISOString() },
      { id: 'run-cancel', workflow_id: 'wf-cancel', status: 'running', current_step: 1, updated_at: new Date().toISOString() },
      { id: 'run-resume', workflow_id: 'wf-resume', status: 'interrupted', current_step: 1, updated_at: new Date().toISOString() },
      { id: 'run-recovery', workflow_id: 'wf-recovery', status: 'recovery_required', current_step: 1, updated_at: new Date().toISOString() },
      { id: 'run-confirm', workflow_id: 'wf-confirm', status: 'waiting_approval', current_step: 1, updated_at: new Date().toISOString() },
    ];
    window.requestConfirmation = async (message, options) => { window.confirmations.push({ message, options }); return window.confirmNext; };
    window.openWorkflowRunDetail = button => { window.lastRunDetail = { runId: button.dataset.runDetail, workflowId: button.dataset.workflowId }; };
    window.api = async (path, options = {}) => {
      window.calls.push({ path, method: options.method || 'GET' });
      if (path === '/workflows' && !options.method) return { workflows: window.workflows, runs: window.workflowRuns };
      if (path === '/workflows/wf-retry/run' && options.method === 'POST') {
        const body = JSON.parse(options.body);
        window.workflowRunRequests.push(body);
        if (window.workflowRunRequests.length === 1) {
          window.workflowRuns.unshift({ run_id: 'run-retry', workflow_id: 'wf-retry', status: 'queued', idempotency_key: body.idempotency_key, updated_at: new Date().toISOString() });
          throw new Error('Connection lost after queueing.');
        }
        return { workflow_id: 'wf-retry', run_id: 'run-retry', status: 'queued' };
      }
      if (path === '/automation-visibility/automations?limit=100' && !options.method) return { automations: window.automations };
      if (path === `/automation-visibility/automations/${window.automations[0].automation_id}/enabled` && options.method === 'POST') { window.automations[0].enabled = JSON.parse(options.body).enabled; return { automation_id: window.automations[0].automation_id, enabled: window.automations[0].enabled }; }
      if (path.startsWith('/workflows/runs/') && options.method === 'POST') {
        if (window.failWorkflowAction === path) throw new Error('Temporary workflow action failure.');
        const [, , , runId, action] = path.split('/');
        const run = window.workflowRuns.find(item => item.id === runId);
        if (run && path.endsWith('/recovery/link')) run.recovery_transaction_id = `tx-${runId}`;
        else if (run && path.endsWith('/recovery/refresh')) run.error = 'W7 verified prior effect; owner may resume';
        else if (run) run.status = ({ approve: 'completed', reject: 'failed', cancel: 'cancelled', resume: 'running' })[action] || run.status;
        return { run_id: runId, status: run?.status, recovery_transaction_id: run?.recovery_transaction_id };
      }
      return {};
    };
  });
  await actionPage.evaluate(() => window.openModule('automations'));
  await actionPage.locator('.rp-page[data-rp-page="automations"] h1').waitFor();
  await actionPage.getByRole('heading', { name: 'Fixture automation' }).waitFor();
  assert.ok((await actionPage.evaluate(() => window.calls.map(call => call.path))).includes('/automation-visibility/automations?limit=100'),
    'Automations must load from the owner visibility projection');
  assert.equal(await actionPage.evaluate(() => window.vishnuReferencePages.openAutomationReference('auto-exact')), true,
    'an exact automation ID must resolve into the Automation detail view');
  assert.equal(await actionPage.locator('[data-rp-automation="auto-exact"].selected').count(), 1,
    'opening the notification reference must select only the matching Automation');
  assert.equal(await actionPage.evaluate(() => window.vishnuReferencePages.openAutomationReference('stale-automation')), false,
    'a stale Automation reference must not guess another record');
  assert.deepEqual(await actionPage.evaluate(() => window.calls.filter(call => call.method !== 'GET')), [],
    'opening and resolving an Automation notification must remain read-only');
  await actionPage.evaluate(() => { window.confirmNext = false; });
  await actionPage.getByRole('button', { name: 'Enable automation' }).click();
  await actionPage.waitForFunction(() => window.confirmations.at(-1)?.message.includes('Future scheduled runs may start'));
  assert.equal(await actionPage.evaluate(() => window.calls.filter(call => call.method === 'POST').length), 0,
    'cancelling Automation confirmation must make no API write');
  await actionPage.evaluate(() => { window.confirmNext = true; });
  await actionPage.getByRole('button', { name: 'Enable automation' }).click();
  await actionPage.waitForFunction(() => window.automations[0].enabled === true);
  await actionPage.getByRole('button', { name: 'Pause automation' }).waitFor();
  assert.deepEqual(await actionPage.evaluate(() => window.calls.filter(call => call.method === 'POST').map(call => call.path)),
    ['/automation-visibility/automations/auto-exact/enabled'], 'the confirmed change must target the exact Automation');
  const automationWriteCount = await actionPage.evaluate(() => window.calls.filter(call => call.method !== 'GET').length);
  await actionPage.evaluate(() => window.openModule('workflows'));
  await actionPage.locator('.rp-page[data-rp-page="workflows"]').waitFor();
  assert.equal(await actionPage.evaluate(() => window.vishnuReferencePages.openWorkflowReference('run-approve')), true,
    'a canonical run reference from a notification should resolve through the actual Workflow page');
  assert.equal(await actionPage.locator('[data-rp-workflow="wf-approve"]').getAttribute('aria-expanded'), 'true',
    'opening a run reference should select its owning Workflow in the page');
  assert.equal(await actionPage.evaluate(() => window.vishnuReferencePages.openWorkflowReference('stale-run-reference')), false,
    'a stale notification reference should not select a guessed Workflow');
  assert.equal(await actionPage.evaluate(() => window.calls.filter(call => call.method !== 'GET').length), automationWriteCount,
    'resolving a Workflow notification reference must not mutate or execute work');
  assert.equal(await actionPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true,
    'run lifecycle controls should fit the phone-width Workflows page');
  await actionPage.locator('[data-rp-workflow="wf-retry"]').click();
  await actionPage.locator('[data-rp-workflow-run="wf-retry"]').click();
  await actionPage.waitForFunction(() => /same request ID/.test(window.lastToast || ''));
  assert.equal(await actionPage.evaluate(() => window.workflowRunRequests.length), 1,
    'the ambiguous first response should record one run request');
  const firstRetryAttempt = await actionPage.evaluate(id => JSON.parse(sessionStorage.getItem(`vishnu.workflow.run.pending:${encodeURIComponent(id)}`)), 'wf-retry');
  assert.equal(firstRetryAttempt.key, (await actionPage.evaluate(() => window.workflowRunRequests[0].idempotency_key)),
    'the retry key should survive a page reload in the current tab session');
  await actionPage.locator('[data-rp-workflow-run="wf-retry"]').click();
  await actionPage.waitForFunction(() => window.lastToast === 'Workflow run queued');
  const retryRequests = await actionPage.evaluate(() => window.workflowRunRequests);
  assert.equal(retryRequests.length, 2);
  assert.equal(retryRequests[0].idempotency_key, retryRequests[1].idempotency_key,
    'retry after an ambiguous response must reuse the same idempotency key');
  assert.equal(await actionPage.evaluate(() => window.workflowRuns.filter(run => run.workflow_id === 'wf-retry').length), 1,
    'retry must not create a second canonical run');
  assert.equal(await actionPage.locator('[data-rp-workflow-run="wf-retry"]').isDisabled(), true,
    'the UI should prevent another manual run while the confirmed run is queued');
  assert.equal(await actionPage.evaluate(id => sessionStorage.getItem(`vishnu.workflow.run.pending:${encodeURIComponent(id)}`), 'wf-retry'), null,
    'the stored retry key should be cleared after the canonical run projection confirms it');
  await actionPage.locator('[data-rp-workflow="wf-approve"]').click();
  await actionPage.getByRole('button', { name: 'View outcome' }).click();
  assert.deepEqual(await actionPage.evaluate(() => window.lastRunDetail), { runId: 'run-approve', workflowId: 'wf-approve' });
  await actionPage.getByRole('button', { name: 'Approve once' }).click();
  await actionPage.waitForFunction(() => window.calls.some(call => call.path === '/workflows/runs/run-approve/approve'));
  assert.match((await actionPage.evaluate(() => window.confirmations.at(-1).message)), /Approve this workflow step once/);
  await actionPage.locator('[data-rp-workflow="wf-reject"]').click();
  await actionPage.getByRole('button', { name: 'Reject', exact: true }).click();
  await actionPage.waitForFunction(() => window.calls.some(call => call.path === '/workflows/runs/run-reject/reject'));
  await actionPage.locator('[data-rp-workflow="wf-cancel"]').click();
  await actionPage.getByRole('button', { name: 'Cancel run' }).click();
  await actionPage.waitForFunction(() => window.calls.some(call => call.path === '/workflows/runs/run-cancel/cancel'));
  await actionPage.locator('[data-rp-workflow="wf-resume"]').click();
  await actionPage.getByRole('button', { name: 'Resume checkpoint' }).click();
  await actionPage.waitForFunction(() => window.calls.some(call => call.path === '/workflows/runs/run-resume/resume'));
  await actionPage.locator('[data-rp-workflow="wf-recovery"]').click();
  assert.equal(await actionPage.locator('[data-rp-run-resume="run-recovery"]').count(), 0,
    'uncertain recovery runs must not expose a direct resume action');
  await actionPage.getByText(/Do not resume until the uncertain action has been verified/).waitFor();
  await actionPage.getByRole('button', { name: 'Link recovery review' }).click();
  await actionPage.waitForFunction(() => window.calls.some(call => call.path === '/workflows/runs/run-recovery/recovery/link'));
  assert.match((await actionPage.evaluate(() => window.confirmations.at(-1).message)), /does not repeat the original action/);
  await actionPage.getByRole('button', { name: 'Refresh recovery verification' }).click();
  await actionPage.waitForFunction(() => window.calls.some(call => call.path === '/workflows/runs/run-recovery/recovery/refresh'));
  assert.match((await actionPage.getByText(/Recovery evidence is verified/).textContent()), /explicit, policy-governed action/);
  await actionPage.getByRole('button', { name: 'Resume checkpoint' }).click();
  await actionPage.waitForFunction(() => window.calls.some(call => call.path === '/workflows/runs/run-recovery/resume'));
  await actionPage.locator('[data-rp-workflow="wf-confirm"]').click();
  await actionPage.evaluate(() => { window.confirmNext = false; });
  const previousWrites = await actionPage.evaluate(() => window.calls.filter(call => call.path.endsWith('/approve')).length);
  await actionPage.getByRole('button', { name: 'Approve once' }).click();
  await actionPage.waitForFunction(() => window.confirmations.at(-1)?.message.includes('Approve this workflow step once'));
  assert.equal(await actionPage.evaluate(() => window.calls.filter(call => call.path.endsWith('/approve')).length), previousWrites,
    'dismissing the approval confirmation must make no API write');
  await actionPage.evaluate(() => { window.confirmNext = true; window.failWorkflowAction = '/workflows/runs/run-confirm/approve'; });
  await actionPage.getByRole('button', { name: 'Approve once' }).click();
  await actionPage.waitForFunction(() => window.lastToast === 'Temporary workflow action failure.');
  assert.equal(await actionPage.getByRole('button', { name: 'Approve once' }).isEnabled(), true,
    'a rejected action stays retryable');
  const runActionPaths = await actionPage.evaluate(() => window.calls.filter(call => call.path.startsWith('/workflows/runs/')).map(call => call.path));
  assert.deepEqual(runActionPaths, [
    '/workflows/runs/run-approve/approve', '/workflows/runs/run-reject/reject', '/workflows/runs/run-cancel/cancel',
    '/workflows/runs/run-resume/resume', '/workflows/runs/run-recovery/recovery/link',
    '/workflows/runs/run-recovery/recovery/refresh', '/workflows/runs/run-recovery/resume',
    '/workflows/runs/run-confirm/approve',
  ]);
  await actionPage.close();
  console.log('Reference-page browser checks passed: responsive preview/navigation plus phone-width workflow outcome, approve/reject, cancel, interrupted resume, recovery linking, verification-gated resume, confirmation cancel, retryable failures, and Automation exact-ID control confirmation.');
} finally {
  await browser.close();
}
