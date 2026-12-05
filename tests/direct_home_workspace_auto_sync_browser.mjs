import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || '').replace(/\/$/, '');
assert.match(base, /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/, 'Workspace auto-refresh test requires a loopback runtime');
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}) });
let context;
try {
  context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 20000 });

  const source = await page.evaluate(async name => {
    const response = await window.vishnuChatBridge.api('/workspaces', {
      method: 'POST', body: JSON.stringify({ name, workspace_type: 'research', description: 'Auto-refresh integration fixture.' }),
    });
    return response.workspace;
  }, `Auto-refresh source ${Date.now()}`);
  assert.ok(source?.id, 'the disposable classic Workspace should be created');

  await page.evaluate(() => window.vishnuOsWorkspaces.open());
  const library = page.locator('#vishnuOs1620');
  await library.getByRole('heading', { name: 'Workspaces', exact: true }).waitFor();
  await page.context().setOffline(true);
  await library.getByRole('alert').filter({ hasText: 'You’re offline.' }).waitFor();
  await page.context().setOffline(false);
  await library.getByRole('status').filter({ hasText: 'Connection restored.' }).waitFor();
  const recoveredLibrary = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/api/os/workspaces') && response.request().method() === 'GET');
  await library.getByRole('button', { name: 'Refresh Workspace' }).click();
  assert.equal((await recoveredLibrary).status(), 200, 'the explicit reconnect action should reload canonical Workspace data');
  const unavailableRoute='**/web/api/os/workspaces';
  let failedWorkspaceRequests=0;
  const failWorkspaceRequest=route=>{failedWorkspaceRequests++;return route.abort('failed');};
  await page.route(unavailableRoute,failWorkspaceRequest);
  await page.evaluate(() => window.vishnuOsWorkspaces.open());
  const unavailable=library.getByRole('alert').filter({hasText:'The Vishnu server is unavailable.'});
  await unavailable.waitFor({timeout:5000});
  assert.equal(await page.evaluate(()=>navigator.onLine),true,'server failure should be distinct from browser offline state');
  assert.ok(failedWorkspaceRequests>0,'the outage should be an actual failed local API request');
  await page.unroute(unavailableRoute,failWorkspaceRequest);
  const recoveryRequests=[];
  page.on('request',request=>{if(request.url().includes('/api/os/workspaces'))recoveryRequests.push(request.method()+' '+request.url());});
  const serverRecovery=page.waitForResponse(response=>new URL(response.url()).pathname.endsWith('/api/os/workspaces')&&response.request().method()==='GET',{timeout:5000}).catch(()=>null);
  await unavailable.getByRole('button',{name:'Try again'}).click();
  const serverResponse=await serverRecovery;
  assert.ok(serverResponse,`retry should issue a Workspace API request; requests: ${recoveryRequests.join('; ')}; page: ${await library.innerText()}`);
  assert.equal(serverResponse.status(),200,'the retry action should reload Workspace data after the local server responds again');
  await unavailable.waitFor({state:'detached'});
  await library.getByRole('button', { name: 'Bring in existing Workspaces' }).click();
  const importButton = library.locator(`[data-vos="import-legacy:${source.id}"]`);
  await importButton.waitFor();
  const importedResponse = page.waitForResponse(response => response.url().includes(`/api/os/workspaces/imports/legacy/${source.id}`) && response.request().method() === 'POST');
  await importButton.click();
  assert.equal((await importedResponse).status(), 200);
  assert.equal(await library.locator(`[data-vos="auto-sync:${source.id}"]`).getAttribute('aria-pressed'), 'false', 'automatic refresh must be off by default');

  const enabledResponse = page.waitForResponse(response => response.url().includes(`/api/os/workspaces/imports/legacy/${source.id}/auto-sync`) && response.request().method() === 'PUT');
  const immediateRefresh = page.waitForResponse(response => response.url().includes(`/api/os/workspaces/imports/legacy/${source.id}`) && response.request().method() === 'POST');
  await library.locator(`[data-vos="auto-sync:${source.id}"]`).click();
  assert.equal((await enabledResponse).status(), 200, 'the visible opt-in should persist');
  const initialSync = await immediateRefresh;
  assert.equal(initialSync.status(), 200, 'enabling refresh should perform an initial conflict-safe refresh');
  assert.equal((await initialSync.json()).auto_sync_enabled, true);

  const dueUrl = url => new URL(url).pathname.endsWith('/api/os/workspaces/imports/legacy/auto-sync/due');
  let forceDue = true;
  await page.route(dueUrl, route => {
    if (!forceDue || route.request().method() !== 'GET') return route.continue();
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ workspace_ids: [source.id], interval_seconds: 60 }) });
  });
  const updatedName = `Auto-refresh source changed ${Date.now()}`;
  await page.evaluate(async ({ id, name }) => window.vishnuChatBridge.api(`/workspaces/${encodeURIComponent(id)}`, {
    method: 'PATCH', body: JSON.stringify({ name }),
  }), { id: source.id, name: updatedName });

  const backgroundRefresh = page.waitForResponse(response => response.url().includes(`/api/os/workspaces/imports/legacy/${source.id}`) && response.request().method() === 'POST', { timeout: 100000 });
  const updated = await backgroundRefresh;
  assert.equal(updated.status(), 200, 'the open browser tab should refresh the imported source on schedule');
  const refreshed = await updated.json();
  assert.equal(refreshed.workspace.name, updatedName, 'a source-only edit should flow through the existing reconciliation');
  assert.equal(refreshed.auto_sync_enabled, true);
  assert.ok(refreshed.auto_sync_last_at);
  await library.getByText(/Automatically refreshed/).waitFor();
  forceDue = false;

  await page.setViewportSize({ width: 390, height: 844 });
  const mobileToggle = library.getByRole('button', { name: 'Pause automatic refresh' });
  await mobileToggle.waitFor({ state: 'visible' });
  await mobileToggle.scrollIntoViewIfNeeded();
  const mobileBounds = await mobileToggle.boundingBox();
  assert.ok(mobileBounds && mobileBounds.x >= 0 && mobileBounds.x + mobileBounds.width <= 390,
    'the automatic-refresh control should remain visible and tappable on a phone viewport');

  const failingName = `Auto-refresh source failure ${Date.now()}`;
  await page.evaluate(async ({ id, name }) => window.vishnuChatBridge.api(`/workspaces/${encodeURIComponent(id)}`, {
    method: 'PATCH', body: JSON.stringify({ name }),
  }), { id: source.id, name: failingName });
  const importUrl = url => new URL(url).pathname.endsWith(`/api/os/workspaces/imports/legacy/${source.id}`);
  let injectedFailure = false;
  forceDue = true;
  await page.route(importUrl, route => {
    if (route.request().method() !== 'POST' || injectedFailure) return route.continue();
    injectedFailure = true;
    return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ detail: 'Synthetic refresh outage' }) });
  });
  const failureReportPromise = page.waitForResponse(response => response.url().includes(`/api/os/workspaces/imports/legacy/${source.id}/auto-sync/failure`) && response.request().method() === 'PUT', { timeout: 100000 });
  const failedRefresh = page.waitForResponse(response => response.url().includes(`/api/os/workspaces/imports/legacy/${source.id}`) && response.request().method() === 'POST', { timeout: 100000 });
  assert.equal((await failedRefresh).status(), 503, 'the scheduled failure fixture should reach the refresh request');
  assert.equal(injectedFailure, true, 'the browser should intercept the specific Workspace refresh request');
  const failureReport = await failureReportPromise;
  assert.equal(failureReport.status(), 200, `the authenticated API should persist a fixed failure status: ${await failureReport.text()}`);
  const persistedFailure = await page.evaluate(async id => {
    const result = await window.vishnuChatBridge.api('/os/workspaces/imports/legacy');
    const workspace = (result.workspaces || []).find(item => item.id === id);
    return workspace && { imported: workspace.imported, error: workspace.auto_sync_last_error };
  }, source.id);
  console.log('Persisted refresh failure fixture:', JSON.stringify(persistedFailure));
  assert.deepEqual(persistedFailure, { imported: true, error: 'refresh_failed' });
  forceDue = false;
  await library.getByText('Automatic refresh failed. Use Refresh from source to try again.').waitFor();

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 20000 });
  await page.evaluate(() => window.vishnuOsWorkspaces.open());
  const reloadedLibrary = page.locator('#vishnuOs1620');
  await reloadedLibrary.getByRole('heading', { name: 'Workspaces', exact: true }).waitFor();
  await reloadedLibrary.getByRole('button', { name: 'Bring in existing Workspaces' }).click();
  await reloadedLibrary.getByText('Automatic refresh failed. Use Refresh from source to try again.').waitFor();

  const retryButton = reloadedLibrary.locator(`[data-vos="import-legacy:${source.id}"]`);
  const pauseButton = reloadedLibrary.locator(`[data-vos="auto-sync:${source.id}"]`);
  assert.equal(await retryButton.isEnabled(), true, 'the source refresh action should remain enabled after a scheduled failure');
  const [retryBounds, pauseBounds] = await Promise.all([retryButton.boundingBox(), pauseButton.boundingBox()]);
  assert.ok(retryBounds && pauseBounds, 'phone refresh and pause controls should both have visible touch targets');
  assert.ok(retryBounds.y + retryBounds.height <= pauseBounds.y || pauseBounds.y + pauseBounds.height <= retryBounds.y,
    'phone refresh and pause touch targets must not overlap');
  const retryRequests = [];
  page.on('request', request => { if (request.url().includes(`/imports/legacy/${source.id}`)) retryRequests.push(`${request.method()} ${request.url()}`); });
  const manualRecovery = page.waitForResponse(response => response.url().includes(`/api/os/workspaces/imports/legacy/${source.id}`) && response.request().method() === 'POST', { timeout: 10000 }).catch(() => null);
  await retryButton.click();
  const recoveredResponse = await manualRecovery;
  if (!recoveredResponse) console.log('Manual retry diagnostic:', JSON.stringify({ requests: retryRequests, button: await retryButton.evaluate(element => element.outerHTML) }));
  assert.ok(recoveredResponse, 'manual retry should issue the refresh request');
  assert.equal(recoveredResponse.status(), 200, 'manual retry should recover after the temporary source failure');
  await reloadedLibrary.getByText('Workspace refresh checked the source.').waitFor();
  assert.equal(await reloadedLibrary.getByText('Automatic refresh failed. Use Refresh from source to try again.').count(), 0,
    'a successful manual refresh should clear the persisted error status');

  const disabledResponse = page.waitForResponse(response => response.url().includes(`/api/os/workspaces/imports/legacy/${source.id}/auto-sync`) && response.request().method() === 'PUT');
  await reloadedLibrary.locator(`[data-vos="auto-sync:${source.id}"]`).click();
  assert.equal((await disabledResponse).status(), 200);
  assert.equal(await library.locator(`[data-vos="auto-sync:${source.id}"]`).getAttribute('aria-pressed'), 'false');
  const due = await page.evaluate(async () => window.vishnuChatBridge.api('/os/workspaces/imports/legacy/auto-sync/due'));
  assert.deepEqual(due.workspace_ids, [], 'disabling refresh must stop future background runs');
  assert.deepEqual(errors, [], 'Workspace auto-refresh should not raise browser errors');
  console.log('Workspace auto-refresh passed: default-off, visible opt-in, scheduled conflict-safe refresh, phone control, persisted failure and manual recovery, and disable.');
} finally {
  await context?.close();
  await browser.close();
}
