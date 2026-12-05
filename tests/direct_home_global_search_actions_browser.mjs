import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8771').replace(/\/$/, '');
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || process.env.PLAYWRIGHT_EXECUTABLE_PATH;
const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });

try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', async dialog => {
    if (dialog.type() === 'prompt' && dialog.message().includes('Move this existing conversation to a Project')) {
      const match = dialog.message().match(/(\d+)\. Live Search Project/);
      await dialog.accept(match?.[1] || '');
    } else if (dialog.type() === 'prompt' && dialog.message().includes('Move this original conversation to a Workspace')) {
      const match = dialog.message().match(/(\d+)\. Live Search Workspace/);
      await dialog.accept(match?.[1] || '');
    } else if (dialog.type() === 'prompt') await dialog.accept('Live Search task');
    else await dialog.accept();
  });
  await page.addInitScript(() => {
    window.__copiedSearchLink = '';
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async value => { window.__copiedSearchLink = String(value); } },
    });
  });
  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device');

  const stamp = String(Date.now());
  const fixtures = await page.evaluate(async stamp => {
    const projectResponse = await window.vishnuChatBridge.api('/projects', {
      method: 'POST', body: JSON.stringify({
        name: `Live Search Project ${stamp}`, goal: 'Verify real Global Search actions', description: 'Disposable browser record',
        project_type: 'personal', target_date: null, success_criteria: '', instructions: '', context_notes: '', tasks: [], milestones: [],
      }),
    });
    const workspaceResponse = await window.vishnuChatBridge.api('/workspaces', {
      method: 'POST', body: JSON.stringify({
        name: `Live Search Workspace ${stamp}`, description: 'Disposable browser record', workspace_type: 'personal',
      }),
    });
    const createConversation = title => window.vishnuChatBridge.api('/conversations', {
      method: 'POST', body: JSON.stringify({ title, context_type: 'personal' }),
    });
    const first = await createConversation(`Live Search ${stamp} primary`);
    const second = await createConversation(`Live Search ${stamp} delete`);
    return {
      project: projectResponse.project,
      workspace: workspaceResponse.workspace,
      primary: first.conversation,
      deletion: second.conversation,
    };
  }, stamp);

  await page.evaluate(() => window.openModule('search'));
  await page.locator('#moduleBody .global-search-page').waitFor({ state: 'visible' });
  await page.locator('#globalSearchQuery').fill(`Live Search ${stamp}`);
  await page.locator('#gsForm').evaluate(form => form.requestSubmit());
  const firstResult = page.locator(`[data-gs-id="${fixtures.primary.id}"]`);
  const secondResult = page.locator(`[data-gs-id="${fixtures.deletion.id}"]`);
  await firstResult.waitFor({ state: 'visible' });
  await secondResult.waitFor({ state: 'visible' });

  await firstResult.click();
  await page.locator('#gsDetail.mobile-open').waitFor();
  await page.locator('#gsDetail [data-gs-action="copy"]').click();
  await page.getByText('Private in-app reference copied. It does not grant anyone access.').waitFor();
  assert.match(await page.evaluate(() => window.__copiedSearchLink), new RegExp(`#search/conversations/${fixtures.primary.id}/`));

  await page.locator('.gs-result-more').evaluate(element => { element.open = true; });
  await page.locator('#gsDetail [data-gs-action="organize"]').click();
  await page.waitForTimeout(1800);
  const projectMoveNotice = await page.locator('#gsNotice').textContent();
  assert.equal(projectMoveNotice, 'The original conversation is now linked to the selected Project.', `Project move was not confirmed: ${projectMoveNotice}`);
  const projectScope = await page.evaluate(async id => window.vishnuChatBridge.api(`/conversations/${encodeURIComponent(id)}/history-detail`), fixtures.primary.id);
  assert.equal(projectScope.conversation.context.project_id, fixtures.project.id, 'Project organization must persist in canonical conversation context');

  await page.locator('#gsDetail [data-gs-action="task"]').click();
  await page.getByText('Project task created and confirmed.').waitFor();
  const savedProject = await page.evaluate(async id => window.vishnuChatBridge.api(`/projects/${encodeURIComponent(id)}`), fixtures.project.id);
  assert.ok(savedProject.project.tasks.some(task => task.title === 'Live Search task'), 'Create Task must persist in the canonical Project');

  await page.locator('.gs-result-more summary').click();
  await page.locator('[data-gs-action="workspace-organize"]').click();
  await page.getByText(`Original conversation successfully moved to Workspace ${fixtures.workspace.name}.`).waitFor();
  const workspaceScope = await page.evaluate(async id => window.vishnuChatBridge.api(`/conversations/${encodeURIComponent(id)}/history-detail`), fixtures.primary.id);
  assert.equal(workspaceScope.conversation.context.workspace_id, fixtures.workspace.id, 'Workspace organization must persist in canonical conversation context');
  assert.equal(workspaceScope.conversation.context.project_id || '', '', 'moving to Workspace must clear the former Project context');

  const [download, exportResponse] = await Promise.all([
    page.waitForEvent('download'),
    page.waitForResponse(response => response.url().includes(`/conversations/${fixtures.primary.id}/export`)),
    page.locator('.gs-result-more').evaluate(element => { if (!element.open) element.open = true; }),
    page.locator('[data-gs-action="export"]').click(),
  ]).then(([download, response]) => [download, response]);
  assert.equal(exportResponse.status(), 200, 'Export must call the authenticated conversation authority');
  assert.match(download.suggestedFilename(), /vishnu-conversation-.*json/);

  await page.locator('.gs-result-more').evaluate(element => { element.open = true; });
  await page.locator('[data-gs-action="archive"]').click();
  await page.getByText('Conversation archived. Open Conversation History to restore it.').waitFor();
  const archived = await page.evaluate(async id => window.vishnuChatBridge.api(`/conversations/${encodeURIComponent(id)}/history-detail`), fixtures.primary.id);
  assert.ok(archived.conversation.closed_at, 'Archive must persist a closed timestamp');
  const restored = await page.evaluate(async id => window.vishnuChatBridge.api(`/conversations/${encodeURIComponent(id)}/restore`, { method: 'POST' }), fixtures.primary.id);
  assert.equal(restored.status, 'restored', 'the existing canonical restore authority must recover the archived conversation');

  await secondResult.waitFor({ state: 'visible' });
  await secondResult.click();
  await page.locator('#gsDetail.mobile-open').waitFor();
  await page.locator('.gs-result-more summary').click();
  await page.locator('[data-gs-action="delete"]').click();
  await page.getByText('Conversation deleted by its authoritative service.').waitFor();
  const deleted = await page.evaluate(async id => {
    try { await window.vishnuChatBridge.api(`/conversations/${encodeURIComponent(id)}/history-detail`); return false; }
    catch (error) { return /404|not found/i.test(String(error.message || error)); }
  }, fixtures.deletion.id);
  assert.equal(deleted, true, 'confirmed deletion must remove the canonical conversation');
  assert.deepEqual(errors, [], 'live Global Search mutations must not raise browser errors');
  console.log('Direct Home Global Search actions passed at 390px: canonical Project/Workspace moves, task persistence, export, archive/restore, delete, and private link copy.');
} finally {
  await browser.close();
}
