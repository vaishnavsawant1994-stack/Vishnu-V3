import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8787').replace(/\/$/, '');
const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH;
const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });

try {
  const page = await browser.newPage({ viewport: { width: 1365, height: 900 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device');

  const projectName = `Command context Project ${Date.now()}`;
  const project = await page.evaluate(async name => {
    const response = await fetch('/iphone/api/projects', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ name, goal: 'Verify Command Center Project context navigation.' }),
    });
    const body = await response.json();
    if (!response.ok) throw new Error(body.detail?.message || body.detail || `Project create failed (${response.status})`);
    return body.project;
  }, projectName);
  await page.evaluate(async id => {
    await window.openModule('projects');
    await window.openProject(id, 'overview');
  }, project.id);
  await page.waitForFunction(id => window.vishnuProjectContext?.()?.id === id, project.id);
  await page.evaluate(() => window.vishnuOpenCommandCenter());
  await page.getByRole('heading', { name: 'Command Center' }).waitFor();
  assert.equal(await page.locator('#ccCurrentPage').innerText(), 'Projects');
  assert.equal(await page.locator('#ccCurrentProject').innerText(), projectName);
  const openProject = page.locator('[data-cc-context="project"]');
  await openProject.waitFor({ state: 'visible' });
  await openProject.click();
  await page.waitForFunction(id => window.vishnuProjectContext?.()?.id === id, project.id);
  await page.waitForFunction(() => !document.body.classList.contains('cc-page-mode'));

  const workspaceName = `Command context Workspace ${Date.now()}`;
  const workspace = await page.evaluate(async name => {
    const response = await fetch('/iphone/api/os/workspaces', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ name, description: 'Command Center context navigation check.', template_id: 'research' }),
    });
    const body = await response.json();
    if (!response.ok) throw new Error(body.detail?.message || body.detail || `Workspace create failed (${response.status})`);
    return body.workspace;
  }, workspaceName);
  await page.evaluate(async () => window.openModule('labs'));
  const workspaceRow = page.locator(`#vishnuOs1620 [data-vos="open:${workspace.id}"]`).first();
  await workspaceRow.waitFor({ state: 'visible' });
  await workspaceRow.click();
  await page.waitForFunction(id => window.vishnuOsWorkspaces?.current?.id === id, workspace.id);
  await page.evaluate(() => window.vishnuOpenCommandCenter());
  assert.equal(await page.locator('#ccCurrentPage').innerText(), 'Workspaces');
  assert.equal(await page.locator('.cc-context strong').nth(0).innerText(), workspaceName);
  const openWorkspace = page.locator('[data-cc-context="workspace"]');
  await openWorkspace.waitFor({ state: 'visible' });
  await openWorkspace.click();
  await page.waitForFunction(id => window.vishnuOsWorkspaces?.current?.id === id, workspace.id);
  await page.waitForFunction(() => !document.body.classList.contains('cc-page-mode'));
  assert.deepEqual(errors, [], 'context navigation should not raise browser errors');

  console.log('Direct Home Command Center context passed: it preserved the originating Projects/Workspaces page and reopened the matching canonical Project and Workspace records.');
} finally {
  await browser.close();
}
