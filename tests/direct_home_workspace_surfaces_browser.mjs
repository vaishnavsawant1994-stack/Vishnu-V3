import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const AxeBuilder = require('@axe-core/playwright').default;
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8775').replace(/\/$/, '');
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}) });

let context;
try {
  context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 20000 });
  await page.locator('[data-p2-mobile="more"]').click();
  const drawer = page.locator('#appDrawer:not(.hidden)');
  await drawer.waitFor();
  await drawer.locator('[data-command-center-entry]').click();
  const command = page.locator('#ccCommandInput');
  await command.waitFor();
  await command.fill('Open Workspaces');
  const osLibraryResponse = page.waitForResponse(response => response.url().includes('/api/os/workspaces') && response.request().method() === 'GET');
  await command.press('Enter');
  const firstResponse = await osLibraryResponse;
  assert.equal(firstResponse.status(), 200, 'the Workspaces command opens the live Vishnu OS Workspace library');
  const osLibrary = page.locator('#vishnuOs1620');
  await osLibrary.getByRole('heading', { name: 'Workspaces', exact: true }).waitFor();

  await osLibrary.getByRole('button', { name: 'Open classic library' }).click();
  await page.locator('#moduleBody .ws-page').waitFor();

  const openOs = page.getByRole('button', { name: 'Open Vishnu OS Workspace library' });
  await openOs.waitFor();
  const workspaceResponse = page.waitForResponse(response => response.url().includes('/api/os/workspaces') && response.request().method() === 'GET');
  await openOs.click();
  const response = await workspaceResponse;
  assert.equal(response.status(), 200, 'the OS Workspace library is backed by the live local API');
  await page.locator('#vishnuOs1620').getByRole('heading', { name: 'Workspaces', exact: true }).waitFor();

  // Exercise the canonical Workspace conversation on the same phone route and
  // verify visible Workspace creation and its AI Settings action reach the
  // real owner API and shared Settings surface.
  await osLibrary.getByRole('button', { name: 'Open classic library' }).click();
  await page.locator('#moduleBody .ws-page').waitFor();
  await page.locator('[data-workspace-new]').first().click();
  const form = page.locator('[data-workspace-form]');
  await form.waitFor();
  const idea = form.locator('[data-workspace-idea]');
  await idea.fill('Organize research papers, sources, and evidence for a study');
  await form.locator('[data-workspace-suggest]').click();
  const researchSuggestion = form.locator('[data-workspace-use-template="research"]');
  await researchSuggestion.waitFor();
  assert.match(await form.locator('[data-workspace-suggestion]').innerText(), /Matched:.*research.*papers.*evidence.*study.*sources/i);
  await researchSuggestion.click();
  assert.equal(await form.locator('[name="workspace_type"]').inputValue(), 'research');
  assert.equal(await idea.inputValue(), 'Organize research papers, sources, and evidence for a study');
  const name = `Phone route verification ${Date.now()}`;
  await form.locator('[name="name"]').fill(name);
  await form.locator('[name="workspace_type"]').selectOption('personal');
  await form.locator('[name="description"]').fill('Created through the visible Workspace form.');
  const createResponse = page.waitForResponse(response => response.url().includes('/api/workspaces') && response.request().method() === 'POST' && !response.url().includes('/open'));
  const openResponse = page.waitForResponse(response => response.url().includes('/api/workspaces/') && response.url().includes('/open') && response.request().method() === 'POST');
  await form.locator('.ws-create-main button[type="submit"]').click();
  const created = await createResponse;
  assert.equal(created.status(), 201, 'visible Workspace creation should persist through the owner API');
  const workspace = (await created.json()).workspace;
  assert.equal(workspace.name, name);
  assert.equal((await openResponse).status(), 200, 'new Workspace should open through its canonical owner API');

  const project = await page.evaluate(async () => {
    const result = await window.vishnuChatBridge.api('/projects', {
      method: 'POST',
      body: JSON.stringify({ name: 'Workspace link verification', goal: 'Verify canonical Workspace Project links.' })
    });
    return result.project;
  });
  assert.ok(project?.id, 'canonical Project creation should return a stable ID');
  await page.locator('[data-workspace-link-project]').click();
  const linkDialog = page.locator('dialog.ws-project-dialog[open]');
  await linkDialog.waitFor();
  await linkDialog.locator('#ws-project-select').selectOption(project.id);
  const linkResponse = page.waitForResponse(response => response.url().includes(`/api/workspaces/${workspace.id}/resources`) && response.request().method() === 'POST');
  await linkDialog.getByRole('button', { name: 'Link Project', exact: true }).click();
  const linked = await linkResponse;
  assert.equal(linked.status(), 201, 'visible Project linking should persist through the canonical Workspace resource API');
  assert.ok((await linked.json()).projects.some(item => item.project.id === project.id));
  const unlink = page.locator(`[data-workspace-unlink-project="${project.id}"]`);
  await unlink.waitFor();
  const unlinkResponse = page.waitForResponse(response => response.url().includes(`/api/workspaces/${workspace.id}/resources/projects/${project.id}`) && response.request().method() === 'DELETE');
  await unlink.click();
  const unlinked = await unlinkResponse;
  assert.equal(unlinked.status(), 200, 'visible Project unlinking should remove only the canonical Workspace reference');
  assert.ok((await unlinked.json()).projects.every(item => item.project.id !== project.id));

  const knowledgeTitle = `Workspace linked Knowledge ${Date.now()}`;
  const knowledge = await page.evaluate(async title => window.vishnuChatBridge.api('/knowledge/notes', {
    method: 'POST', body: JSON.stringify({ title, content: 'Canonical note for Workspace reference verification.' })
  }), knowledgeTitle);
  assert.ok(knowledge?.id, 'canonical Knowledge note creation should return a stable ID');
  await page.locator('[data-workspace-knowledge]').first().click();
  await page.getByRole('heading', { name: 'No Knowledge linked to this Workspace yet' }).waitFor();
  await page.locator('[data-workspace-link-knowledge]').first().click();
  const knowledgeDialog = page.locator('dialog.ws-project-dialog[open]');
  await knowledgeDialog.waitFor();
  await knowledgeDialog.locator('#ws-knowledge-select').selectOption(knowledge.id);
  const knowledgeLinkResponse = page.waitForResponse(response => response.url().includes(`/api/workspaces/${workspace.id}/resources`) && response.request().method() === 'POST');
  await knowledgeDialog.getByRole('button', { name: 'Link Knowledge', exact: true }).click();
  const knowledgeLinked = await knowledgeLinkResponse;
  assert.equal(knowledgeLinked.status(), 201, 'visible Knowledge linking should persist through the canonical Workspace API');
  await page.getByText(knowledgeTitle, { exact: true }).waitFor();
  assert.match(await page.locator('#moduleBody').innerText(), /Linked directly/);
  await page.locator(`[data-workspace-open-knowledge-document="${knowledge.id}"]`).click();
  const documentDetail = page.locator('#moduleBody .section-detail');
  await documentDetail.waitFor();
  assert.equal(await documentDetail.locator('h2').innerText(), knowledgeTitle, 'Open document should reach the canonical Knowledge detail view');
  const excerpt = documentDetail.locator('details.section-chunk').first();
  await excerpt.locator('summary').click();
  assert.match(await excerpt.innerText(), /Canonical note for Workspace reference verification\./, 'expanded source excerpt should display the saved canonical note content');
  const detailAxe = await new AxeBuilder({ page }).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
  assert.deepEqual(detailAxe.violations.map(item => ({ id: item.id, targets: item.nodes.map(node => node.target) })), [], 'canonical Knowledge details should remain accessible when opened from a Workspace');
  await page.locator('#knowledgeBack').click();
  await page.locator('#moduleBody .section-page').waitFor();
  await page.evaluate(() => window.vishnuOpenClassicWorkspaces());
  await page.locator(`[data-workspace-open="${workspace.id}"]`).click();
  await page.locator('[data-workspace-knowledge]').first().click();
  await page.getByText(knowledgeTitle, { exact: true }).waitFor();
  const knowledgeUnlinkResponse = page.waitForResponse(response => response.url().includes(`/api/workspaces/${workspace.id}/resources/knowledge/${knowledge.id}`) && response.request().method() === 'DELETE');
  await page.locator(`[data-workspace-unlink-knowledge="${knowledge.id}"]`).click();
  const knowledgeUnlinked = await knowledgeUnlinkResponse;
  assert.equal(knowledgeUnlinked.status(), 200, 'visible Knowledge unlink should remove only the Workspace reference');
  await page.getByRole('heading', { name: 'No Knowledge linked to this Workspace yet' }).waitFor();
  const retainedKnowledge = await page.evaluate(async id => {
    const response = await fetch(`/iphone/api/knowledge/${encodeURIComponent(id)}`, { credentials: 'same-origin' });
    return { status: response.status, body: await response.json() };
  }, knowledge.id);
  assert.equal(retainedKnowledge.status, 200, 'removing a Workspace reference must preserve its canonical Knowledge note');
  assert.equal(retainedKnowledge.body.id, knowledge.id);
  assert.equal(retainedKnowledge.body.title, knowledgeTitle);

  const agentName = `Workspace reference agent ${Date.now()}`;
  const createdAgent = await page.evaluate(async name => {
    const response = await fetch('/iphone/api/agents', {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, role: 'workspace_reference', description: 'Reference-only Workspace test agent.', instructions: 'Do not execute during this test.', capabilities: [], tools: [], model_policy: { routing: 'auto', authority: false } })
    });
    return { status: response.status, body: await response.json() };
  }, agentName);
  assert.equal(createdAgent.status, 201, `canonical Agent setup should succeed: ${JSON.stringify(createdAgent.body)}`);
  const agentId = createdAgent.body.template?.id;
  assert.ok(agentId, 'Agent creation should return its canonical definition ID');
  await page.getByRole('button', { name: 'Agents', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('[data-workspace-link-agent]') || document.querySelector('#moduleBody .ws-error'));
  assert.ok(await page.locator('[data-workspace-link-agent]').count(), `Workspace Agent page should load: ${await page.locator('#moduleBody .ws-page').innerText()}`);
  await page.locator('[data-workspace-link-agent]').click();
  const agentDialog = page.locator('dialog.ws-project-dialog[open]');
  await agentDialog.waitFor();
  await agentDialog.locator('#ws-agent-select').selectOption(agentId);
  const agentLinkResponse = page.waitForResponse(response => response.url().includes(`/api/workspaces/${workspace.id}/resources`) && response.request().method() === 'POST');
  await agentDialog.getByRole('button', { name: 'Link Agent', exact: true }).click();
  const agentLinked = await agentLinkResponse;
  assert.equal(agentLinked.status(), 201, 'visible Agent reference linking should use the canonical Workspace API');
  const linkedAgentList = await page.evaluate(async id => {
    const response = await fetch(`/iphone/api/workspaces/${encodeURIComponent(id)}/resources/agents`, { credentials: 'same-origin' });
    return { status: response.status, body: await response.json() };
  }, workspace.id);
  assert.equal(linkedAgentList.status, 200);
  assert.ok(linkedAgentList.body.agents.some(agent => agent.id === agentId));

  // Import this classic Workspace through the visible OS library and verify its
  // Agent reference is carried over without moving or exposing Agent internals.
  await page.evaluate(async ({ id, projectId }) => window.vishnuChatBridge.api(`/workspaces/${encodeURIComponent(id)}/resources`, {
    method: 'POST', body: JSON.stringify({ resource_type: 'project', resource_id: projectId })
  }), { id: workspace.id, projectId: project.id });
  const sourceView = await page.evaluate(async ({ id, projectId }) => window.vishnuChatBridge.api(`/workspaces/${encodeURIComponent(id)}/studio/views`, {
    method: 'PUT', body: JSON.stringify({ name: 'Live refresh view', layout: { mode: 'split', split_ratio: 50, panels: [{ type: 'project', resource_type: 'project', resource_id: projectId }] } })
  }), { id: workspace.id, projectId: project.id });
  assert.equal(sourceView.view.name, 'Live refresh view', 'classic Studio should save a source view before import');
  await page.evaluate(() => window.vishnuOpenClassicWorkspaces());
  await page.locator('#moduleBody .ws-page').waitFor();
  await page.getByRole('button', { name: 'Open Vishnu OS Workspace library' }).click();
  const workspaceImportLibrary = page.locator('#vishnuOs1620');
  await workspaceImportLibrary.getByRole('heading', { name: 'Workspaces', exact: true }).waitFor();
  await workspaceImportLibrary.getByRole('button', { name: 'Bring in existing Workspaces' }).click();
  await workspaceImportLibrary.getByText(name, { exact: true }).waitFor();
  const importResponse = page.waitForResponse(response => response.url().includes(`/api/os/workspaces/imports/legacy/${workspace.id}`) && response.request().method() === 'POST');
  await workspaceImportLibrary.locator(`[data-vos="import-legacy:${workspace.id}"]`).click();
  const importedResponse = await importResponse;
  assert.equal(importedResponse.status(), 200, 'the visible Workspace import action should succeed');
  const importedDocument = (await importedResponse.json()).workspace;
  assert.equal((await importedResponse.json()).studio_views_added, 1, 'initial import should include the saved Studio view');
  assert.ok(importedDocument.links.some(link => link.kind === 'agent' && link.resource_id === agentId), 'a valid Agent reference should be imported');
  assert.deepEqual(await page.evaluate(async id => (await window.vishnuChatBridge.api(`/os/workspaces/${encodeURIComponent(id)}/agents`)).agents, importedDocument.id), [
    { id: agentId, name: agentName, role: 'workspace_reference', description: 'Reference-only Workspace test agent.', system_owned: 0, link_id: agentId },
  ], 'the imported Workspace should expose only safe Agent metadata');
  assert.equal(await page.evaluate(async ({ id, expectedAgentId }) =>
    (await window.vishnuChatBridge.api(`/workspaces/${encodeURIComponent(id)}/resources/agents`)).agents.some(agent => agent.id === expectedAgentId),
  { id: workspace.id, expectedAgentId: agentId }), true, 'the source Workspace keeps its Agent reference');

  const refreshedSourceName=name+' source refresh';
  await page.evaluate(async ({id,nextName}) => window.vishnuChatBridge.api(`/workspaces/${encodeURIComponent(id)}`,{
    method:'PATCH',body:JSON.stringify({name:nextName})
  }),{id:workspace.id,nextName:refreshedSourceName});
  const firstRefresh=page.waitForResponse(response=>response.url().includes(`/api/os/workspaces/imports/legacy/${workspace.id}`)&&response.request().method()==='POST');
  await workspaceImportLibrary.locator(`[data-vos="import-legacy:${workspace.id}"]`).click();
  const firstRefreshResponse=await firstRefresh;
  assert.equal(firstRefreshResponse.status(),200,'the visible refresh should accept a source-only profile edit');
  const firstRefreshBody=await firstRefreshResponse.json();
  assert.ok(firstRefreshBody.profile_updated_fields.includes('name'));
  assert.equal(firstRefreshBody.workspace.name,refreshedSourceName,'the OS profile should follow an unchanged target field');
  await page.evaluate(async ({ id, projectId }) => window.vishnuChatBridge.api(`/workspaces/${encodeURIComponent(id)}/studio/views`, {
    method: 'PUT', body: JSON.stringify({ name: 'Live refresh view', layout: { mode: 'split', split_ratio: 55, panels: [{ type: 'project', resource_type: 'project', resource_id: projectId }] } })
  }), { id: workspace.id, projectId: project.id });
  const viewRefresh = page.waitForResponse(response => response.url().includes(`/api/os/workspaces/imports/legacy/${workspace.id}`) && response.request().method() === 'POST');
  await workspaceImportLibrary.locator(`[data-vos="import-legacy:${workspace.id}"]`).click();
  const viewRefreshResponse = await viewRefresh;
  assert.equal(viewRefreshResponse.status(), 200, 'the visible refresh should accept a source-only Studio view edit');
  const viewRefreshBody = await viewRefreshResponse.json();
  assert.equal(viewRefreshBody.studio_views_updated, 1, 'source-only Studio edits should update their tracked imported view');
  const refreshedViews = await page.evaluate(async id => (await window.vishnuChatBridge.api(`/os/workspaces/${encodeURIComponent(id)}/studio/views`)).views, importedDocument.id);
  assert.equal(refreshedViews.find(view => view.name === 'Live refresh view')?.layout.split_ratio, 55, 'the OS library should show the refreshed source layout');

  const targetLocalName=name+' OS edit';
  await page.evaluate(async ({id,nextName}) => window.vishnuChatBridge.api(`/os/workspaces/${encodeURIComponent(id)}`,{
    method:'PATCH',body:JSON.stringify({name:nextName})
  }),{id:importedDocument.id,nextName:targetLocalName});
  const conflictingSourceName=name+' competing source edit';
  await page.evaluate(async ({id,nextName}) => window.vishnuChatBridge.api(`/workspaces/${encodeURIComponent(id)}`,{
    method:'PATCH',body:JSON.stringify({name:nextName})
  }),{id:workspace.id,nextName:conflictingSourceName});
  const conflictRefresh=page.waitForResponse(response=>response.url().includes(`/api/os/workspaces/imports/legacy/${workspace.id}`)&&response.request().method()==='POST');
  await workspaceImportLibrary.locator(`[data-vos="import-legacy:${workspace.id}"]`).click();
  const conflictRefreshResponse=await conflictRefresh;
  assert.equal(conflictRefreshResponse.status(),200,'the visible refresh should report a two-sided edit conflict');
  const conflictRefreshBody=await conflictRefreshResponse.json();
  assert.deepEqual(conflictRefreshBody.profile_conflicts,['name']);
  assert.equal(conflictRefreshBody.workspace.name,targetLocalName,'a conflicting source refresh must preserve the OS-side edit');
  await workspaceImportLibrary.getByText(/Conflicting edits in name were preserved/).waitFor();

  await workspaceImportLibrary.getByRole('button', { name: 'Open classic library' }).click();
  await page.locator('#moduleBody .ws-page').waitFor();
  await page.locator(`[data-workspace-open="${workspace.id}"]`).click();
  await page.getByRole('button', { name: 'Agents', exact: true }).click();

  const linkedAgentCard = page.locator(`[data-workspace-unlink-agent="${agentId}"]`).locator('xpath=..');
  await linkedAgentCard.waitFor();
  await linkedAgentCard.getByText(agentName, { exact: true }).waitFor();
  const agentUnlinkResponse = page.waitForResponse(response => response.url().includes(`/api/workspaces/${workspace.id}/resources/agents/${agentId}`) && response.request().method() === 'DELETE');
  await page.locator(`[data-workspace-unlink-agent="${agentId}"]`).click();
  const agentUnlinked = await agentUnlinkResponse;
  assert.equal(agentUnlinked.status(), 200, 'visible Agent reference removal should use the canonical Workspace API');
  const unlinkedAgentList = await page.evaluate(async id => {
    const response = await fetch(`/iphone/api/workspaces/${encodeURIComponent(id)}/resources/agents`, { credentials: 'same-origin' });
    return { status: response.status, body: await response.json() };
  }, workspace.id);
  assert.equal(unlinkedAgentList.status, 200);
  assert.ok(unlinkedAgentList.body.agents.every(agent => agent.id !== agentId));
  const retainedAgent = await page.evaluate(async id => {
    const response = await fetch(`/iphone/api/agents/${encodeURIComponent(id)}`, { credentials: 'same-origin' });
    return { status: response.status, body: await response.json() };
  }, agentId);
  assert.equal(retainedAgent.status, 200, 'removing a Workspace reference must preserve its canonical Agent definition');
  assert.equal(retainedAgent.body.id, agentId);

  // Verify Workspace profile updates, archive, and restore through their visible controls.
  await page.locator('[data-workspace-settings]').click();
  const settingsForm = page.locator('[data-workspace-settings-form]');
  await settingsForm.waitFor();
  const editedName = `${name} edited`;
  await settingsForm.locator('[name="name"]').fill(editedName);
  await settingsForm.locator('[name="description"]').fill('Updated through Workspace Settings.');
  await settingsForm.locator('[name="is_pinned"]').check();
  const updateResponse = page.waitForResponse(response => response.url().includes(`/api/workspaces/${workspace.id}`) && response.request().method() === 'PATCH');
  await settingsForm.getByRole('button', { name: 'Save Changes' }).click();
  const updated = await updateResponse;
  assert.equal(updated.status(), 200, 'Workspace Settings should persist through the owner API');
  const updatedWorkspace = (await updated.json()).workspace;
  assert.equal(updatedWorkspace.name, editedName);
  assert.equal(updatedWorkspace.is_pinned, true);

  const archiveResponse = page.waitForResponse(response => response.url().includes(`/api/workspaces/${workspace.id}`) && response.request().method() === 'PATCH');
  page.once('dialog', dialog => dialog.accept());
  await page.locator(`[data-workspace-archive="${workspace.id}"]`).click();
  const archived = await archiveResponse;
  assert.equal(archived.status(), 200, 'Workspace archive should persist through the owner API');
  assert.equal((await archived.json()).workspace.status, 'archived');
  await page.locator('[data-workspace-filter="archived"]').click();
  const archivedCard = page.locator(`.ws-card:has([data-workspace-open="${workspace.id}"])`);
  await archivedCard.waitFor();
  const restoreResponse = page.waitForResponse(response => response.url().includes(`/api/workspaces/${workspace.id}`) && response.request().method() === 'PATCH');
  await archivedCard.locator('[data-workspace-restore]').click();
  const restored = await restoreResponse;
  assert.equal(restored.status(), 200, 'Workspace restore should persist through the owner API');
  assert.equal((await restored.json()).workspace.status, 'active');
  await page.locator(`[data-workspace-open="${workspace.id}"]`).click();
  await page.getByRole('button', { name: 'Chat', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await page.getByRole('button', { name: 'Vishnu AI', exact: true }).click();
  const configuredAI = page.locator('dialog[open]');
  await configuredAI.getByRole('button', { name: 'AI Settings', exact: true }).click();
  const settings = page.locator('#modulePanel[data-surface="settings"]');
  await settings.waitFor();
  await settings.getByText('Models & Intelligence', { exact: true }).waitFor();

  assert.deepEqual(errors, [], 'opening both Workspace surfaces should not produce browser errors');
  console.log('Direct Home Workspace checks passed: create/edit/pin/archive/restore; Project, Knowledge and Agent reference link/unlink with canonical record preservation; Workspace Open document → Knowledge details/excerpt → return (axe WCAG 2.1 A/AA passed); and phone Chat → AI Settings.');
} finally {
  await context?.close();
  await browser.close();
}
