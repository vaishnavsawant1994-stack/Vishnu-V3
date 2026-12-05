import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8796').replace(/\/$/, '');
const model = process.env.LOCAL_AI_MODEL || 'llama3.2';
const workspaceName = `Local model Workspace ${Date.now()}`;
const prompt = 'Reply with one short sentence confirming this Workspace chat works. Do not use tools.';
const knowledgeMarker = `WORKSPACE-COBALT-${Date.now().toString().slice(-4)}`;
const knowledgePrompt = 'Read the Knowledge source linked to this Workspace. Reply with its exact verification code and nothing else.';
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
});

try {
  const page = await browser.newPage({ viewport: { width: 1365, height: 900 }, serviceWorkers: 'block' });
  const errors = [];
  const externalRequests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    const url = new URL(request.url());
    const isLocal = url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    const isStubbedGoogleScript = url.protocol === 'https:' && url.hostname === 'accounts.google.com' && url.pathname === '/gsi/client';
    if (url.protocol !== 'data:' && !isLocal && !isStubbedGoogleScript) externalRequests.push(url.origin + url.pathname);
  });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return route.continue();
    if (url.protocol === 'https:' && url.hostname === 'accounts.google.com' && url.pathname === '/gsi/client') {
      return route.fulfill({ status: 200, contentType: 'application/javascript', body: '' });
    }
    return route.abort();
  });

  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device');
  const status = await page.evaluate(async () => {
    const response = await fetch('/iphone/api/status', { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`Runtime status failed (${response.status})`);
    return response.json();
  });
  assert.equal(status.model?.primary_provider, 'self_hosted');
  assert.equal(status.model?.provider?.private, true);
  assert.equal(status.model?.provider?.model, model);

  await page.locator('.p2-tile-spaces').click();
  const osLibrary = page.locator('#vishnuOs1620');
  await osLibrary.getByRole('heading', { name: 'Workspaces', exact: true }).waitFor();
  await osLibrary.getByRole('button', { name: 'Open classic library' }).click();
  await page.locator('#moduleBody .ws-page').waitFor();
  await page.locator('[data-workspace-new]').first().click();
  await page.locator('[data-workspace-template="blank"]').click();
  const form = page.locator('[data-workspace-form]');
  await form.locator('[name="name"]').fill(workspaceName);
  await form.locator('[name="description"]').fill('Workspace chat local-model verification.');
  const workspaceCreate = page.waitForResponse(response =>
    response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/api/workspaces'));
  await form.locator('button[type="submit"]').first().click();
  const createdWorkspaceResponse = await workspaceCreate;
  assert.equal(createdWorkspaceResponse.status(), 201);
  const workspace = (await createdWorkspaceResponse.json()).workspace;
  assert.ok(workspace?.id);
  await page.getByRole('heading', { name: workspaceName, exact: true }).waitFor();

  const linkedKnowledge = await page.evaluate(async ({ workspaceId, workspaceName, marker }) => {
    const document = await window.vishnuChatBridge.api('/knowledge', {
      method: 'POST',
      body: JSON.stringify({
        filename: `${workspaceName}.md`, title: `${workspaceName} reference`,
        text: `The exact verification code for this Workspace knowledge check is ${marker}.`,
      }),
    });
    await window.vishnuChatBridge.api(`/workspaces/${encodeURIComponent(workspaceId)}/resources`, {
      method: 'POST', body: JSON.stringify({ resource_type: 'knowledge', resource_id: document.id }),
    });
    return document;
  }, { workspaceId: workspace.id, workspaceName, marker: knowledgeMarker });
  const visibleKnowledge = await page.evaluate(async workspaceId =>
    window.vishnuChatBridge.api(`/workspaces/${encodeURIComponent(workspaceId)}/knowledge?q=verification`),
  workspace.id);
  assert.ok(visibleKnowledge.documents.some(document => document.id === linkedKnowledge.id),
    'the canonical Workspace Knowledge view should contain the linked source');

  await page.locator('[data-workspace-conversation]').click();
  const workspaceChat = page.locator('.p202d-root');
  await workspaceChat.waitFor();
  const conversationCreate = page.waitForResponse(response =>
    response.request().method() === 'POST' &&
    new URL(response.url()).pathname.endsWith(`/api/workspaces/${workspace.id}/conversations`));
  await workspaceChat.getByRole('button', { name: '＋ New Chat', exact: true }).click();
  const createdConversationResponse = await conversationCreate;
  assert.equal(createdConversationResponse.status(), 201);
  const createdConversation = (await createdConversationResponse.json()).conversation;
  const conversationId = createdConversation?.id;
  assert.ok(conversationId);
  assert.equal(createdConversation.context.workspace_id, workspace.id);

  await page.locator('[data-p202d-input]').fill(prompt);
  const turnResponsePromise = page.waitForResponse(response =>
    response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/api/voice/turn'),
  { timeout: 180000 });
  await page.locator('[data-p202d-send]').click();
  const turnResponse = await turnResponsePromise;
  assert.equal(turnResponse.status(), 200);
  const turnRequest = turnResponse.request().postDataJSON();
  assert.equal(turnRequest.conversation_id, conversationId);
  assert.equal(turnRequest.workspace_id, workspace.id);
  assert.equal(turnRequest.transcript, prompt);
  const turn = await turnResponse.json();
  assert.equal(turn.status, 'completed');
  assert.equal(turn.conversation_id, conversationId);
  const reply = String(turn.reply || '').trim();
  assert.ok(reply.length > 12, 'the local model should return a real Workspace answer');
  await workspaceChat.locator('[data-p202d-messages] article.p202d-message.assistant p').filter({ hasText: reply }).first().waitFor({ timeout: 30000 });

  const saved = await page.evaluate(async ({ workspaceId, conversationId }) =>
    window.vishnuChatBridge.api(`/workspaces/${encodeURIComponent(workspaceId)}/conversations/${encodeURIComponent(conversationId)}`),
  { workspaceId: workspace.id, conversationId });
  assert.equal(saved.conversation.context.workspace_id, workspace.id);
  assert.ok(saved.events.some(event => event.kind === 'user_message' && String(event.payload?.text || '').includes(prompt)));
  assert.ok(saved.events.some(event => event.kind === 'assistant_message' && String(event.payload?.text || '').includes(reply)));

  await page.locator('[data-p202d-input]').fill(knowledgePrompt);
  const knowledgeTurnPromise = page.waitForResponse(response =>
    response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/api/voice/turn'),
  { timeout: 180000 });
  await page.locator('[data-p202d-send]').click();
  const knowledgeTurnResponse = await knowledgeTurnPromise;
  assert.equal(knowledgeTurnResponse.status(), 200);
  const knowledgeTurnRequest = knowledgeTurnResponse.request().postDataJSON();
  assert.equal(knowledgeTurnRequest.conversation_id, conversationId);
  assert.equal(knowledgeTurnRequest.workspace_id, workspace.id);
  assert.equal(knowledgeTurnRequest.transcript, knowledgePrompt);
  const knowledgeTurn = await knowledgeTurnResponse.json();
  assert.equal(knowledgeTurn.status, 'completed');
  assert.ok(String(knowledgeTurn.reply || '').includes(knowledgeMarker),
    `the real local model should answer from linked Knowledge (${knowledgeMarker}); reply was ${knowledgeTurn.reply}`);
  const savedWithKnowledge = await page.evaluate(async ({ workspaceId, conversationId }) =>
    window.vishnuChatBridge.api(`/workspaces/${encodeURIComponent(workspaceId)}/conversations/${encodeURIComponent(conversationId)}`),
  { workspaceId: workspace.id, conversationId });
  assert.ok(savedWithKnowledge.events.some(event => event.kind === 'user_message' && String(event.payload?.text || '').includes(knowledgePrompt)));
  assert.ok(savedWithKnowledge.events.some(event => event.kind === 'assistant_message' && String(event.payload?.text || '').includes(knowledgeMarker)));

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device');
  await page.locator('.p2-tile-spaces').click();
  const reloadedOsLibrary = page.locator('#vishnuOs1620');
  await reloadedOsLibrary.getByRole('heading', { name: 'Workspaces', exact: true }).waitFor();
  await reloadedOsLibrary.getByRole('button', { name: 'Open classic library' }).click();
  await page.locator(`[data-workspace-card="${workspace.id}"]`).click();
  await page.locator('[data-workspace-conversation]').click();
  await page.locator('.p202d-root').waitFor();
  const reloadedWorkspaceChat = page.locator('.p202d-root');
  await reloadedWorkspaceChat.locator('[data-p202d-messages] article.p202d-message.assistant p').filter({ hasText: knowledgeMarker }).first().waitFor({ timeout: 30000 });
  assert.ok((await reloadedWorkspaceChat.innerText()).includes(prompt));
  assert.ok((await reloadedWorkspaceChat.innerText()).includes(knowledgePrompt));
  assert.deepEqual(errors, [], 'Workspace Chat should not raise browser errors');
  assert.deepEqual(externalRequests, [], 'the browser must not contact hosted providers or other public services');
  console.log(`Direct Home Workspace local-model chat passed: ${model} answered from linked canonical Knowledge (${knowledgeMarker}), persisted both turns across reload, and made no public browser requests.`);
} finally {
  await browser.close();
}
