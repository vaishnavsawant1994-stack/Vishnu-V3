import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8775').replace(/\/$/, '');
const workspaceName = `Direct Home Workspace lifecycle ${Date.now()}`;
const projectName = `Workspace Knowledge project ${Date.now()}`;
const unrelatedProjectName = `Unrelated Knowledge project ${Date.now()}`;
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}) });

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', dialog => dialog.accept());
  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 20000 });

  const project = await page.evaluate(async name => (await window.vishnuChatBridge.api('/projects', {
    method: 'POST', body: JSON.stringify({ name, project_type: 'research' }),
  })).project, projectName);
  const linkedDocument = await page.evaluate(async ({ projectId, name }) => {
    const document = await window.vishnuChatBridge.api('/knowledge', {
    method: 'POST', body: JSON.stringify({ filename: `${name}.md`, title: `${name} source`,
      text: `Canonical source associated with the linked Project ${name}.`, metadata: { project_id: projectId } }),
    });
    return window.vishnuChatBridge.api(`/knowledge/${encodeURIComponent(document.id)}`, {
      method: 'PATCH', body: JSON.stringify({ metadata: { ...document.metadata, project_id: projectId } }),
    });
  }, { projectId: project.id, name: projectName });
  const workspaceDocument = await page.evaluate(async name => window.vishnuChatBridge.api('/knowledge', {
    method: 'POST', body: JSON.stringify({ filename: `${name}.md`, title: `${name} direct source`,
      text: `Canonical Knowledge linked directly to Workspace ${name}.` }),
  }), workspaceName);
  const otherProject = await page.evaluate(async name => (await window.vishnuChatBridge.api('/projects', {
    method: 'POST', body: JSON.stringify({ name, project_type: 'research' }),
  })).project, unrelatedProjectName);
  const unrelatedDocument = await page.evaluate(async ({ projectId, name }) => {
    const document = await window.vishnuChatBridge.api('/knowledge', {
    method: 'POST', body: JSON.stringify({ filename: `${name}.md`, title: `${name} source`,
      text: `This document belongs to another Project ${name}.`, metadata: { project_id: projectId } }),
    });
    return window.vishnuChatBridge.api(`/knowledge/${encodeURIComponent(document.id)}`, {
      method: 'PATCH', body: JSON.stringify({ metadata: { ...document.metadata, project_id: projectId } }),
    });
  }, { projectId: otherProject.id, name: unrelatedProjectName });

  await page.locator('.p2-tile-spaces').click();
  const osLibrary = page.locator('#vishnuOs1620');
  await osLibrary.getByRole('heading', { name: 'Workspaces', exact: true }).waitFor();
  await osLibrary.getByRole('button', { name: 'Open classic library' }).click();
  await page.locator('#moduleBody .ws-page').waitFor();
  await page.locator('[data-workspace-new]').first().click();
  await page.locator('[data-workspace-template="research"]').click();
  await page.locator('[data-workspace-form] [name="name"]').fill(workspaceName);
  await page.locator('[data-workspace-form] [name="description"]').fill('Local Direct Home lifecycle verification.');
  await page.locator('[data-workspace-form] button[type="submit"]').first().click();
  await page.getByRole('heading', { name: workspaceName, exact: true }).waitFor();

  const workspace = await page.evaluate(async name => {
    const result = await window.vishnuChatBridge.api('/workspaces?status=all');
    return result.workspaces.find(row => row.name === name);
  }, workspaceName);
  assert.ok(workspace, 'the created Workspace should be persisted in the canonical API');
  assert.equal(workspace.workspace_type, 'research', 'the selected template should set the Workspace type');

  await page.locator('[data-workspace-conversation]').click();
  const workspaceChat = page.locator('.p202d-root');
  await workspaceChat.waitFor();
  await page.getByText(`Welcome to ${workspaceName}`, { exact: false }).waitFor();
  const createChat = page.waitForResponse(response => response.url().includes(`/api/workspaces/${workspace.id}/conversations`) && response.request().method() === 'POST');
  await workspaceChat.getByRole('button', { name: '＋ New Chat', exact: true }).click();
  const chatResponse = await createChat;
  assert.equal(chatResponse.status(), 201, 'Workspace Chat should create its conversation through the canonical Workspace API');
  const chatBody = await chatResponse.json();
  assert.equal(chatBody.conversation.context.workspace_id, workspace.id, 'new chat must remain scoped to its Workspace');
  await workspaceChat.getByRole('button', { name: `${workspaceName} ⌄` }).click();
  await page.locator(`[data-workspace-card="${workspace.id}"]`).click();

  await page.locator('[data-workspace-link-project]').click();
  const linkDialog = page.locator('.ws-project-dialog');
  await linkDialog.waitFor();
  await linkDialog.locator('select').selectOption(project.id);
  await linkDialog.locator('button[type="submit"]').click();
  await page.getByText(projectName, { exact: true }).waitFor();
  const linkedWorkspace = await page.evaluate(async id => (await window.vishnuChatBridge.api('/workspaces?status=all')).workspaces.find(row => row.id === id), workspace.id);
  assert.deepEqual([linkedWorkspace.linked_project_count, linkedWorkspace.linked_file_count, linkedWorkspace.linked_agent_count], [1, 0, 1],
    'Workspace library resource counts must reflect canonical Project, file and Agent Workforce records');
  await page.locator('[data-workspace-knowledge]').click();
  await page.getByRole('heading', { name: `${workspaceName} · Knowledge`, exact: true }).waitFor();
  await page.getByText(`${projectName} source`, { exact: true }).waitFor();
  assert.equal(await page.getByText(`${unrelatedProjectName} source`, { exact: true }).count(), 0,
    'Workspace Knowledge must exclude documents from unlinked Projects');
  await page.locator('[data-workspace-link-knowledge]').click();
  const knowledgeDialog = page.getByRole('dialog', { name: 'Link existing Knowledge' });
  await knowledgeDialog.waitFor();
  await knowledgeDialog.locator('#ws-knowledge-select').selectOption(workspaceDocument.id);
  await knowledgeDialog.getByRole('button', { name: 'Link Knowledge' }).click();
  await page.getByText(`${workspaceName} direct source`, { exact: true }).waitFor();
  await page.locator(`[data-workspace-unlink-knowledge="${workspaceDocument.id}"]`).click();
  await page.locator(`[data-workspace-unlink-knowledge="${workspaceDocument.id}"]`).waitFor({ state: 'detached' });
  const canonicalAfterUnlink = await page.evaluate(id => window.vishnuChatBridge.api(`/knowledge/${encodeURIComponent(id)}`), workspaceDocument.id);
  assert.equal(canonicalAfterUnlink.title, `${workspaceName} direct source`,
    'removing a Workspace link must preserve its canonical Knowledge document');

  await page.locator('.ws-tabs [data-workspace-overview]').click();
  await page.locator(`[data-workspace-pin="${workspace.id}"]`).click();
  await page.waitForFunction(id => document.querySelector(`[data-workspace-pin="${id}"]`)?.textContent.includes('Unpin'), workspace.id);
  const pinned = await page.evaluate(async id => (await window.vishnuChatBridge.api('/workspaces?status=all')).workspaces.find(row => row.id === id), workspace.id);
  assert.equal(pinned.is_pinned, true, 'pin should persist through the canonical API');

  await page.locator(`[data-workspace-archive="${workspace.id}"]`).click();
  await page.locator('#moduleBody .ws-page [data-workspace-new]').first().waitFor();
  const archived = await page.evaluate(async id => (await window.vishnuChatBridge.api('/workspaces?status=archived')).workspaces.find(row => row.id === id), workspace.id);
  assert.equal(archived.status, 'archived', 'archive should persist while keeping the record available');

  await page.locator('[data-workspace-filter="archived"]').click();
  await page.locator(`[data-workspace-restore="${workspace.id}"]`).waitFor();
  const archivedListing = await page.locator('#moduleBody .ws-page').innerText();
  if (!archivedListing.includes(workspaceName)) throw new Error(`Archived Workspace did not render in its filter: ${archivedListing}`);
  const restoreButton = page.locator(`[data-workspace-restore="${workspace.id}"]`);
  await restoreButton.click();
  await restoreButton.waitFor({ state: 'detached' });
  const restored = await page.evaluate(async id => (await window.vishnuChatBridge.api('/workspaces?status=all')).workspaces.find(row => row.id === id), workspace.id);
  assert.equal(restored.status, 'active', 'restore should return the same record to active workspaces');
  assert.equal(restored.is_pinned, true, 'restore should preserve the Workspace pin');
  await page.locator(`[data-workspace-card="${workspace.id}"]`).click();
  await page.locator('[data-workspace-knowledge]').click();
  await page.locator(`[data-workspace-open-knowledge-document="${linkedDocument.id}"]`).click();
  const openedDocumentTitle = page.locator('.section-detail h2');
  await openedDocumentTitle.waitFor();
  assert.equal(await openedDocumentTitle.innerText(), `${projectName} source`,
    'Workspace document actions should open the canonical Knowledge detail');
  assert.deepEqual(errors, [], 'the live Workspace lifecycle should not produce browser errors');
  console.log('Direct Home canonical Workspace lifecycle passed: create, template, pin, archive, restore and persisted state.');
} finally {
  await browser.close();
}
