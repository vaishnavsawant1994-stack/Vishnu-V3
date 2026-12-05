import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:18347').replace(/\/$/, '');
const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH
    ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH }
    : {}),
});

try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device');
  await page.evaluate(() => window.openModule('settings'));
  await page.locator('#moduleBody .settings-hub').waitFor({ state: 'visible' });
  await page.locator('#moduleBody [data-settings-section="data"]').first().click();
  const saveToggle = page.locator('[data-privacy-key="privacy_save_conversations"]');
  await saveToggle.waitFor({ state: 'visible' });
  assert.equal(await saveToggle.getAttribute('aria-checked'), 'true', 'conversation saving must remain enabled by default');
  await saveToggle.click();
  await page.waitForFunction(async () =>
    (await window.vishnuChatBridge.api('/preferences')).privacy_save_conversations === false,
  );
  assert.match(
    await saveToggle.locator('..').locator('small').textContent(),
    /temporary runtime memory.*not written to history.*cleared when you start another chat or restart Vishnu/i,
    'the visible explanation must describe the no-save behavior',
  );
  await saveToggle.click();
  await page.waitForFunction(async () =>
    (await window.vishnuChatBridge.api('/preferences')).privacy_save_conversations === true,
  );

  const retention = page.locator('#privacyRetention');
  await retention.waitFor({ state: 'visible' });
  assert.equal(await retention.inputValue(), 'until_deleted', 'retention must default to preserving existing history');

  await retention.selectOption('30_days');
  await page.locator('#actionDialog').waitFor({ state: 'visible' });
  assert.match(await page.locator('#actionDialogMessage').textContent(), /permanently removed/i);
  assert.match(await page.locator('#actionDialogMessage').textContent(), /Project and Workspace conversations are excluded/i);
  await page.locator('#actionDialogCancel').click();
  assert.equal(await retention.inputValue(), 'until_deleted', 'cancelling must preserve the current policy');

  await retention.selectOption('30_days');
  await page.locator('#actionDialog').waitFor({ state: 'visible' });
  const savePromise = page.waitForResponse(response =>
    response.request().method() === 'PUT' && new URL(response.url()).pathname.endsWith('/api/preferences'),
  );
  await page.locator('#actionDialogSubmit').click();
  const saved = await savePromise;
  assert.equal(saved.status(), 200);
  assert.equal((await saved.json()).privacy_retention, '30_days');
  const readback = await page.evaluate(async () => {
    const response = await fetch('/iphone/api/preferences', { credentials: 'same-origin' });
    return { status: response.status, value: await response.json() };
  });
  assert.equal(readback.status, 200);
  assert.equal(readback.value.privacy_retention, '30_days', 'another authenticated read must return the saved policy');
  await page.locator('#viewPrivacySummary').click();
  const summary = await page.locator('#privacySummaryContent').textContent();
  assert.match(summary, /Retention: Delete after 30 days/);
  assert.match(summary, /Project context in general chats: Off/);
  await page.locator('#privacySummaryDialog form button').click();

  const restorePromise = page.waitForResponse(response =>
    response.request().method() === 'PUT' && new URL(response.url()).pathname.endsWith('/api/preferences'),
  );
  await retention.selectOption('until_deleted');
  const restored = await restorePromise;
  assert.equal(restored.status(), 200);
  assert.equal((await restored.json()).privacy_retention, 'until_deleted', 'owners must be able to stop future expiry');

  let historyDeleteRequests = 0;
  page.on('request', request => {
    if (request.method() === 'DELETE' && new URL(request.url()).pathname.endsWith('/api/conversations/')) historyDeleteRequests++;
  });
  await page.locator('#clearChatHistory').click();
  await page.locator('#actionDialog').waitFor({ state: 'visible' });
  assert.match(await page.locator('#actionDialogMessage').textContent(), /permanently deletes all saved conversations/i);
  await page.locator('#actionDialogCancel').click();
  await page.locator('#actionDialog').waitFor({ state: 'hidden' });
  await page.waitForTimeout(100);
  assert.equal(historyDeleteRequests, 0, 'cancelling Clear chat history must not send a delete request');

  const exportResponsePromise = page.waitForResponse(response =>
    response.request().method() === 'GET' && new URL(response.url()).pathname.endsWith('/api/privacy/export'),
  );
  const downloadPromise = page.waitForEvent('download');
  await page.locator('#downloadPrivacyData').click();
  const exportResponse = await exportResponsePromise;
  assert.equal(exportResponse.status(), 200, 'the visible data export action should return the authenticated canonical export');
  const exportPayload = await exportResponse.json();
  assert.equal(exportPayload.format, 'vishnu-account-data-v1');
  assert.ok(Array.isArray(exportPayload.conversations));
  assert.ok(Array.isArray(exportPayload.memories.memories));
  assert.ok(Array.isArray(exportPayload.knowledge.documents));
  const download = await downloadPromise;
  assert.equal(download.suggestedFilename(), 'personal-ai-data-export.json');
  assert.equal(await download.failure(), null, 'the browser should complete the requested export download');
  const exportFile = await download.path();
  assert.ok(exportFile, 'Playwright should expose the completed temporary export file');
  const downloadedPayload = JSON.parse(await readFile(exportFile, 'utf8'));
  assert.equal(downloadedPayload.format, exportPayload.format, 'the downloaded file should contain the canonical export response');

  const bounds = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth }));
  assert.ok(bounds.document <= bounds.viewport, `Privacy retention overflows phone width: ${JSON.stringify(bounds)}`);
  assert.deepEqual(errors, []);
  console.log('Direct Home conversation Privacy passed: no-save toggle/copy, default retention, deletion disclosure/cancel-without-write, authenticated save/readback, return to until-deleted, real export download, Clear chat cancellation without DELETE, and 390px layout.');
} finally {
  await browser.close();
}
