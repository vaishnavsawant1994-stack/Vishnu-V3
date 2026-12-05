import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || '').replace(/\/$/, '');
const model = process.env.LOCAL_AI_MODEL || 'llama3.2';
assert.ok(base, 'Set PWA_PREVIEW_URL to a fresh isolated Direct Home runtime.');

const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
    : {}),
});

try {
  const page = await browser.newPage({ viewport: { width: 1365, height: 900 }, serviceWorkers: 'block' });
  const errors = [];
  const externalRequests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    const url = new URL(request.url());
    const isLoopback = url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    const isGoogleScript = url.protocol === 'https:' && url.hostname === 'accounts.google.com' && url.pathname === '/gsi/client';
    if (url.protocol !== 'data:' && !isLoopback && !isGoogleScript) externalRequests.push(url.origin + url.pathname);
  });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
      await route.continue();
      return;
    }
    if (url.protocol === 'https:' && url.hostname === 'accounts.google.com' && url.pathname === '/gsi/client') {
      await route.fulfill({ status: 200, contentType: 'application/javascript', body: '' });
      return;
    }
    await route.abort();
  });

  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device');

  const status = await page.evaluate(async () => {
    const response = await fetch('/iphone/api/status', { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`Runtime status failed (${response.status})`);
    return response.json();
  });
  assert.equal(status.direct_home_dev, true, 'the Agent must run in local Direct Home mode');
  assert.equal(status.model?.primary_provider, 'self_hosted', 'the runtime must use its local model provider');
  assert.equal(status.model?.provider?.private, true, 'the selected provider must be classified private/local');
  assert.equal(status.model?.provider?.model, model, 'the expected local model must be selected');

  const stamp = Date.now();
  const setup = await page.evaluate(async ({ name, model }) => {
    const request = async (path, body) => {
      const response = await fetch(path, {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail?.message || data.detail || `Setup failed (${response.status})`);
      return data;
    };
    const projectResult = await request('/iphone/api/projects', { name, goal: 'Qualify a private local Agent chat.' });
    const catalogResponse = await fetch('/iphone/api/agents', { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!catalogResponse.ok) throw new Error(`Agent catalog failed (${catalogResponse.status})`);
    const catalog = await catalogResponse.json();
    const agent = (catalog.agents || []).find(item => item.role === 'coding') || catalog.agents?.[0];
    if (!agent?.id) throw new Error('No canonical Agent is available in the Direct Home catalog.');
    const instance = await request(`/iphone/api/agents/${encodeURIComponent(agent.id)}/instances`, {
      project_id: projectResult.project.id, model_provider: 'self_hosted', model_id: model,
    });
    return { project: projectResult.project, agent, instance };
  }, { name: `Local Agent chat ${stamp}`, model });
  assert.equal(setup.instance.project_id, setup.project.id, 'the idle Agent must be bound to the fixture Project');
  assert.equal(setup.instance.model_provider, 'self_hosted', 'the instance must pin the approved local provider');
  assert.equal(setup.instance.model_id, model, 'the instance must pin the expected local model');

  await page.goto(`${base}/web/agents.html?agent=${encodeURIComponent(setup.agent.id)}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: 'Agents' }).waitFor();
  await page.locator('[data-detail-tab="chat"]').click();
  await page.locator('#chatProjectSelect').waitFor();
  await page.locator('#chatProjectSelect').selectOption(setup.project.id);

  const createdResponsePromise = page.waitForResponse(response =>
    response.request().method() === 'POST'
      && new URL(response.url()).pathname.endsWith(`/api/agents/${setup.agent.id}/conversations`),
  { timeout: 30000 });
  await page.getByRole('button', { name: '＋ New Chat' }).click();
  const createdResponse = await createdResponsePromise;
  assert.equal(createdResponse.status(), 201, 'New Chat should create a canonical Agent conversation');
  const created = await createdResponse.json();
  const conversationId = created.conversation?.id;
  assert.ok(conversationId, 'the new conversation must have a canonical ID');

  const prompt = 'Reply with one short sentence confirming you can help with this Project. Do not use tools or claim to change anything.';
  await page.locator('#agentChatSensitivity').selectOption('private_local');
  await page.locator('#agentChatInput').fill(prompt);
  const messageResponsePromise = page.waitForResponse(response =>
    response.request().method() === 'POST'
      && new URL(response.url()).pathname.endsWith(`/api/agents/conversations/${conversationId}/messages`),
  { timeout: 180000 });
  await page.locator('#agentChatForm button[type="submit"]').click();
  const messageResponse = await messageResponsePromise;
  assert.equal(messageResponse.status(), 200, 'the local Agent chat turn should complete successfully');
  const result = await messageResponse.json();
  assert.equal(result.provider, 'self_hosted', 'the actual response must come from the local provider');
  assert.equal(result.model, model, 'the actual response must use the expected local model');
  assert.ok(result.assistant_message?.content?.trim(), 'the local model must produce a visible Agent response');
  assert.equal(result.model_output_authority, false, 'model output must not grant authority');
  assert.equal(result.tool_execution_authority, false, 'Agent chat must not execute tools');
  assert.equal(result.completion_authority, false, 'Agent chat must not claim canonical completion authority');
  await page.locator('#chatMessages .aw-message.assistant').getByText(result.assistant_message.content, { exact: true }).waitFor();

  const savedConversation = await page.evaluate(async ({ conversationId, projectId }) => {
    const response = await fetch(`/iphone/api/agents/conversations/${encodeURIComponent(conversationId)}?project_id=${encodeURIComponent(projectId)}`, {
      credentials: 'same-origin', headers: { Accept: 'application/json' },
    });
    if (!response.ok) throw new Error(`Saved conversation read failed (${response.status})`);
    return response.json();
  }, { conversationId, projectId: setup.project.id });
  assert.equal(savedConversation.messages.at(-1)?.content, result.assistant_message.content, 'the canonical conversation must persist the local reply');

  const workPrompt = 'Create a bounded read-only plan to review the Project settings and report any missing documentation. Do not execute tasks or make changes.';
  await page.locator('#agentChatInput').fill(workPrompt);
  const workResponsePromise = page.waitForResponse(response =>
    response.request().method() === 'POST'
      && new URL(response.url()).pathname.endsWith(`/api/agents/${setup.agent.id}/work-requests`),
  { timeout: 180000 });
  await page.locator('[data-create-work]').click();
  const workResponse = await workResponsePromise;
  assert.equal(workResponse.status(), 201, 'Create Work should hand the request to canonical Project planning');
  const handoff = await workResponse.json();
  assert.equal(handoff.project_id, setup.project.id, 'the work request must stay within the selected Project');
  const planCreated = handoff.work?.created === true;
  assert.equal(handoff.execution_authority, false, 'Agent handoff must not execute work');
  assert.equal(handoff.tool_authority, false, 'Agent handoff must not invoke tools');
  assert.equal(handoff.completion_authority, false, 'Agent handoff must not claim completion');
  const workSnapshot = await page.evaluate(async projectId => {
    const response = await fetch(`/iphone/api/projects/${encodeURIComponent(projectId)}/work`, {
      credentials: 'same-origin', headers: { Accept: 'application/json' },
    });
    if (!response.ok) throw new Error(`Canonical Work read failed (${response.status})`);
    return response.json();
  }, setup.project.id);
  assert.deepEqual(workSnapshot.live_work?.active_task_ids, [], 'plan creation must leave every task undispatched');
  if (planCreated) {
    assert.ok(handoff.work?.work_plan?.id, 'the response must identify the canonical WorkPlan');
    assert.equal(workSnapshot.state, 'planned', 'the Project must expose the saved plan');
    await page.getByText('Canonical Project Work created for this request.', { exact: false }).waitFor();
    assert.equal(await page.locator('#agentChatInput').inputValue(), '', 'successful planning should clear the composer');
  } else {
    assert.match(handoff.message, /planning is on hold/i, 'a planner hold must be reported clearly');
    assert.match(handoff.message, /no work was dispatched/i, 'a planner hold must confirm nothing was dispatched');
    assert.doesNotMatch(handoff.message, /Canonical Project Work created/i, 'a planner hold must not claim success');
    assert.notEqual(workSnapshot.state, 'planned', 'a held candidate must not appear as a saved WorkPlan');
    assert.equal(await page.locator('#agentChatInput').inputValue(), workPrompt, 'a held request should remain available for retry');
  }
  assert.deepEqual(externalRequests, [], 'the browser journey must not call public services');
  assert.deepEqual(errors, [], 'the local Agent journey must not raise browser errors');
  console.log(`Direct Home local Agent flow passed: ${setup.agent.name} replied through ${result.provider}/${result.model}; Work planning ${planCreated ? 'created a canonical plan' : 'reported a safe hold'} with no dispatch or Agent authority.`);
} finally {
  await browser.close();
}
