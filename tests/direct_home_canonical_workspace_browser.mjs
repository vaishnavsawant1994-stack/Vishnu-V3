import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8775').replace(/\/$/, '');
const workspaceName = `Direct Home Workspace lifecycle ${Date.now()}`;
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}) });

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', dialog => dialog.accept());
  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 20000 });

  await page.locator('.p2-tile-spaces').click();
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
  assert.deepEqual(errors, [], 'the live Workspace lifecycle should not produce browser errors');
  console.log('Direct Home canonical Workspace lifecycle passed: create, template, pin, archive, restore and persisted state.');
} finally {
  await browser.close();
}
