import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8771').replace(/\/$/, '');
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
});

try {
  const page = await browser.newPage({ viewport: { width: 1365, height: 900 } });
  const errors = [];
  const sourceId = 'drive-refresh-browser-fixture';
  let projectId = '';
  let project = null;
  let version = 0;
  let importWrites = 0;
  page.on('pageerror', error => errors.push(error.message));

  await page.route('**/web/api/connectors', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ connectors: [{ id: 'drive', name: 'Google Drive', state: 'healthy' }] }),
  }));
  await page.route('**/web/api/projects/*/sources/drive**', async route => {
    if (route.request().method() === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ files: [{
          id: sourceId, name: 'brief.txt', mimeType: 'text/plain',
          modifiedTime: '2026-11-18T00:00:00Z',
        }] }),
      });
    }
    importWrites += 1;
    version += 1;
    return route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({
        project: {
          ...project,
          files: [{
            id: 'drive-snapshot', project_id: projectId, title: 'brief.txt', kind: 'upload',
            source_provider: 'google_drive', source_file_id: sourceId,
            current_version: version, version_count: version, indexing_state: 'indexed',
          }],
        },
        source_state: 'imported_snapshot',
      }),
    });
  });

  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 20000 });
  const created = await page.evaluate(async () => {
    const response = await fetch('/web/api/projects', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Drive refresh browser journey', goal: 'Verify snapshot refresh controls' }),
    });
    return { status: response.status, body: await response.json() };
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  projectId = created.body.project.id;
  project = created.body.project;

  await page.evaluate(async id => { await window.openModule('projects'); await window.openProject(id, 'files'); }, projectId);
  await page.locator('[data-project-action="connect-drive"]').waitFor();
  await page.getByRole('button', { name: 'Connect Google Drive' }).click();
  let action = page.getByRole('button', { name: 'Import', exact: true });
  await action.waitFor();
  await action.click();
  await page.getByText('Source imported as version 1.').waitFor();

  action = page.getByRole('button', { name: 'Refresh snapshot', exact: true });
  await action.waitFor();
  await action.click();
  await page.getByText('Snapshot refreshed as version 2.').waitFor();
  assert.equal(importWrites, 2, 'the second explicit action should update the existing snapshot');
  assert.deepEqual(errors, [], 'Drive snapshot refresh should not raise browser errors');

  console.log('Project Drive snapshot browser check passed: import, refresh, and version feedback.');
} finally {
  await browser.close();
}
