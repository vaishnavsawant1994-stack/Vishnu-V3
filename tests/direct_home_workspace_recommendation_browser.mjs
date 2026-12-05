import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8807').replace(/\/$/, '');
const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}),
});

try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  const createBodies = [];
  const recommendationBodies = [];
  let recommendationCalls = 0;
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path.endsWith('/api/os/workspaces') && request.method() === 'POST') createBodies.push(JSON.parse(request.postData() || '{}'));
  });
  await page.route(url => new URL(url).pathname.endsWith('/api/os/workspaces/recommend'), async route => {
    recommendationCalls += 1;
    recommendationBodies.push(JSON.parse(route.request().postData() || '{}'));
    if (recommendationCalls === 1) {
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ detail: 'Configured model routing is unavailable.' }) });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      generated: true,
      records_created: false,
      recommendation: {
        template_id: 'research',
        name_suggestion: 'Evidence lab',
        description_suggestion: 'A Workspace for source review and research planning.',
        enabled_modules: ['knowledge', 'projects', 'files'],
        rationale: 'Research benefits from sources, project planning and attached files.',
      },
    }) });
  });

  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', undefined, { timeout: 20000 });
  await page.evaluate(() => window.openModule('labs'));
  await page.locator('#vishnuOs1620:not(.vos-hidden) .vos-main').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="create"]').first().click();
  await page.getByRole('heading', { name: 'Create a Workspace' }).waitFor();
  const description = 'Research local archives and organize sources for a public history project.';
  await page.locator('[data-vos-input="description-ai"]').fill(description);
  await page.getByRole('button', { name: 'Ask Vishnu to suggest a template' }).click();
  await page.getByRole('alert').getByText('Configured model routing is unavailable.').waitFor();
  assert.equal(createBodies.length, 0, 'a failed suggestion request must not create a Workspace');
  await page.getByRole('button', { name: 'Try suggestion again' }).click();
  await page.getByRole('heading', { name: 'Suggested setup' }).waitFor();
  assert.equal(recommendationCalls, 2, 'the visible retry should call the recommendation route again');
  assert.deepEqual(recommendationBodies, [{ description }, { description }], 'only the owner-entered description should be sent');
  assert.equal(createBodies.length, 0, 'receiving a suggestion must not write a Workspace before owner review');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 3),
    'the suggestion flow should fit a phone viewport');

  await page.locator('#vosWorkspaceForm [name="description"]').fill('My edited description stays in control.');
  await page.getByRole('button', { name: 'Apply suggested setup' }).click();
  assert.equal(await page.locator('#vosWorkspaceForm [name="name"]').inputValue(), 'Evidence lab');
  assert.equal(await page.locator('#vosWorkspaceForm [name="description"]').inputValue(), 'My edited description stays in control.');
  assert.equal(await page.locator('#vosWorkspaceForm [name="template_id"]').count(), 0);
  assert.deepEqual(await page.locator('[data-vos-module-create]:checked').evaluateAll(nodes => nodes.map(node => node.dataset.vosModuleCreate)),
    ['projects', 'files', 'knowledge'], 'only validated suggested Workspace sections should be applied');
  assert.equal(createBodies.length, 0, 'applying a suggestion is still review-only');

  const createdResponsePromise = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/api/os/workspaces') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Accept setup & create Workspace' }).click();
  const createdResponse = await createdResponsePromise;
  assert.equal(createdResponse.status(), 201);
  const created = (await createdResponse.json()).workspace;
  assert.equal(created.name, 'Evidence lab');
  assert.equal(created.description, 'My edited description stays in control.');
  assert.equal(created.template_id, 'research');
  assert.deepEqual(created.enabled_modules, ['projects', 'files', 'knowledge']);
  await page.getByRole('heading', { name: 'Evidence lab' }).waitFor();
  assert.deepEqual(errors, [], `Workspace recommendation journey raised browser errors: ${errors.join('\n')}`);
  console.log('Direct Home Workspace recommendation passed: model outage was announced and retryable, the suggestion used only the entered description, applying it created no records, owner edits were preserved, and explicit acceptance created the canonical Workspace on phone width.');
} finally {
  await browser.close();
}
