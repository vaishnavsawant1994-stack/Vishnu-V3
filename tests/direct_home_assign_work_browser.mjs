import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8784').replace(/\/$/, '');
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}) });

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  const taskWrites = [];
  const executionWrites = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    const url = new URL(request.url());
    if (request.method() === 'POST' && /\/api\/projects\/[^/]+\/tasks$/.test(url.pathname)) taskWrites.push(request.postDataJSON());
    if (request.method() === 'POST' && /\/api\/projects\/[^/]+\/tasks\/[^/]+\/execution$/.test(url.pathname)) executionWrites.push(url.pathname);
  });

  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device');
  const assignWork = page.locator('.v-shortcuts .p2-tile').filter({ hasText: 'Assign work' });
  await assignWork.waitFor({ state: 'visible' });

  const empty = await page.evaluate(() => window.api('/projects'));
  assert.deepEqual(empty.projects || [], [], 'the isolated Direct Home fixture starts without Projects');
  await assignWork.click();
  await page.waitForFunction(() => document.querySelector('#modulePanel')?.dataset.surface === 'projects');
  await page.locator('#moduleBody [data-project-action="new-project"]').first().waitFor({ state: 'visible' });

  const [created, stale] = await page.evaluate(async () => Promise.all([
    window.api('/projects', { method: 'POST', body: JSON.stringify({ name: 'Assign Work browser acceptance', goal: 'Verify Home task routing.' }) }),
    window.api('/projects', { method: 'POST', body: JSON.stringify({ name: 'Previously open project', goal: 'Ensure failed navigation cannot reuse stale project state.' }) }),
  ]));
  const projectId = created.project.id;
  await page.evaluate(async staleProjectId => {
    await window.openProject(staleProjectId, 'overview');
    await window.openModule('home');
  }, stale.project.id);
  assert.equal((await page.evaluate(() => window.vishnuProjectContext()))?.id, stale.project.id,
    'the browser should begin this scenario with a different Project still loaded in memory');
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));

  // A failed load for the newly selected project must not open a task form using
  // the project that was open before returning to Home.
  await page.route(url => new URL(url).pathname.endsWith(`/api/projects/${projectId}`), route => route.abort('failed'));
  await assignWork.click();
  const failedChooseProject = page.getByRole('dialog', { name: 'Choose a project for this task' });
  await failedChooseProject.waitFor({ state: 'visible' });
  await failedChooseProject.locator('select[name="project_id"]').selectOption(projectId);
  await failedChooseProject.getByRole('button', { name: 'Save' }).click();
  await page.waitForTimeout(300);
  assert.equal(await page.getByRole('dialog', { name: 'Create task' }).count(), 0,
    'a failed project load must not open a task form for the previously selected Project');
  assert.notEqual((await page.evaluate(() => window.vishnuProjectContext()))?.id, projectId,
    'a failed load must not mark the requested Project as the loaded context');
  await page.locator('#toast').filter({ hasText: /selected Project could not be loaded/i }).waitFor({ state: 'visible' });
  assert.match(await page.locator('#toast').innerText(), /selected Project could not be loaded/i,
    'the owner should receive a clear message when the selected Project cannot be loaded');
  assert.equal(taskWrites.length, 0, 'a failed project load must not write a task to stale project context');
  await page.unrouteAll();

  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device');
  await assignWork.click();
  const chooseProject = page.getByRole('dialog', { name: 'Choose a project for this task' });
  await chooseProject.waitFor({ state: 'visible' });
  await chooseProject.locator('select[name="project_id"]').selectOption(projectId);
  await chooseProject.getByRole('button', { name: 'Save' }).click();

  const createTask = page.getByRole('dialog', { name: 'Create task' });
  await createTask.waitFor({ state: 'visible' });
  await createTask.getByLabel('Task name').fill('Prepare the first project step');
  const taskResponse = page.waitForResponse(response =>
    response.request().method() === 'POST' && /\/api\/projects\/[^/]+\/tasks$/.test(new URL(response.url()).pathname));
  await createTask.getByRole('button', { name: 'Save' }).click();
  const response = await taskResponse;
  assert.equal(response.status(), 201, 'Assign work should create the task through the canonical Project API');
  await page.getByText('Task saved to the work plan. No work was started.').waitFor();

  const project = await page.evaluate(async id => (await window.api(`/projects/${encodeURIComponent(id)}`)).project, projectId);
  assert.equal(project.tasks.length, 1);
  assert.equal(project.tasks[0].title, 'Prepare the first project step');
  assert.equal(project.tasks[0].owner, 'vishnu');
  assert.equal(project.tasks[0].status, 'planned');
  assert.equal(taskWrites.length, 1);
  assert.deepEqual(executionWrites, [], 'Assign work must save a plan without starting task execution');
  assert.deepEqual(errors, [], 'Assign work should complete without browser errors');
  console.log('Direct Home Assign Work passed: empty-state route, fail-closed selected-project loading with no stale task write, canonical Vishnu-owned planned task, and no execution dispatch.');
} finally {
  await browser.close();
}
