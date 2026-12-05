import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8784').replace(/\/$/, '');
const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH;
const browser = await chromium.launch({
  headless: true,
  ...(executablePath ? { executablePath } : {}),
});

try {
  const page = await browser.newPage({ viewport: { width: 1365, height: 900 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));

  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device');
  await page.evaluate(() => window.openModule('projects'));
  await page.waitForFunction(() => document.querySelector('#modulePanel')?.dataset.surface === 'projects');

  const walkthrough = page.locator('#moduleBody [data-project-action="create-walkthrough"]');
  await walkthrough.waitFor({ state: 'visible' });
  const responsePromise = page.waitForResponse(response =>
    response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/api/projects/walkthrough'));
  await walkthrough.click();
  const response = await responsePromise;
  assert.equal(response.status(), 201, 'walkthrough records should be created by the canonical Projects API');
  const result = await response.json();
  const project = result.project;
  assert.equal(Boolean(project.is_walkthrough), true, 'walkthrough Project must be explicitly identified as sample data');
  assert.ok(project.tasks?.length);
  assert.ok(project.files?.length);
  assert.ok(project.threads?.length);
  await page.getByText(/do not represent actual activity or Vishnu execution/i).waitFor();
  await page.locator('#moduleBody .project-breadcrumb [data-project-action="back"]').click();
  const walkthroughCard = page.locator('#moduleBody .project-card-rich').filter({ hasText: project.name });
  await walkthroughCard.waitFor();
  assert.equal(await walkthroughCard.locator('[data-project-open]').count(), 1,
    'the saved sample should open from the normal Project list card');
  assert.equal(await page.locator('#moduleBody [data-project-action="create-walkthrough"]').count(), 0,
    'a second walkthrough fixture action should not be offered once sample data exists');
  assert.deepEqual(errors, [], 'walkthrough creation should not raise browser errors');

  console.log('Direct Home Project walkthrough passed: sample records persisted, carried an explicit sample label, rendered in the Project list, and did not present as executed Vishnu activity.');
} finally {
  await browser.close();
}
