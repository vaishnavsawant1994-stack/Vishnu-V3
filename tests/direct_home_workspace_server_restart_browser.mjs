import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

assert.equal(process.platform, 'win32', 'This process-tree test uses the Windows local development launcher.');
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const AxeBuilder = require('@axe-core/playwright').default;
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const launcher = path.join(repoRoot, 'scripts', 'start_web_dev.ps1');
const powershell = process.env.POWERSHELL_EXE || 'pwsh.exe';
const dataDirectory = await mkdtemp(path.join(os.tmpdir(), 'vishnu-direct-home-workspace-restart-'));
let server = null;
let serverOutput = '';
let browser = null;
let context = null;

async function freeLoopbackPort() {
  const listener = net.createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const port = listener.address().port;
  await new Promise((resolve, reject) => listener.close(error => error ? reject(error) : resolve()));
  return port;
}

function startServer(port) {
  const child = spawn(powershell, [
    '-NoProfile', '-File', launcher, '-DirectHome', '-Port', String(port), '-DataDirectory', dataDirectory,
  ], { cwd: repoRoot, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.setEncoding('utf8').on('data', chunk => { serverOutput = (serverOutput + chunk).slice(-8000); });
  child.stderr.setEncoding('utf8').on('data', chunk => { serverOutput = (serverOutput + chunk).slice(-8000); });
  child.on('error', error => { serverOutput = (serverOutput + `\n${error.message}`).slice(-8000); });
  return child;
}

async function waitForServer(base, child, ready) {
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Direct Home launcher exited (${child.exitCode}). ${serverOutput}`);
    try {
      const response = await fetch(`${base}/web/`, { signal: AbortSignal.timeout(1500) });
      if (ready && response.status === 200) return;
    } catch {
      if (!ready) return;
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error(`${ready ? 'Local runtime did not start' : 'Local runtime did not stop'} in time. ${serverOutput}`);
}

async function stopServer(child) {
  if (!child?.pid) return;
  try { execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); }
  catch { /* The process may already have exited. */ }
  if (child.exitCode === null) {
    await Promise.race([once(child, 'exit'), new Promise(resolve => setTimeout(resolve, 5000))]);
  }
}

try {
  const port = await freeLoopbackPort();
  const base = `http://127.0.0.1:${port}`;
  server = startServer(port);
  await waitForServer(base, server, true);

  browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
  context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'allow' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${base}/iphone/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 20000 });
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    if (!registration.active) throw new Error('The installable Vishnu shell service worker did not activate.');
  });
  if (!await page.evaluate(() => Boolean(navigator.serviceWorker.controller))) {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 20000 });
  }
  assert.equal(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)), true,
    'the installable /iphone/ Home route must be controlled by the Vishnu service worker before outage testing');
  await page.waitForFunction(() => sessionStorage.getItem('vishnuDirectHomeValidatedLocal') === '1', { timeout: 15000 });
  assert.equal(await page.evaluate(() => sessionStorage.getItem('vishnuDirectHomeValidatedLocal')), '1',
    'the PWA may remember local Direct Home presentation only after its live local status check');
  assert.equal(await page.evaluate(async () => Boolean(await caches.match(new URL('/web/', location.origin).href))), true,
    'the installed Home shell must be cached before stopping the real server');
  const workspace = await page.evaluate(async name => {
    const result = await window.vishnuChatBridge.api('/os/workspaces', {
      method: 'POST', body: JSON.stringify({ name, description: 'Persistence across a local server restart.', template_id: 'research' }),
    });
    if (!result.workspace?.id) throw new Error('Canonical Workspace creation returned no id.');
    return result.workspace;
  }, `Restart persistence ${Date.now()}`);
  await page.evaluate(({ id }) => window.vishnuOsWorkspaces.openWorkspace(id, 'settings'), { id: workspace.id });
  const library = page.locator('#vishnuOs1620');
  await library.locator('#vosWorkspaceProfileForm').waitFor();
  const offlineName = `${workspace.name} · offline edit`;
  await library.locator('#vosWorkspaceName').fill(offlineName);
  await library.locator('#vosWorkspaceDescription').fill('Saved locally while Vishnu was unavailable.');

  await stopServer(server);
  server = null;
  await waitForServer(base, { exitCode: null }, false);
  assert.equal(await page.evaluate(() => navigator.onLine), true, 'stopping the local server must not mark the browser network offline');
  await library.locator('#vosWorkspaceModulesForm [data-vos-module-setting="work"]').uncheck();
  await library.locator('#vosWorkspaceModulesForm button[type="submit"]').click();
  await library.locator('#vosWorkspaceModulesForm [role="status"]').getByText('Offline Workspace sections saved on this device.').waitFor();
  assert.equal(await page.evaluate(async id => {
    const result = await window.vishnuChatBridge.api('/os/workspaces/' + encodeURIComponent(id)).catch(() => null);
    return result?.workspace?.enabled_modules?.includes('work') ?? null;
  }, workspace.id), null, 'section choices must remain local while the real server is stopped');
  await library.locator('#vosWorkspaceName').fill(offlineName);
  await library.locator('#vosWorkspaceDescription').fill('Saved locally while Vishnu was unavailable.');
  await library.locator('#vosWorkspaceProfileForm button[type="submit"]').click();
  await library.getByRole('status').getByText('Your edits are saved on this device and have not been sent.', { exact: false }).waitFor();
  assert.equal(await page.evaluate(async id => {
    const status = await window.vishnuChatBridge.api('/os/workspaces/' + encodeURIComponent(id)).catch(() => null);
    return status?.workspace?.name || null;
  }, workspace.id), null, 'an offline edit must not be sent or applied to canonical Workspace data');

  await page.evaluate(() => window.vishnuOsWorkspaces.open());
  const unavailable = library.getByRole('alert').filter({ hasText: 'The Vishnu server is unavailable.' });
  await unavailable.waitFor({ timeout: 10000 });
  assert.equal(await unavailable.getByRole('button', { name: 'Try again' }).isVisible(), true);
  // The local server maps the installed /iphone/ entry to /web/. Reload that
  // actual controlled route, and wait for the app shell below rather than DCL.
  await page.reload({ waitUntil: 'commit', timeout: 15000 });
  await page.waitForFunction(() => Boolean(window.vishnuOsWorkspaces) && document.querySelector('#devicePill')?.textContent === 'Reconnecting', { timeout: 15000 });
  await page.waitForFunction(() => document.querySelector('#voiceAlert')?.textContent.includes('Personal AI is reconnecting.'), { timeout: 15000 });
  const disconnectedSession=await page.evaluate(()=>({
    pill:document.querySelector('#devicePill')?.textContent||'',
    enrollClasses:document.querySelector('#enrollPanel')?.className||'missing',
    bodyClasses:document.body.className,
    controlled:Boolean(navigator.serviceWorker.controller),
    errors:[...document.querySelectorAll('[role="alert"]')].map(node=>node.textContent.trim()).filter(Boolean).slice(0,5),
  }));
  assert.equal(disconnectedSession.enrollClasses.split(/\s+/).includes('hidden'), true,
    'the cached app must not replace the disconnected session with onboarding or login: '+JSON.stringify(disconnectedSession)+'; page errors: '+JSON.stringify(errors));
  assert.equal(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)), true,
    'the cached Home shell must survive a full reload with the local server stopped');
  assert.equal(await page.evaluate(async () => Boolean(await caches.match('/web/api/os/workspaces'))), false,
    'canonical owner Workspace API data must never be cached by the service worker');
  assert.equal(await page.evaluate(async () => Boolean(await caches.match('/iphone/api/os/workspaces'))), false,
    'canonical owner Workspace API data must never be cached under the legacy PWA prefix either');
  await page.evaluate(() => window.vishnuOsWorkspaces.open());
  await library.getByRole('heading', { name: 'Workspaces', exact: true }).waitFor();
  const afterReloadUnavailable = library.getByRole('alert').filter({ hasText: 'The Vishnu server is unavailable.' });
  await afterReloadUnavailable.waitFor({ timeout: 10000 });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the outage state should fit a phone viewport');
  const accessibility = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  assert.deepEqual(accessibility.violations, [], 'the phone outage state should have no WCAG 2.1 A/AA violations');

  server = startServer(port);
  await waitForServer(base, server, true);
  const recovered = page.waitForResponse(response =>
    new URL(response.url()).pathname.endsWith('/api/os/workspaces') && response.request().method() === 'GET',
  { timeout: 15000 });
  await afterReloadUnavailable.getByRole('button', { name: 'Try again' }).click();
  assert.equal((await recovered).status(), 200, 'the visible retry should reach the restarted local runtime');
  await unavailable.waitFor({ state: 'detached' });
  await library.getByRole('button', { name: /Restart persistence/ }).waitFor();
  await library.locator(`[data-vos="open:${workspace.id}"]`).first().click();
  await library.locator('.vos-tabs [data-vos="settings"]').click();
  await library.locator('#vosWorkspaceModulesForm [role="status"]').getByText('Offline Workspace sections saved on this device.').waitFor();
  const workSection = library.locator('#vosWorkspaceModulesForm [data-vos-module-setting="work"]');
  assert.equal(await workSection.isChecked(), true, 'recovering the section draft must retain the canonical selection until explicit review');
  assert.equal(await page.evaluate(async id => {
    const result = await window.vishnuChatBridge.api('/os/workspaces/' + encodeURIComponent(id));
    return result.workspace.enabled_modules.includes('work');
  }, workspace.id), true, 'the real canonical Workspace sections remain unchanged until owner review and save');
  await library.locator('#vosWorkspaceModulesForm [data-vos="apply-sections-draft"]').click();
  await page.waitForFunction(()=>document.querySelector('#vosWorkspaceModulesForm [data-vos-module-setting="work"]')?.checked===false,{timeout:10000});
  assert.equal(await workSection.isChecked(), false, 'the owner review action applies the saved local section choices to the form');
  await library.locator('#vosWorkspaceModulesForm button[type="submit"]').click();
  await library.getByRole('status').getByText('Workspace sections saved.', { exact: true }).waitFor();
  assert.equal(await page.evaluate(async id => {
    const result = await window.vishnuChatBridge.api('/os/workspaces/' + encodeURIComponent(id));
    return result.workspace.enabled_modules.includes('work');
  }, workspace.id), false, 'canonical section choices change only after the reviewed save');
  await library.locator('[data-vos="workspace-list"]').click();
  await page.evaluate(async id => {
    const latest = await window.vishnuChatBridge.api('/os/workspaces/' + encodeURIComponent(id));
    const changed = await window.vishnuChatBridge.api('/os/workspaces/' + encodeURIComponent(id), {
      method: 'PATCH', body: JSON.stringify({ name: 'Canonical edit made during outage',
        description: 'Keep this newer server version until the owner reviews the local draft.',
        expected_updated_at: latest.workspace.updated_at }),
    });
    if (changed.workspace.name !== 'Canonical edit made during outage') throw new Error('The concurrent canonical edit was not saved.');
  }, workspace.id);
  await library.locator(`[data-vos="open:${workspace.id}"]`).first().click();
  await library.locator('.vos-tabs [data-vos="settings"]').click();
  await library.locator('#vosWorkspaceProfileForm').waitFor();
  await library.getByRole('alert').getByText('This saved offline draft is based on an older Workspace version.').waitFor();
  assert.equal(await library.locator('#vosWorkspaceName').inputValue(), 'Canonical edit made during outage',
    'a stale local draft must not replace the latest canonical profile when restored');
  await library.locator('#vosWorkspaceProfileForm details summary').click();
  await library.locator('#vosWorkspaceProfileForm details').getByText(offlineName, { exact: true }).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the Workspace conflict state should fit a phone viewport');
  const conflictAccessibility = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  assert.deepEqual(conflictAccessibility.violations, [], 'the phone Workspace conflict state should have no WCAG 2.1 A/AA violations');
  await library.getByRole('button', { name: 'Apply draft to latest Workspace' }).click();
  await page.waitForFunction(expected => document.querySelector('#vosWorkspaceName')?.value === expected, offlineName, { timeout: 10000 });
  assert.equal(await library.locator('#vosWorkspaceName').inputValue(), offlineName,
    'applying a stale draft requires an explicit owner action and then allows review');
  await library.locator('#vosWorkspaceProfileForm button[type="submit"]').click();
  await library.getByRole('status').getByText('Workspace profile saved.', { exact: true }).waitFor();
  const saved = await page.evaluate(async id => window.vishnuChatBridge.api('/os/workspaces/' + encodeURIComponent(id)), workspace.id);
  assert.equal(saved.workspace.name, offlineName, 'the owner must explicitly save the restored draft before canonical data changes');
  assert.equal(saved.workspace.description, 'Saved locally while Vishnu was unavailable.');

  // A new Workspace setup is recoverable, but must not create canonical data
  // until the owner reviews the restored fields and submits them.
  await library.locator('[data-vos="workspace-list"]').click();
  await library.locator('[data-vos="create"]').first().click();
  const createForm=library.locator('#vosWorkspaceForm');
  await createForm.waitFor();
  await library.locator('[data-vos="template:research"]').click();
  const createIdea='A private research space for local-first robotics notes.';
  await library.locator('[data-vos-input="description-ai"]').fill(createIdea);
  const createName=`Offline create draft ${Date.now()}`;
  await createForm.locator('[name="name"]').fill(createName);
  await createForm.locator('[name="description"]').fill('Keep this reviewed setup local until the server returns.');
  const coverBytes=await page.evaluate(async()=>{
    const canvas=document.createElement('canvas');canvas.width=2;canvas.height=2;
    const context=canvas.getContext('2d');context.fillStyle='#4267d5';context.fillRect(0,0,2,2);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  await createForm.locator('[data-vos-cover="pending"]').setInputFiles({name:'offline-cover.png',mimeType:'image/png',buffer:Buffer.from(coverBytes)});
  await createForm.getByText('offline-cover.png selected and saved on this device.',{exact:true}).waitFor();
  await page.waitForFunction(async name => {
    const scope=sessionStorage.getItem('vishnu-os-workspace-draft-scope');if(!scope)return false;
    const db=await new Promise((resolve,reject)=>{const request=indexedDB.open('vishnu-os-workspace-drafts-v1',1);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)});
    const draft=await new Promise((resolve,reject)=>{const request=db.transaction('profileDrafts','readonly').objectStore('profileDrafts').get(scope+':create-workspace');request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)});
    db.close();return draft?.kind==='workspace-create'&&draft.name===name&&draft.cover?.name==='offline-cover.png'&&draft.cover?.file instanceof Blob&&draft.cover.file.size>0&&!draft.cover_reselection_required;
  },createName,{timeout:10000});
  await stopServer(server);server=null;await waitForServer(base,{exitCode:null},false);
  await createForm.getByRole('button',{name:/Accept setup & create Workspace/}).click();
  await library.getByRole('alert').getByText('Your setup is saved on this device; reconnect, reopen Create a Workspace, review it, then submit.',{exact:false}).waitFor();
  await page.reload({waitUntil:'commit',timeout:15000});
  await page.waitForFunction(()=>Boolean(window.vishnuOsWorkspaces)&&document.querySelector('#devicePill')?.textContent==='Reconnecting',{timeout:15000});
  await page.waitForFunction(()=>document.querySelector('#voiceAlert')?.textContent.includes('Personal AI is reconnecting.'),{timeout:15000});
  await page.evaluate(()=>window.vishnuOsWorkspaces.open());
  await library.waitFor({state:'visible'});
  await library.locator('[data-vos="create"]').first().click();
  const restoredForm=library.locator('#vosWorkspaceForm');
  await restoredForm.waitFor();
  await restoredForm.getByRole('button',{name:'Review saved setup'}).waitFor();
  assert.equal(await restoredForm.locator('[name="name"]').inputValue(),'','saved setup values must not apply before owner review');
  assert.equal(await library.locator('[data-vos-input="description-ai"]').inputValue(),'','saved idea must not apply before owner review');
  const createDraftAccessibility=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
  assert.deepEqual(createDraftAccessibility.violations,[],'the phone saved-create review state should pass WCAG 2.1 A/AA');
  server=startServer(port);await waitForServer(base,server,true);
  const existsBeforeReview=await page.evaluate(async name=>(await window.vishnuChatBridge.api('/os/workspaces')).workspaces.some(item=>item.name===name),createName);
  assert.equal(existsBeforeReview,false,'a local draft must not create a Workspace before explicit review and submission');
  await restoredForm.getByRole('button',{name:'Review saved setup'}).click();
  assert.equal(await restoredForm.locator('[name="name"]').inputValue(),createName,'review should restore the exact saved name');
  assert.equal(await library.locator('[data-vos-input="description-ai"]').inputValue(),createIdea,'review should restore the exact Workspace idea prompt');
  await restoredForm.getByText('offline-cover.png restored and ready to upload',{exact:true}).waitFor();
  assert.equal(await library.locator('[data-vos-module-create="knowledge"]').isChecked(),true,'review should restore the selected Research template sections');
  await restoredForm.getByRole('button',{name:/Accept setup & create Workspace/}).click();
  await library.getByRole('heading',{name:createName,exact:true}).waitFor({timeout:20000});
  const createCount=await page.evaluate(async name=>(await window.vishnuChatBridge.api('/os/workspaces')).workspaces.filter(item=>item.name===name).length,createName);
  assert.equal(createCount,1,'reviewed submission should create exactly one canonical Workspace');
  const createdWithCover=await page.evaluate(async name=>{
    const row=(await window.vishnuChatBridge.api('/os/workspaces')).workspaces.find(item=>item.name===name);
    if(!row)return null;
    const response=await fetch('/iphone/api/os/workspaces/'+encodeURIComponent(row.id)+'/cover',{credentials:'same-origin'});
    return {cover:row.cover,ok:response.ok,type:response.headers.get('content-type'),bytes:(await response.arrayBuffer()).byteLength};
  },createName);
  assert.equal(createdWithCover?.cover,'.png','the restored cover must be saved to the canonical Workspace');
  assert.equal(createdWithCover?.ok,true,'the canonical cover endpoint should return the uploaded image');
  assert.equal(createdWithCover?.type,'image/png');
  assert.ok(createdWithCover.bytes>0);
  const createdWorkspace=await page.evaluate(async name=>(await window.vishnuChatBridge.api('/os/workspaces')).workspaces.find(item=>item.name===name),createName);
  await library.locator('[data-vos="workspace-list"]').click();
  const removeCover=library.locator(`[data-vos="clear-cover:${createdWorkspace.id}"]`).first();
  await removeCover.waitFor();
  const removeCoverResponse=page.waitForResponse(response=>new URL(response.url()).pathname.endsWith(`/api/os/workspaces/${encodeURIComponent(createdWorkspace.id)}/cover`)&&response.request().method()==='DELETE');
  await removeCover.click();
  assert.equal((await removeCoverResponse).status(),200,'the visible Remove cover action must reach the canonical API');
  await removeCover.waitFor({state:'detached'});
  const removedCover=await page.evaluate(async id=>{
    const row=(await window.vishnuChatBridge.api('/os/workspaces')).workspaces.find(item=>item.id===id);
    const response=await fetch('/iphone/api/os/workspaces/'+encodeURIComponent(id)+'/cover',{credentials:'same-origin'});
    return {cover:row?.cover||'',status:response.status};
  },createdWorkspace.id);
  assert.equal(removedCover.cover,'','Remove cover must clear the canonical Workspace metadata');
  assert.equal(removedCover.status,404,'removed cover bytes must no longer be served');
  const restoreCoverInput=library.locator(`[data-vos-cover="workspace:${createdWorkspace.id}"]`).first();
  const restoreCoverResponse=page.waitForResponse(response=>new URL(response.url()).pathname.endsWith(`/api/os/workspaces/${encodeURIComponent(createdWorkspace.id)}/cover`)&&response.request().method()==='PUT');
  await restoreCoverInput.setInputFiles({name:'remove-retry.png',mimeType:'image/png',buffer:Buffer.from(coverBytes)});
  assert.equal((await restoreCoverResponse).status(),200,'the canonical cover must be present before testing offline removal');
  const removeOfflineCover=library.locator(`[data-vos="clear-cover:${createdWorkspace.id}"]`).first();
  await removeOfflineCover.waitFor();
  await stopServer(server);server=null;await waitForServer(base,{exitCode:null},false);
  await removeOfflineCover.click();
  await library.getByRole('alert').filter({hasText:'Cover removal saved on this device. The canonical cover remains until you reconnect and retry.'}).waitFor();
  const removalDraftAccessibility=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
  assert.deepEqual(removalDraftAccessibility.violations,[],'the saved offline cover-removal state must pass WCAG 2.1 A/AA at phone width');
  const pendingCoverRemoval=await page.evaluate(async ({scope,id})=>{
    const db=await new Promise((resolve,reject)=>{const request=indexedDB.open('vishnu-os-workspace-drafts-v1',1);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)});
    const draft=await new Promise((resolve,reject)=>{const request=db.transaction('profileDrafts','readonly').objectStore('profileDrafts').get(scope+':cover-upload:'+id);request.onsuccess=()=>resolve(request.result||null);request.onerror=()=>reject(request.error)});db.close();return draft;
  },{scope:await page.evaluate(()=>sessionStorage.getItem('vishnu-os-workspace-draft-scope')),id:createdWorkspace.id});
  assert.equal(pendingCoverRemoval?.kind,'workspace-cover-remove','an outage removal must be durably stored as an owner-scoped local action');
  assert.equal(pendingCoverRemoval.workspace_id,createdWorkspace.id);
  await page.reload({waitUntil:'commit',timeout:15000});
  await page.waitForFunction(()=>document.querySelector('#devicePill')?.textContent==='Reconnecting',{timeout:15000});
  server=startServer(port);await waitForServer(base,server,true);
  await page.evaluate(()=>window.vishnuOsWorkspaces.open());
  await library.waitFor({state:'visible'});
  const retryRemoval=library.locator(`[data-vos="retry-cover:${createdWorkspace.id}"]`).first();
  await retryRemoval.waitFor();
  const beforeRemovalReview=await page.evaluate(async id=>{
    const row=(await window.vishnuChatBridge.api('/os/workspaces')).workspaces.find(item=>item.id===id);
    const response=await fetch('/iphone/api/os/workspaces/'+encodeURIComponent(id)+'/cover',{credentials:'same-origin'});
    return {cover:row?.cover,ok:response.ok};
  },createdWorkspace.id);
  assert.equal(beforeRemovalReview.cover,'.png','the canonical cover must remain unchanged until the owner reviews the offline removal');
  assert.equal(beforeRemovalReview.ok,true);
  const retryRemovalResponse=page.waitForResponse(response=>new URL(response.url()).pathname.endsWith(`/api/os/workspaces/${encodeURIComponent(createdWorkspace.id)}/cover`)&&response.request().method()==='DELETE');
  await retryRemoval.click();
  assert.equal((await retryRemovalResponse).status(),200,'explicit retry must remove the canonical cover');
  const removedAfterRetry=await page.evaluate(async id=>{
    const row=(await window.vishnuChatBridge.api('/os/workspaces')).workspaces.find(item=>item.id===id);
    const response=await fetch('/iphone/api/os/workspaces/'+encodeURIComponent(id)+'/cover',{credentials:'same-origin'});
    return {cover:row?.cover||'',status:response.status};
  },createdWorkspace.id);
  assert.equal(removedAfterRetry.cover,'');
  assert.equal(removedAfterRetry.status,404);
  const removalDraftCleared=await page.evaluate(async ({scope,id})=>{
    const db=await new Promise((resolve,reject)=>{const request=indexedDB.open('vishnu-os-workspace-drafts-v1',1);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)});
    const draft=await new Promise((resolve,reject)=>{const request=db.transaction('profileDrafts','readonly').objectStore('profileDrafts').get(scope+':cover-upload:'+id);request.onsuccess=()=>resolve(request.result||null);request.onerror=()=>reject(request.error)});db.close();return draft;
  },{scope:await page.evaluate(()=>sessionStorage.getItem('vishnu-os-workspace-draft-scope')),id:createdWorkspace.id});
  assert.equal(removalDraftCleared,null,'successful removal retry must clear the local-only draft');
  await page.evaluate(async ({id,base64})=>window.vishnuChatBridge.api('/os/workspaces/'+encodeURIComponent(id)+'/cover',{
    method:'PUT',body:JSON.stringify({media_type:'image/png',data_base64:base64}),
  }),{id:createdWorkspace.id,base64:Buffer.from(coverBytes).toString('base64')});
  await page.evaluate(()=>window.vishnuOsWorkspaces.open());
  await library.locator(`[data-vos="clear-cover:${createdWorkspace.id}"]`).first().waitFor();
  await stopServer(server);server=null;await waitForServer(base,{exitCode:null},false);
  await library.locator(`[data-vos="clear-cover:${createdWorkspace.id}"]`).first().click();
  await library.getByRole('alert').filter({hasText:'Cover removal saved on this device. The canonical cover remains until you reconnect and retry.'}).waitFor();
  const discardRemoval=library.locator(`[data-vos="discard-cover:${createdWorkspace.id}"]`).first();
  await discardRemoval.waitFor();await discardRemoval.click();await discardRemoval.waitFor({state:'detached'});
  const discardedRemovalDraft=await page.evaluate(async ({scope,id})=>{
    const db=await new Promise((resolve,reject)=>{const request=indexedDB.open('vishnu-os-workspace-drafts-v1',1);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)});
    const draft=await new Promise((resolve,reject)=>{const request=db.transaction('profileDrafts','readonly').objectStore('profileDrafts').get(scope+':cover-upload:'+id);request.onsuccess=()=>resolve(request.result||null);request.onerror=()=>reject(request.error)});db.close();return draft;
  },{scope:await page.evaluate(()=>sessionStorage.getItem('vishnu-os-workspace-draft-scope')),id:createdWorkspace.id});
  assert.equal(discardedRemovalDraft,null,'discard must clear only the pending local cover-removal action');
  server=startServer(port);await waitForServer(base,server,true);
  const canonicalAfterDiscard=await page.evaluate(async id=>{
    const row=(await window.vishnuChatBridge.api('/os/workspaces')).workspaces.find(item=>item.id===id);
    const response=await fetch('/iphone/api/os/workspaces/'+encodeURIComponent(id)+'/cover',{credentials:'same-origin'});
    return {cover:row?.cover,ok:response.ok,type:response.headers.get('content-type'),bytes:(await response.arrayBuffer()).byteLength};
  },createdWorkspace.id);
  assert.equal(canonicalAfterDiscard.cover,'.png','discard must preserve the previously accepted canonical cover');
  assert.equal(canonicalAfterDiscard.ok,true);assert.equal(canonicalAfterDiscard.type,'image/png');assert.ok(canonicalAfterDiscard.bytes>0);
  const chooseExistingCover=library.locator(`[data-vos-cover="workspace:${workspace.id}"]`).first();
  await stopServer(server);server=null;await waitForServer(base,{exitCode:null},false);
  await chooseExistingCover.setInputFiles({name:'retry-cover.png',mimeType:'image/png',buffer:Buffer.from(coverBytes)});
  await library.locator(`[data-vos="retry-cover:${workspace.id}"]`).waitFor();
  const savedCoverRetry=await page.evaluate(async ({scope,id})=>{
    const db=await new Promise((resolve,reject)=>{const request=indexedDB.open('vishnu-os-workspace-drafts-v1',1);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)});
    const draft=await new Promise((resolve,reject)=>{const request=db.transaction('profileDrafts','readonly').objectStore('profileDrafts').get(scope+':cover-upload:'+id);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)});db.close();return {kind:draft?.kind,name:draft?.name,isBlob:draft?.file instanceof Blob,size:draft?.file?.size||0};
  },{scope:await page.evaluate(()=>sessionStorage.getItem('vishnu-os-workspace-draft-scope')),id:workspace.id});
  assert.equal(savedCoverRetry?.kind,'workspace-cover-upload','an offline replacement must be durably saved as a scoped cover operation');
  assert.equal(savedCoverRetry?.name,'retry-cover.png');
  assert.ok(savedCoverRetry?.isBlob&&savedCoverRetry.size>0);
  await page.reload({waitUntil:'commit',timeout:15000});
  await page.waitForFunction(()=>Boolean(window.vishnuOsWorkspaces)&&document.querySelector('#devicePill')?.textContent==='Reconnecting',{timeout:15000});
  server=startServer(port);await waitForServer(base,server,true);
  await page.evaluate(()=>window.vishnuOsWorkspaces.open());
  await library.waitFor({state:'visible'});
  const retryCover=library.locator(`[data-vos="retry-cover:${workspace.id}"]`).first();await retryCover.waitFor();
  const retryCoverResponse=page.waitForResponse(response=>new URL(response.url()).pathname.endsWith(`/api/os/workspaces/${encodeURIComponent(workspace.id)}/cover`)&&response.request().method()==='PUT');
  await retryCover.click();
  assert.equal((await retryCoverResponse).status(),200,'reviewed retry must upload the saved image through the canonical API');
  const recoveredCover=await page.evaluate(async id=>{
    const workspace=(await window.vishnuChatBridge.api('/os/workspaces')).workspaces.find(item=>item.id===id);
    const response=await fetch('/iphone/api/os/workspaces/'+encodeURIComponent(id)+'/cover',{credentials:'same-origin'});
    return {cover:workspace?.cover,ok:response.ok,type:response.headers.get('content-type'),bytes:(await response.arrayBuffer()).byteLength};
  },workspace.id);
  assert.equal(recoveredCover.cover,'.png');assert.equal(recoveredCover.ok,true);assert.equal(recoveredCover.type,'image/png');assert.ok(recoveredCover.bytes>0);
  const removedRetry=await page.evaluate(async ({scope,id})=>{
    const db=await new Promise((resolve,reject)=>{const request=indexedDB.open('vishnu-os-workspace-drafts-v1',1);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)});
    const draft=await new Promise((resolve,reject)=>{const request=db.transaction('profileDrafts','readonly').objectStore('profileDrafts').get(scope+':cover-upload:'+id);request.onsuccess=()=>resolve(request.result||null);request.onerror=()=>reject(request.error)});db.close();return draft;
  },{scope:await page.evaluate(()=>sessionStorage.getItem('vishnu-os-workspace-draft-scope')),id:workspace.id});
  assert.equal(removedRetry,null,'successful retry must remove the local-only draft');
  await stopServer(server);server=null;await waitForServer(base,{exitCode:null},false);
  await library.locator(`[data-vos-cover="workspace:${workspace.id}"]`).first().setInputFiles({name:'discard-cover.png',mimeType:'image/png',buffer:Buffer.from(coverBytes)});
  const discardCover=library.locator(`[data-vos="discard-cover:${workspace.id}"]`).first();await discardCover.waitFor();
  await discardCover.click();await discardCover.waitFor({state:'detached'});
  const discardedCoverDraft=await page.evaluate(async ({scope,id})=>{
    const db=await new Promise((resolve,reject)=>{const request=indexedDB.open('vishnu-os-workspace-drafts-v1',1);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)});
    const draft=await new Promise((resolve,reject)=>{const request=db.transaction('profileDrafts','readonly').objectStore('profileDrafts').get(scope+':cover-upload:'+id);request.onsuccess=()=>resolve(request.result||null);request.onerror=()=>reject(request.error)});db.close();return draft;
  },{scope:await page.evaluate(()=>sessionStorage.getItem('vishnu-os-workspace-draft-scope')),id:workspace.id});
  assert.equal(discardedCoverDraft,null,'Discard selected cover must remove only the local pending draft');
  server=startServer(port);await waitForServer(base,server,true);
  const savedCoverAfterDiscard=await page.evaluate(async id=>{
    const row=(await window.vishnuChatBridge.api('/os/workspaces')).workspaces.find(item=>item.id===id);
    const response=await fetch('/iphone/api/os/workspaces/'+encodeURIComponent(id)+'/cover',{credentials:'same-origin'});
    return {cover:row?.cover,ok:response.ok,type:response.headers.get('content-type'),bytes:(await response.arrayBuffer()).byteLength};
  },workspace.id);
  assert.equal(savedCoverAfterDiscard.cover,'.png','discard must preserve the previously saved Workspace cover');
  assert.equal(savedCoverAfterDiscard.ok,true);assert.equal(savedCoverAfterDiscard.type,'image/png');assert.ok(savedCoverAfterDiscard.bytes>0);
  const project=await page.evaluate(async name=>{
    const response=await fetch('/iphone/api/projects',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({name,goal:'Verify explicit offline Workspace link recovery.'})});
    const data=await response.json();if(!response.ok)throw new Error(data.detail?.message||data.detail||`Project create failed (${response.status})`);return data.project;
  },`Offline link source ${Date.now()}`);
  await page.evaluate(({id})=>window.vishnuOsWorkspaces.openWorkspace(id,'overview'),{id:workspace.id});
  await library.locator('[data-vos="link-project"]').first().click();
  const projectChoice=library.locator(`[data-vos="link-project-id:${project.id}"]`);
  await projectChoice.waitFor();
  await stopServer(server);server=null;await waitForServer(base,{exitCode:null},false);
  await projectChoice.click();
  await library.getByText('Workspace link changes saved on this device',{exact:true}).waitFor();
  const savedLinkDraft=await page.evaluate(async ({scope,id})=>{
    const db=await new Promise((resolve,reject)=>{const request=indexedDB.open('vishnu-os-workspace-drafts-v1',1);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)});
    const draft=await new Promise((resolve,reject)=>{const request=db.transaction('profileDrafts','readonly').objectStore('profileDrafts').get(scope+':links:'+id);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)});db.close();return draft;
  },{scope:await page.evaluate(()=>sessionStorage.getItem('vishnu-os-workspace-draft-scope')),id:workspace.id});
  assert.equal(savedLinkDraft?.operations?.[0]?.resource_id,project.id,'the offline link operation must be durably scoped to the current Workspace');
  await page.reload({waitUntil:'commit',timeout:15000});
  await page.waitForFunction(()=>document.querySelector('#devicePill')?.textContent==='Reconnecting',{timeout:15000});
  server=startServer(port);await waitForServer(base,server,true);
  await page.evaluate(({id})=>window.vishnuOsWorkspaces.openWorkspace(id,'overview'),{id:workspace.id});
  await library.getByText('Workspace link changes saved on this device',{exact:true}).waitFor();
  const beforeApply=await page.evaluate(async id=>window.vishnuChatBridge.api('/os/workspaces/'+encodeURIComponent(id)),workspace.id);
  assert.equal(beforeApply.workspace.links.some(link=>link.kind==='project'&&link.resource_id===project.id),false,'the canonical Workspace must remain unchanged until link review');
  const applyLinkPromise=page.waitForResponse(response=>new URL(response.url()).pathname.endsWith(`/api/os/workspaces/${encodeURIComponent(workspace.id)}/links`)&&response.request().method()==='POST');
  await library.locator('[data-vos="apply-offline-link-draft"]').click();
  const applyLinkResponse=await applyLinkPromise;assert.equal(applyLinkResponse.status(),200,'the canonical Workspace must revalidate and accept the reviewed source');
  await library.getByText('All reviewed link changes were verified by the canonical Workspace.',{exact:true}).waitFor({timeout:10000});
  const afterApply=await page.evaluate(async id=>window.vishnuChatBridge.api('/os/workspaces/'+encodeURIComponent(id)),workspace.id);
  assert.equal(afterApply.workspace.links.filter(link=>link.kind==='project'&&link.resource_id===project.id).length,1,'the accepted offline operation must create one canonical link');
  const discardProject=await page.evaluate(async name=>{
    const response=await fetch('/iphone/api/projects',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({name,goal:'Verify Workspace-local link discard.'})});
    const data=await response.json();if(!response.ok)throw new Error(data.detail?.message||data.detail||`Project create failed (${response.status})`);return data.project;
  },`Discarded offline link ${Date.now()}`);
  await page.evaluate(({id})=>window.vishnuOsWorkspaces.openWorkspace(id,'overview'),{id:workspace.id});
  await library.locator('[data-vos="link-project"]').first().click();
  const discardChoice=library.locator(`[data-vos="link-project-id:${discardProject.id}"]`);await discardChoice.waitFor();
  const failLinkRequest=route=>route.request().method()==='POST'?route.abort():route.continue();
  await page.route('**/api/os/workspaces/*/links',failLinkRequest);
  await discardChoice.click();await library.getByText('Workspace link changes saved on this device',{exact:true}).waitFor();
  await library.locator('[data-vos="discard-offline-link-draft"]').click();
  await library.getByText('Local link changes discarded. The canonical Workspace was unchanged.',{exact:true}).waitFor();
  await page.unroute('**/api/os/workspaces/*/links',failLinkRequest);
  const discardedDraft=await page.evaluate(async ({scope,id})=>{
    const db=await new Promise((resolve,reject)=>{const request=indexedDB.open('vishnu-os-workspace-drafts-v1',1);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)});
    const draft=await new Promise((resolve,reject)=>{const request=db.transaction('profileDrafts','readonly').objectStore('profileDrafts').get(scope+':links:'+id);request.onsuccess=()=>resolve(request.result||null);request.onerror=()=>reject(request.error)});db.close();return draft;
  },{scope:await page.evaluate(()=>sessionStorage.getItem('vishnu-os-workspace-draft-scope')),id:workspace.id});
  assert.equal(discardedDraft,null,'the explicit Discard action must remove the device-local link draft');
  const unchangedAfterDiscard=await page.evaluate(async id=>window.vishnuChatBridge.api('/os/workspaces/'+encodeURIComponent(id)),workspace.id);
  assert.equal(unchangedAfterDiscard.workspace.links.some(link=>link.kind==='project'&&link.resource_id===discardProject.id),false,'discarding a local operation must not affect canonical data');
  const conversation=await page.evaluate(async title=>{
    const response=await fetch('/iphone/api/conversations',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({title})});
    const data=await response.json();if(!response.ok)throw new Error(data.detail?.message||data.detail||`Conversation create failed (${response.status})`);return data.conversation;
  },`Offline unlink source ${Date.now()}`);
  await page.evaluate(async ({workspaceId,conversationId})=>window.vishnuChatBridge.api('/os/workspaces/'+encodeURIComponent(workspaceId)+'/links',{method:'POST',body:JSON.stringify({kind:'conversation',resource_id:conversationId})}),{workspaceId:workspace.id,conversationId:conversation.id});
  await page.evaluate(({id})=>window.vishnuOsWorkspaces.openWorkspace(id,'conversations'),{id:workspace.id});
  const unlinkConversation=library.locator(`[data-vos="unlink-conversation:${conversation.id}"]`);await unlinkConversation.waitFor();
  await stopServer(server);server=null;await waitForServer(base,{exitCode:null},false);
  await unlinkConversation.click();await library.getByText('Workspace link changes saved on this device',{exact:true}).waitFor();
  server=startServer(port);await waitForServer(base,server,true);
  await page.evaluate(({id})=>window.vishnuOsWorkspaces.openWorkspace(id,'conversations'),{id:workspace.id});
  await library.getByText('Workspace link changes saved on this device',{exact:true}).waitFor();
  const beforeUnlinkApply=await page.evaluate(async id=>window.vishnuChatBridge.api('/os/workspaces/'+encodeURIComponent(id)),workspace.id);
  assert.equal(beforeUnlinkApply.workspace.links.some(link=>link.kind==='conversation'&&link.resource_id===conversation.id),true,'an offline unlink must leave the canonical Conversation link intact until review');
  const applyUnlinkPromise=page.waitForResponse(response=>new URL(response.url()).pathname.endsWith(`/api/os/workspaces/${encodeURIComponent(workspace.id)}/links/${encodeURIComponent('conversation')}/${encodeURIComponent(conversation.id)}`)&&response.request().method()==='DELETE');
  await library.locator('[data-vos="apply-offline-link-draft"]').click();
  const applyUnlinkResponse=await applyUnlinkPromise;assert.equal(applyUnlinkResponse.status(),200,'the server must revalidate the explicit unlink operation');
  const afterUnlinkApply=await page.evaluate(async id=>window.vishnuChatBridge.api('/os/workspaces/'+encodeURIComponent(id)),workspace.id);
  assert.equal(afterUnlinkApply.workspace.links.some(link=>link.kind==='conversation'&&link.resource_id===conversation.id),false,'the reviewed offline operation must remove only the canonical Workspace reference');
  await page.evaluate(()=>window.vishnuOsWorkspaces.open());
  const archiveWorkspace=library.locator('[data-vos="archive:'+workspace.id+'"]').first();await archiveWorkspace.waitFor();
  await stopServer(server);server=null;await waitForServer(base,{exitCode:null},false);
  await archiveWorkspace.click();
  await library.getByText('Workspace change saved on this device',{exact:true}).first().waitFor();
  const savedMetadataDraft=await page.evaluate(async ({scope,id})=>{
    const db=await new Promise((resolve,reject)=>{const request=indexedDB.open('vishnu-os-workspace-drafts-v1',1);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)});
    const draft=await new Promise((resolve,reject)=>{const request=db.transaction('profileDrafts','readonly').objectStore('profileDrafts').get(scope+':metadata:'+id);request.onsuccess=()=>resolve(request.result||null);request.onerror=()=>reject(request.error)});db.close();return draft;
  },{scope:await page.evaluate(()=>sessionStorage.getItem('vishnu-os-workspace-draft-scope')),id:workspace.id});
  assert.equal(savedMetadataDraft?.operation?.type,'status','Archive should be durably stored as a scoped metadata action');
  await page.reload({waitUntil:'commit',timeout:15000});
  await page.waitForFunction(()=>Boolean(window.vishnuOsWorkspaces)&&document.querySelector('#devicePill')?.textContent==='Reconnecting',{timeout:15000});
  server=startServer(port);await waitForServer(base,server,true);
  await page.evaluate(()=>window.vishnuOsWorkspaces.open());
  await library.getByText('Workspace change saved on this device',{exact:true}).first().waitFor();
  const canonicalBeforeArchiveApply=await page.evaluate(async id=>window.vishnuChatBridge.api('/os/workspaces/'+encodeURIComponent(id)),workspace.id);
  assert.equal(canonicalBeforeArchiveApply.workspace.status,'active','the actual offline Archive action must remain local through cached-shell reload');
  await library.locator('[data-vos="apply-metadata-draft:'+workspace.id+'"]').first().click();
  await page.waitForFunction(async id=>(await window.vishnuChatBridge.api('/os/workspaces/'+encodeURIComponent(id))).workspace.status==='archived',workspace.id,{timeout:15000});
  assert.deepEqual(errors, [], 'a local server restart should not leave browser errors');
  console.log('Direct Home Workspace offline recovery passed: profile, section, create, Project link, Conversation unlink, Archive, create-cover, existing-cover retry/discard and cover-removal retry/discard paths survived server outages; changes reached canonical Workspace state only after review and owner-authorized API acceptance.');
} finally {
  await context?.close();
  await browser?.close();
  await stopServer(server);
  const tempRoot = path.resolve(os.tmpdir()) + path.sep;
  const resolvedData = path.resolve(dataDirectory);
  if (resolvedData.startsWith(tempRoot) && path.basename(resolvedData).startsWith('vishnu-direct-home-workspace-restart-')) {
    await rm(resolvedData, { recursive: true, force: true });
  }
}
