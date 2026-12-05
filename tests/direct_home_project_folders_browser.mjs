import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8771').replace(/\/$/, '');
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || process.env.PLAYWRIGHT_EXECUTABLE_PATH;
const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });

try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device');

  const stamp = String(Date.now());
  const project = await page.evaluate(async stamp => {
    const result = await window.vishnuChatBridge.api('/projects', {
      method: 'POST',
      body: JSON.stringify({
        name: `Folder UI journey ${stamp}`, goal: 'Verify project folders', description: 'Disposable browser fixture',
        project_type: 'personal', target_date: null, success_criteria: '', instructions: '', context_notes: '',
        tasks: [], milestones: [],
      }),
    });
    return result.project;
  }, stamp);
  await page.evaluate(() => window.openModule('projects'));
  const card = page.locator('.project-card').filter({ hasText: project.name });
  await card.waitFor({ state: 'visible' });

  await page.getByRole('button', { name: 'Create project folder' }).click();
  const createDialog = page.locator('dialog.project-dialog');
  await createDialog.waitFor({ state: 'visible' });
  await createDialog.locator('input[name="name"]').fill(`Research ${stamp}`);
  await createDialog.getByRole('button', { name: 'Save' }).click();
  await page.waitForFunction(async stamp => {
    const select = document.querySelector('#projectFolderFilter');
    return [...(select?.options || [])].some(option => option.textContent === `Research ${stamp}`);
  }, stamp);
  const folders = await page.evaluate(() => window.vishnuChatBridge.api('/projects/folders'));
  const folder = folders.folders.find(item => item.name === `Research ${stamp}`);
  assert.ok(folder, 'the visible folder creation must persist to the canonical API');

  const assignment = card.getByLabel(`Move ${project.name} to folder`);
  const moveResponse = page.waitForResponse(response =>
    new URL(response.url()).pathname.endsWith(`/projects/${project.id}/folder`) && response.request().method() === 'PATCH');
  await assignment.selectOption(folder.id);
  const move = await moveResponse;
  const moveBody = await move.json();
  assert.equal(move.status(), 200, `folder move endpoint rejected the assignment: ${JSON.stringify(moveBody)}`);
  assert.equal(moveBody.project?.folder_id, folder.id, 'the canonical folder move response must confirm the saved folder');
  await page.waitForFunction(async ({ projectId, folderId }) => {
    const data = await window.vishnuChatBridge.api(`/projects/${encodeURIComponent(projectId)}`);
    return data.project?.folder_id === folderId;
  }, { projectId: project.id, folderId: folder.id });
  await page.getByLabel('Filter by project folder').selectOption(folder.id);
  const filterState = await page.evaluate(() => ({
    selected: document.querySelector('#projectFolderFilter')?.value,
    filter: projectFolderFilter,
    rows: projectRows.map(item => ({ name: item.name, folder_id: item.folder_id })),
    cards: [...document.querySelectorAll('.project-card h2')].map(node => node.textContent),
  }));
  assert.equal(await card.count(), 1,
    `folder filtering must show the assigned Project: ${JSON.stringify(filterState)}`);
  await page.getByLabel('Filter by project folder').selectOption('unfiled');
  assert.equal(await card.count(), 0, 'Unfiled must exclude the assigned Project');

  await page.getByLabel('Filter by project folder').selectOption('all');
  await page.getByRole('button', { name: 'Manage folders' }).click();
  let manageDialog = page.locator('dialog.project-dialog[open]');
  await manageDialog.waitFor({ state: 'visible' });
  const folderRow = manageDialog.locator(`[data-folder-row="${folder.id}"]`);
  await folderRow.locator('input').fill(`Research Notes ${stamp}`);
  await folderRow.getByRole('button', { name: 'Save name' }).click();
  await page.waitForFunction(async stamp => {
    const result = await window.vishnuChatBridge.api('/projects/folders');
    return result.folders.some(item => item.name === `Research Notes ${stamp}`);
  }, stamp);
  await manageDialog.waitFor({ state: 'visible' });
  await manageDialog.locator(`[data-folder-row="${folder.id}"]`).waitFor({ state: 'visible' });
  const renamed = (await page.evaluate(() => window.vishnuChatBridge.api('/projects/folders')))
    .folders.find(item => item.name === `Research Notes ${stamp}`);
  assert.ok(renamed, 'the renamed folder must remain in the canonical folder list');
  await manageDialog.locator(`[data-folder-delete="${renamed.id}"]`).click();
  await page.locator('#actionDialog').waitFor({ state: 'visible' });
  assert.match(await page.locator('#actionDialogMessage').textContent(), /Projects in it will move to Unfiled/i);
  await page.locator('#actionDialogSubmit').click();
  await page.waitForFunction(async ({ projectId, folderId }) => {
    const data = await window.vishnuChatBridge.api(`/projects/${encodeURIComponent(projectId)}`);
    const list = await window.vishnuChatBridge.api('/projects/folders');
    return data.project?.folder_id == null && !list.folders.some(item => item.id === folderId);
  }, { projectId: project.id, folderId: renamed.id });
  const savedProject = await page.evaluate(async id => window.vishnuChatBridge.api(`/projects/${encodeURIComponent(id)}`), project.id);
  assert.equal(savedProject.project.id, project.id, 'deleting the folder must preserve the Project record');
  assert.equal(savedProject.project.folder_id, null, 'deleting the folder must move the Project to Unfiled');
  assert.deepEqual(errors, [], 'Project folder actions must not raise browser errors');
  console.log('Direct Home Project folders passed at 390px: create, assign, filter, rename, confirmed delete, and canonical Project preservation.');
} finally {
  await browser.close();
}
