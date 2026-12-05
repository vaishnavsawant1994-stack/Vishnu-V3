import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const AxeBuilder = require('@axe-core/playwright').default;
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8775').replace(/\/$/, '');
const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });

try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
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
  await command.fill('Open Workspaces');
  const libraryResponse = page.waitForResponse(response => response.url().includes('/api/os/workspaces') && response.request().method() === 'GET');
  await command.press('Enter');
  assert.equal((await libraryResponse).status(), 200, 'the visible Workspaces route should load the canonical Workspace library');
  const osLibrary = page.locator('#vishnuOs1620');
  await osLibrary.getByRole('heading', { name: 'Workspaces', exact: true }).waitFor();
  await osLibrary.getByRole('button', { name: 'Open classic library' }).click();
  await page.locator('#moduleBody .ws-page').waitFor();
  await page.locator('[data-workspace-new]').first().click();

  const form = page.locator('[data-workspace-form]');
  await form.waitFor();
  const stamp = Date.now();
  const workspaceName = `Backup round trip ${stamp}`;
  const workspaceGoal = `Private project goal ${stamp}`;
  await form.locator('[name="name"]').fill(workspaceName);
  await form.locator('[name="description"]').fill('A Workspace backup round-trip test.');
  await form.locator('[name="workspace_type"]').selectOption('research');
  const createResponsePromise = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/api/workspaces'));
  await form.locator('.ws-create-main button[type="submit"]').click();
  const createResponse = await createResponsePromise;
  assert.equal(createResponse.status(), 201, 'the visible Workspace form should create the canonical record');
  const created = await createResponse.json();
  const workspace = created.workspace;
  assert.ok(workspace?.id);
  await page.getByRole('heading', { name: workspaceName }).waitFor();

  const project = await page.evaluate(async ({ stamp, goal }) => {
    const result = await window.vishnuChatBridge.api('/projects', {
      method: 'POST', body: JSON.stringify({ name: `Backup project ${stamp}`, goal }),
    });
    return result.project;
  }, { stamp, goal: workspaceGoal });
  assert.ok(project?.id, 'the canonical Project fixture should have a stable ID');
  const linked = await page.evaluate(async ({ workspaceId, projectId }) => window.vishnuChatBridge.api(`/workspaces/${encodeURIComponent(workspaceId)}/resources`, {
    method: 'POST', body: JSON.stringify({ resource_type: 'project', resource_id: projectId }),
  }), { workspaceId: workspace.id, projectId: project.id });
  assert.ok(linked.projects.some(item => item.project.id === project.id), 'the source Workspace should have a canonical Project reference');
  const studioViewName = `Backup layout ${stamp}`;
  await page.evaluate(async ({ workspaceId, projectId, name }) => window.vishnuChatBridge.api(`/workspaces/${encodeURIComponent(workspaceId)}/studio/views`, {
    method: 'PUT', body: JSON.stringify({ name, layout: { mode: 'split', split_ratio: 42, panels: [{ type: 'project', resource_type: 'project', resource_id: projectId }] } }),
  }), { workspaceId: workspace.id, projectId: project.id, name: studioViewName });

  await page.locator('[data-workspace-settings]').click();
  await page.getByRole('heading', { name: 'Backup & Restore' }).waitFor();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('[data-workspace-backup-download]').click(),
  ]);
  assert.match(download.suggestedFilename(), /\.vishnu-workspace\.json$/);
  const stream = await download.createReadStream();
  assert.ok(stream, 'the browser should provide the downloaded backup bytes');
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  const backupBytes = Buffer.concat(chunks);
  const backup = JSON.parse(backupBytes.toString('utf8'));
  assert.equal(backup.format, 'vishnu.workspace-backup');
  assert.equal(backup.version, 1);
  assert.deepEqual(backup.profile, { name: workspaceName, description: 'A Workspace backup round-trip test.', workspace_type: 'research', is_pinned: false });
  assert.deepEqual(backup.references.projects, [project.id], 'export should preserve canonical reference IDs');
  assert.ok(backup.studio_views.some(view => view.name === studioViewName), 'export should preserve the saved Studio layout');
  assert.equal(JSON.stringify(backup).includes(workspaceGoal), false, 'backup should not copy the canonical Project content');
  assert.deepEqual(Object.keys(backup.profile).sort(), ['description', 'is_pinned', 'name', 'workspace_type']);

  const input = page.locator('[data-workspace-backup-file]');
  const restoreButton = page.locator('[data-workspace-backup-restore]');
  const status = page.locator('[data-workspace-backup-status]');
  let restoreWrites = 0;
  page.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/api/workspaces/backup/restore')) restoreWrites++;
  });

  await input.setInputFiles({ name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{ broken json') });
  await page.waitForFunction(() => document.querySelector('[data-workspace-backup-status]')?.getAttribute('role') === 'alert');
  assert.equal(await restoreButton.isDisabled(), true, 'malformed JSON must keep restore disabled');
  assert.ok((await status.innerText()).length > 0, 'malformed JSON should have visible inline feedback');
  assert.equal(await status.getAttribute('aria-live'), 'assertive', 'malformed JSON should be announced immediately');

  await input.setInputFiles({ name: 'unsupported.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ format: 'other', version: 1 })) });
  assert.equal((await status.innerText()).trim(), 'This is not a supported Vishnu Workspace backup.');
  assert.equal(await restoreButton.isDisabled(), true, 'unsupported backup versions must remain disabled');

  await input.setInputFiles({ name: 'oversized.json', mimeType: 'application/json', buffer: Buffer.alloc(2_000_001, 32) });
  assert.equal((await status.innerText()).trim(), 'Backup files must be 2 MB or smaller.');
  assert.equal(await status.getAttribute('role'), 'alert');
  assert.equal(await restoreButton.isDisabled(), true, 'oversized backups must remain disabled');
  assert.equal(restoreWrites, 0, 'client-rejected backup files must not call the restore API');

  const invalidReferences = {
    ...backup,
    profile: { ...backup.profile, name: `Rejected backup ${stamp}` },
    references: { ...backup.references, projects: [project.id, project.id] },
  };
  await input.setInputFiles({ name: 'duplicate-references.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(invalidReferences)) });
  await page.waitForFunction(() => document.querySelector('[data-workspace-backup-status]')?.textContent === 'Backup ready. Restoring will create a separate Workspace.');
  assert.equal(await restoreButton.isDisabled(), false);
  const countBeforeRejectedRestore = await page.evaluate(async () => (await window.vishnuChatBridge.api('/workspaces')).workspaces.length);
  const invalidRestorePromise = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/api/workspaces/backup/restore'));
  await restoreButton.click();
  const invalidRestore = await invalidRestorePromise;
  assert.equal(invalidRestore.status(), 422, 'the canonical API should reject duplicate reference IDs');
  const invalidBody = await invalidRestore.json();
  assert.match(String(invalidBody.detail), /duplicate resource references/i);
  await page.waitForFunction(() => document.querySelector('[data-workspace-backup-status]')?.getAttribute('role') === 'alert');
  assert.equal(await status.getAttribute('aria-live'), 'assertive', 'server validation errors should be announced assertively');
  assert.equal(await restoreButton.isDisabled(), false, 'a rejected restore should leave the selected backup available for correction');
  assert.equal(restoreWrites, 1, 'only the server-validated duplicate-reference file should reach the restore API');
  const countAfterRejectedRestore = await page.evaluate(async () => (await window.vishnuChatBridge.api('/workspaces')).workspaces.length);
  assert.equal(countAfterRejectedRestore, countBeforeRejectedRestore, 'a rejected backup must not create a partial Workspace');

  await input.setInputFiles({ name: download.suggestedFilename(), mimeType: 'application/json', buffer: backupBytes });
  await page.waitForFunction(() => document.querySelector('[data-workspace-backup-status]')?.getAttribute('role') === 'status');
  assert.equal(await restoreButton.isDisabled(), false, 'a valid exported backup should be selectable after a failed attempt');
  const restorePromise = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/api/workspaces/backup/restore'));
  await restoreButton.click();
  const restoredResponse = await restorePromise;
  assert.equal(restoredResponse.status(), 201, 'visible restore should create a new canonical Workspace');
  const restored = await restoredResponse.json();
  assert.equal(restored.created_new_workspace, true);
  assert.notEqual(restored.workspace.id, workspace.id, 'restore must create a distinct Workspace rather than overwrite the source');
  assert.equal(restored.workspace.name, workspaceName);
  assert.deepEqual(restored.restored_references.projects, [project.id]);
  assert.ok(restored.restored_studio_views.includes(studioViewName));
  assert.deepEqual(restored.skipped_references, []);
  await page.getByRole('heading', { name: workspaceName }).waitFor();
  assert.equal(restoreWrites, 2, 'one server rejection and one valid restore should be the only restore writes');

  const canonicalProject = await page.evaluate(async id => window.vishnuChatBridge.api(`/projects/${encodeURIComponent(id)}`), project.id);
  assert.equal(canonicalProject.project.id, project.id, 'restore should leave original Project content in its canonical store');
  assert.equal(canonicalProject.project.goal, workspaceGoal);
  const accessibility = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  assert.deepEqual(accessibility.violations.map(item => ({ id: item.id, impact: item.impact, nodes: item.nodes.map(node => node.target) })), [], 'Workspace restore feedback and overview should pass WCAG 2.1 A/AA at phone width');
  assert.deepEqual(errors, [], 'Workspace backup and restore should not raise browser errors');
  console.log('Direct Home Workspace backup journey passed: visible backup download preserves profile/reference/layout metadata only; malformed, unsupported, oversized and duplicate-reference backups fail safely; valid restore creates a separate Workspace with live references and saved Studio views.');
  await context.close();
} finally {
  await browser.close();
}
