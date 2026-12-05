import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8772').replace(/\/$/, '');
assert.match(base, /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/, 'Visualize source qualification must use loopback only');
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}) });

try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  const page = await context.newPage();
  const errors = [], external = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('request', request => { if (!new URL(request.url()).hostname.match(/^(127\.0\.0\.1|localhost|\[::1\])$/)) external.push(request.url()); });
  await page.route('**/*', route => ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 30000 });

  const stamp = `visual-source-${Date.now()}`;
  const records = await page.evaluate(async stamp => {
    const api = window.vishnuChatBridge.api;
    const send = async (path, body) => api(path, { method: 'POST', body: JSON.stringify(body) });
    const projectResult = await send('/projects', {
      name: `Map project ${stamp}`, goal: `Project source goal ${stamp}`,
      description: 'Canonical Project source for Visualize.', project_type: 'research',
    });
    const conversationResult = await send('/conversations', { title: `Map conversation ${stamp}` });
    const knowledge = await send('/knowledge', {
      filename: `${stamp}.txt`, title: `Knowledge source ${stamp}`, media_type: 'text/plain',
      source: 'owner:visualize-browser', access_class: 'owner', item_kind: 'document',
      text: `Knowledge source content with unique marker ${stamp}.`, metadata: { available_to_vishnu: true },
    });
    const privateKnowledge = await send('/knowledge', {
      filename: `${stamp}-private.txt`, title: `Private source ${stamp}`, media_type: 'text/plain',
      source: 'owner:visualize-browser', access_class: 'private', item_kind: 'document',
      text: `Private Knowledge marker ${stamp}.`, metadata: { available_to_vishnu: true },
    });
    const memory = await send('/memory', {
      type: 'decision', subject: `Normal memory ${stamp}`, content: `Normal memory source marker ${stamp}.`,
      source: 'explicit-owner', sensitivity: 'normal', verified: true,
    });
    const sensitiveMemory = await send('/memory', {
      type: 'decision', subject: `Sensitive memory ${stamp}`, content: `Sensitive memory source marker ${stamp}.`,
      source: 'explicit-owner', sensitivity: 'sensitive', verified: true,
    });
    return {
      projectId: projectResult.project.id,
      conversationId: conversationResult.conversation.id,
      knowledgeId: knowledge.id,
      privateKnowledgeId: privateKnowledge.id,
      memoryId: memory.id || memory.memory_id,
      sensitiveMemoryId: sensitiveMemory.id || sensitiveMemory.memory_id,
      stamp,
    };
  }, stamp);

  await page.evaluate(() => window.openModule('labs-directory'));
  await page.locator('[data-lab-module="visualize"]').click();
  await page.locator('#visualizeWorkspace:not(.vz-hidden)').waitFor();

  await page.locator('[data-vz-source="project"]').click();
  await page.locator(`[data-vz-project="${records.projectId}"]`).waitFor();
  await page.locator(`[data-vz-project="${records.projectId}"]`).click();
  await page.locator('#vzViewer').waitFor();
  let visual = await page.evaluate(async projectId => {
    const rows = (await (await fetch('/iphone/api/visualizations')).json()).visualizations;
    return rows.find(item => item.source_kind === 'project' && item.project_id === projectId) || null;
  }, records.projectId);
  assert.ok(visual, 'Project source selection must persist a canonical Project Map');
  assert.equal(visual.source_ref, records.projectId);
  assert.ok(visual.graph.nodes.length >= 2, 'Project Map should contain the source goal and the map root');
  await page.locator('#vzViewerBack').click();
  await page.locator('#visualizeWorkspace:not(.vz-hidden)').waitFor();

  await page.locator('[data-vz-source="conversation"]').click();
  await page.locator(`[data-vz-conversation="${records.conversationId}"]`).waitFor();
  await page.locator(`[data-vz-conversation="${records.conversationId}"]`).click();
  await page.locator('#vzViewer').waitFor();
  visual = await page.evaluate(async conversationId => {
    const rows = (await (await fetch('/iphone/api/visualizations')).json()).visualizations;
    return rows.find(item => item.source_kind === 'conversation' && item.conversation_id === conversationId) || null;
  }, records.conversationId);
  assert.ok(visual, 'Conversation selection must persist a canonical conversation-backed visual');
  assert.equal(visual.source_ref, records.conversationId);
  await page.locator('#vzViewerBack').click();
  await page.locator('#visualizeWorkspace:not(.vz-hidden)').waitFor();

  await page.locator('#vzNew').click();
  await page.locator('[data-vza-create="knowledge"]').click();
  await page.locator('[data-vza-native] input[name="query"]').fill(records.stamp);
  await page.locator('[data-vza-native] button[type="submit"]').click();
  await page.locator('#vzViewer').waitFor();
  visual = await page.evaluate(async needle => {
    const rows = (await (await fetch('/iphone/api/visualizations')).json()).visualizations;
    return rows.find(item => item.source_kind === 'knowledge' && item.graph?.metadata?.query === needle) || null;
  }, records.stamp);
  assert.ok(visual, 'Knowledge Map creation must store its authorized source query');
  assert.ok(visual.graph.metadata.access_classes.includes('owner'));
  assert.ok(visual.graph.metadata.access_classes.includes('private'), 'the trusted owner may see explicitly authorized private Knowledge');
  assert.ok(visual.graph.nodes.some(node => node.metadata?.document_id === records.knowledgeId));
  assert.ok(visual.graph.nodes.some(node => node.metadata?.document_id === records.privateKnowledgeId));
  await page.locator('#vzViewerBack').click();
  await page.locator('#visualizeWorkspace:not(.vz-hidden)').waitFor();

  await page.locator('#vzNew').click();
  await page.locator('[data-vza-create="memory"]').click();
  assert.equal(await page.locator('[data-vza-native] input[name="sensitive"]').isChecked(), false,
    'sensitive memory must be excluded by default');
  await page.locator('[data-vza-native] button[type="submit"]').click();
  await page.locator('#vzViewer').waitFor();
  visual = await page.evaluate(async () => {
    const rows = (await (await fetch('/iphone/api/visualizations')).json()).visualizations;
    return rows.find(item => item.source_kind === 'memory' && (item.graph?.metadata?.allowed_sensitivities || []).length === 1) || null;
  });
  assert.ok(visual, 'Default Memory Map must be persisted as a privacy-scoped snapshot');
  assert.deepEqual(visual.graph.metadata.allowed_sensitivities, ['normal']);
  assert.ok(visual.graph.nodes.some(node => node.metadata?.canonical_memory_id === records.memoryId));
  assert.ok(!visual.graph.nodes.some(node => node.metadata?.canonical_memory_id === records.sensitiveMemoryId));
  await page.locator('#vzViewerBack').click();
  await page.locator('#visualizeWorkspace:not(.vz-hidden)').waitFor();

  await page.locator('#vzNew').click();
  await page.locator('[data-vza-create="memory"]').click();
  await page.locator('[data-vza-native] input[name="sensitive"]').check();
  await page.locator('[data-vza-native] button[type="submit"]').click();
  await page.locator('#vzViewer').waitFor();
  visual = await page.evaluate(async () => {
    const rows = (await (await fetch('/iphone/api/visualizations')).json()).visualizations;
    return rows.find(item => item.source_kind === 'memory' && (item.graph?.metadata?.allowed_sensitivities || []).includes('sensitive')) || null;
  });
  assert.ok(visual, 'Sensitive Memory Map requires explicit owner opt-in');
  assert.ok(visual.graph.metadata.allowed_sensitivities.includes('sensitive'));
  assert.ok(visual.graph.nodes.some(node => node.metadata?.canonical_memory_id === records.sensitiveMemoryId));

  assert.deepEqual(errors, [], errors.join(' | '));
  assert.deepEqual(external, [], `Visualize source maps must not contact public services: ${JSON.stringify(external)}`);
  await context.close();
  console.log('Direct Home Visualize source maps passed: canonical Project and Conversation selection, Knowledge authorization, and Memory privacy defaults plus explicit sensitive opt-in.');
} finally {
  await browser.close();
}
