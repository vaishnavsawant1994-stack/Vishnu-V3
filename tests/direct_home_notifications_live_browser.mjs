import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8804').replace(/\/$/, '');
const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}),
});

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', undefined, { timeout: 20000 });
  await page.evaluate(async () => {
    const { preferences } = await window.api('/notifications/preferences');
    preferences.quiet_hours.enabled = false;
    preferences.events.work_completed = { enabled: true, channels: ['in_app'] };
    await window.api('/notifications/preferences', { method: 'PUT', body: JSON.stringify(preferences) });
  });
  await page.evaluate(() => window.openModule('workflows'));
  await page.locator('[data-rp-create-workflow]').click();
  await page.locator('#workflowEditorDialog[open]').waitFor();
  await page.locator('#workflowEditorName').fill('Live notification event check');
  await page.locator('#workflowEditorTriggerType').selectOption('schedule');
  await page.locator('#workflowEditorNextRun').fill('2000-01-01T00:00');
  await page.locator('#workflowEditorRepeat').selectOption('once');
  await page.locator('[data-step-kind="0"]').selectOption('set');
  await page.locator('[data-step-key="0"]').fill('notification_marker');
  await page.locator('[data-step-value="0"]').fill('"notification-event-confirmed"');
  const createdResponse = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/workflows') && response.request().method() === 'POST');
  await page.locator('#workflowEditorSave').click();
  const createResult = await createdResponse;
  assert.equal(createResult.status(), 200);
  const workflow = await createResult.json();
  await page.waitForFunction(async id => {
    const data = await window.api('/workflows');
    return data.runs.some(run => String(run.workflow_id) === String(id) && run.status === 'completed');
  }, workflow.id, { timeout: 30000 });
  const run = await page.evaluate(async id => {
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      const data = await window.api('/workflows');
      const result = data.runs.find(item => String(item.workflow_id) === String(id) && item.status === 'completed');
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    return null;
  }, workflow.id);
  assert.ok(run, 'the actual local workflow engine must complete the event-producing workflow');

  const notification = await page.evaluate(async runId => {
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      const data = await window.vishnuChatBridge.api('/notifications-center?category=work');
      const item = (data.notifications || []).find(row => String(row.source_id) === String(runId));
      if (item) return item;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    return null;
  }, run.id);
  assert.ok(notification, 'workflow.completed must create a notification through the real notification service');
  assert.equal(notification.title, 'Work completed');
  assert.equal(notification.read_at, null);

  await page.locator('.p207-header-bell').click();
  await page.getByRole('heading', { name: 'Notifications & Alerts' }).waitFor();
  await page.locator(`[data-p207-id="${notification.id}"]`).waitFor();
  await page.locator(`[data-p207-id="${notification.id}"]`).click();
  await page.getByText('Notification details').waitFor();
  await page.locator('[data-p207-action="read"]:visible').click();
  await page.waitForFunction(async id => {
    const row = await window.vishnuChatBridge.api(`/notifications-center/${encodeURIComponent(id)}`);
    return Boolean(row.notification?.read_at);
  }, notification.id);
  await page.locator('[data-p207-action="pin"]:visible').click();
  await page.waitForFunction(async id => {
    const row = await window.vishnuChatBridge.api(`/notifications-center/${encodeURIComponent(id)}`);
    return Boolean(row.notification?.pinned_at);
  }, notification.id);
  await page.locator('[data-p207-cat="work"]').click();
  await page.locator('#p207Query').fill('Work completed');
  await page.locator(`[data-p207-id="${notification.id}"]`).waitFor();
  await page.locator('#p207Query').fill('no matching notification');
  await page.getByText('No matching notifications').waitFor();
  await page.locator('#p207Query').fill('');
  await page.locator(`[data-p207-id="${notification.id}"]`).waitFor();

  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 3), true,
    'the live notification center should fit a phone viewport');
  await page.locator(`[data-p207-id="${notification.id}"]`).click();
  await page.getByText('Notification details').waitFor();
  const dismiss=page.locator('[data-p207-action="dismiss"]:visible').first();
  await dismiss.waitFor();
  await dismiss.click();
  await page.locator('#actionDialog[open]').waitFor();
  assert.match(await page.locator('#actionDialogMessage').innerText(),/Dismiss this notification on this device\? The source record is not deleted\./);
  const dismissResponse=page.waitForResponse(response=>new URL(response.url()).pathname.endsWith(`/notifications-center/${encodeURIComponent(notification.id)}/dismiss`)&&response.request().method()==='POST');
  await page.locator('#actionDialogSubmit').click();
  assert.equal((await dismissResponse).status(),200,'confirmed Dismiss must use the canonical device-scoped endpoint');
  const dismissedState=await page.evaluate(async ({id,workflowId})=>{
    const inbox=await window.vishnuChatBridge.api('/notifications-center?category=work');
    const workflows=await window.api('/workflows');
    return {visible:inbox.notifications.some(item=>item.id===id),sourceStillPresent:workflows.runs.some(run=>String(run.id)===String(workflowId))};
  },{id:notification.id,workflowId:run.id});
  assert.equal(dismissedState.visible,false,'confirmed dismissal must remove the record from the active inbox');
  assert.equal(dismissedState.sourceStillPresent,true,'dismissing a notification must preserve its canonical workflow source record');
  assert.deepEqual(errors, [], `the live notification journey raised browser errors: ${errors.join('\n')}`);
  console.log('Direct Home notifications live integration passed: a real scheduled workflow produced a verified in-app notification, and the notification center rendered, searched, marked read, pinned, dismissed with confirmation, preserved its canonical source, and fit mobile width.');
} finally {
  await browser.close();
}
