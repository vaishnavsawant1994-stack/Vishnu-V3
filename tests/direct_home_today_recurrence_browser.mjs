import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:4173').replace(/\/$/, '');
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}) });

try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(base + '/web/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device');
  await page.evaluate(() => window.vishnuOpenCommandCenter());
  await page.getByRole('heading', { name: 'Command Center' }).waitFor();
  await page.locator('[data-cc-id="new-task" ]').first().click();
  await page.locator('#todayDialog').waitFor({ state: 'visible' });
  await page.locator('#todayTitle').fill('Command Center canonical task verification');
  const commandTaskResponse = page.waitForResponse(response =>
    response.url().includes('/api/everyday/items') && response.request().method() === 'POST');
  await page.locator('#todaySave').click();
  const commandTask = await commandTaskResponse;
  assert.equal(commandTask.status(), 201, 'Command Center New Task must create through the canonical Today API');
  assert.equal((await commandTask.json()).item.title, 'Command Center canonical task verification');
  await page.getByRole('button', { name: /^Add task/ }).click();
  await page.locator('#todayDialog').waitFor({ state: 'visible' });
  await page.locator('#todayTitle').fill('Home quick task shortcut verification');
  const quickTaskResponse = page.waitForResponse(response =>
    response.url().includes('/api/everyday/items') && response.request().method() === 'POST');
  await page.locator('#todaySave').click();
  const quickTask = await quickTaskResponse;
  assert.equal(quickTask.status(), 201, 'Home Add task should create through the canonical Today owner API');
  assert.equal((await quickTask.json()).item.title, 'Home quick task shortcut verification');
  await page.locator('[data-p2-mobile="today"]').click();
  await page.locator('#todayScreen').waitFor({ state: 'visible' });
  await page.locator('#todayCommandDashboard .p203-mobile-nav [data-p203="create"]').click();
  await page.locator('#todayDialog').waitFor({ state: 'visible' });
  await page.locator('#todayTitle').fill('Browser weekly recurrence verification');
  const localDay = await page.locator('#todayScheduledDate').inputValue();
  await page.locator('#todayRecurrence').selectOption('weekly');
  const dialog = await page.locator('#todayDialog').boundingBox();
  const repeat = await page.locator('#todayRecurrence').boundingBox();
  assert.ok(repeat.width > 0 && repeat.x >= dialog.x && repeat.x + repeat.width <= dialog.x + dialog.width,
    'Repeat selector must be visible and fit inside the phone dialog');

  const createPromise = page.waitForResponse(response =>
    response.url().includes('/api/everyday/items') && response.request().method() === 'POST');
  await page.locator('#todaySave').click();
  const createResponse = await createPromise;
  assert.equal(createResponse.status(), 201, 'saving a repeated task should succeed through the owner API');
  const created = (await createResponse.json()).item;
  assert.equal(created.recurrence, 'weekly');
  assert.equal(created.due_at, localDay);

  const completion = await page.evaluate(async id => {
    const response = await fetch('/iphone/api/everyday/' + encodeURIComponent(id) + '/complete', {
      method: 'POST', credentials: 'same-origin',
    });
    return { status: response.status, body: await response.json() };
  }, created.id);
  assert.equal(completion.status, 200, 'the recurring occurrence should complete through the authenticated API');
  const expected = new Date(localDay + 'T12:00:00');
  expected.setDate(expected.getDate() + 7);
  const expectedDate = [expected.getFullYear(), String(expected.getMonth() + 1).padStart(2, '0'), String(expected.getDate()).padStart(2, '0')].join('-');
  assert.equal(completion.body.status, 'scheduled');
  assert.equal(completion.body.due_at, expectedDate, 'weekly completion should advance one local calendar week');
  if (await page.locator('#todayScreen').getAttribute('aria-hidden') === 'true') {
    await page.locator('[data-p2-mobile="today"]').click();
    await page.locator('#todayScreen').waitFor({ state: 'visible' });
  }
  await page.locator('#todayCommandDashboard .p203-quick [data-p203="model"]').click();
  await page.locator('#p203DialogActions').getByRole('button', { name: 'AI Settings' }).click();
  await page.waitForFunction(() => document.querySelector('#modulePanel')?.dataset.surface === 'settings');
  await page.getByText('Models & Intelligence', { exact: true }).waitFor();
  assert.equal(await page.locator('#moduleBody').getByText('Models & Intelligence', { exact: true }).count(), 1,
    'Phone Today AI Settings should open canonical Settings → Models & Intelligence');
  assert.deepEqual(errors, [], 'the Today recurrence flow should not produce browser errors');
  console.log('Direct Home Add task, Today recurrence, and phone AI Settings routes passed: canonical task creation, weekly advancement, and shared Models & Intelligence destination.');
} finally {
  await browser.close();
}
