import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8771').replace(/\/$/, '');
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}) });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  const forgeApiFailures = [];
  let failGmailConnect=false;
  let delayedProjectLoads = 0;
  let delayedKnowledgeLoad = false;
  const statusRequests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => {
    if (response.url().includes('/iphone/api/owner/forge/') && response.status() >= 400) {
      forgeApiFailures.push(`${response.status()} ${response.url()}`);
    }
  });
  await page.route(/\/connectors\/gmail\/oauth\/start/,async route=>{
    if(failGmailConnect&&route.request().method()==='POST'){
      failGmailConnect=false;
      await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({detail:'Provider setup unavailable for test.'})});
      return;
    }
    await route.continue();
  });
  await page.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    window.fetch = (...args) => {
      if (String(args[0]).includes('/api/status')) {
        window.__vishnuStatusStacks ||= [];
        window.__vishnuStatusStacks.push(new Error().stack);
      }
      return nativeFetch(...args);
    };
  });  await page.route('**/api/status**', async route => {
    const pathname = new URL(route.request().url()).pathname;
    statusRequests.push(pathname);
    await route.continue();
  });
  await page.route('**/api/projects**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/projects') && url.searchParams.get('status') === 'all' && !url.searchParams.has('sort')) {
      delayedProjectLoads += 1;
      await new Promise(resolve => setTimeout(resolve, 1200));
    }
    await route.continue();
  });
  await page.route('**/api/knowledge?q=*', async route => {
    if (!delayedKnowledgeLoad) {
      delayedKnowledgeLoad = true;
      await new Promise(resolve => setTimeout(resolve, 900));
    }
    await route.continue();
  });
  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'), { timeout: 20000 });
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 20000 });
  assert.equal(await page.evaluate(async () => (await window.vishnuChatBridge.api('/status')).direct_home_dev), true,
    'Labs route qualification must run only against the explicitly enabled local Direct Home runtime');
  const statusStacks = await page.evaluate(() => window.__vishnuStatusStacks || []);
  const sessionChecks = statusStacks.filter(stack => stack.includes('at check (http'));
  assert.equal(sessionChecks.length, 1, `Direct Home should bootstrap one trusted-session check (matched ${statusRequests.join(', ')}; stacks ${JSON.stringify(statusStacks)})`);

  await page.evaluate(() => window.openModule('labs-directory'));
  await page.getByRole('button', { name: 'Open Projects' }).waitFor();
  assert.equal(await page.locator('[data-lab-module]').count(), 19, 'Direct Home should expose all 16 non-owner modules plus Workspaces, Projects and Visualize');
  assert.equal(await page.locator('[data-lab-module="owner"]').count(), 0, 'Direct Home must not expose the owner account route');
  const labModuleNames = await page.locator('#moduleBody [data-lab-module]').allTextContents();
  for (const label of ['Open Home','Open Conversations','Open Today','Open Global Search','Open Memory','Open Knowledge & Notes','Open Live Work','Open Workflows','Open Apps & Tools','Open Trusted Devices','Open Mission Control','Open Settings','Open System Status']) {
    assert.ok(labModuleNames.some(name => name.trim() === label), `${label} should be discoverable in Labs`);
  }
  const destinations = await page.locator('#moduleBody [data-lab-module]').evaluateAll(buttons =>
    buttons.map(button => ({ destination: button.dataset.labModule, label: button.innerText.trim() })));
  for (const { destination, label } of destinations) {
    await page.locator(`#moduleBody [data-lab-module="${destination}"]`).click();
    if (destination === 'visualize') {
      await page.waitForSelector('#visualizeWorkspace:not(.vz-hidden)', { timeout: 15000 });
    } else {
      try {
        await page.waitForFunction(name => document.querySelector('#modulePanel')?.dataset.surface === name,
          destination, { timeout: 15000 });
      } catch (error) {
        const actual = await page.locator('#modulePanel').getAttribute('data-surface');
        throw new Error(`Labs destination "${label}" (${destination}) did not open its module; current surface: ${actual}`, { cause: error });
      }
    }
    // Reset after each destination so its real asynchronous data requests cannot
    // race the next click-through assertion or overwrite the directory.
    await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.body.classList.contains('home-landing'), { timeout: 20000 });
    await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 20000 });
    await page.locator('[data-app-module="labs-directory"]').first().click();
    await page.getByRole('button', { name: 'Open Projects' }).waitFor();
  }
  const pendingKnowledge = page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname.endsWith('/api/knowledge') && url.searchParams.has('q');
  });
  await page.locator('#moduleBody [data-lab-module="knowledge"]').click();
  await page.waitForFunction(() => document.querySelector('#modulePanel')?.dataset.surface === 'knowledge');
  await page.locator('[data-app-module="labs-directory"]').first().click();
  await page.getByRole('button', { name: 'Open Projects' }).waitFor();
  await pendingKnowledge;
  await page.waitForTimeout(100);
  assert.equal(await page.locator('#moduleBody .p3kn-page').count(), 0, 'a late Knowledge response must not replace the selected Labs section');
  await page.getByRole('button', { name: 'Open Projects' }).click();
  await page.waitForFunction(() => document.querySelector('#modulePanel')?.dataset.surface === 'projects');
  assert.equal(await page.locator('#moduleTitle').textContent(), 'Projects');
  await page.locator('[data-app-module="labs-directory"]').first().click();
  await page.getByRole('button', { name: 'Open Visualize' }).waitFor();
  await page.waitForTimeout(1500);
  assert.ok(delayedProjectLoads > 0, 'test must hold a real Projects response across navigation');
  assert.ok((await page.locator('#modulePanel').getAttribute('class')).includes('open'), 'late startup work must not close the current module');
  assert.equal(await page.getByRole('button', { name: 'Open Visualize' }).isVisible(), true, 'late Projects response must not replace Labs');
  await page.getByRole('button', { name: 'Open Visualize' }).click();
  await page.waitForSelector('#visualizeWorkspace:not(.vz-hidden)', { timeout: 15000 });
  assert.equal(await page.locator('#visualizeWorkspace').getAttribute('aria-label'), 'Vishnu Visualize');
  const visualizeHomeExit = page.getByRole('button', { name: 'Return to Vishnu Home' });
  await visualizeHomeExit.waitFor({ state: 'visible' });
  await visualizeHomeExit.click();
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.locator('#visualizeWorkspace').waitFor({ state: 'hidden' });

  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'), { timeout: 20000 });
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 20000 });
  await page.locator('[data-app-module="labs-directory"]').first().click();
  await page.getByRole('button', { name: 'Open Agents' }).click();
  await page.waitForURL(/\/web\/agents\.html$/);
  await page.getByRole('heading', { name: 'Agents' }).waitFor();

  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'), { timeout: 20000 });
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 20000 });
  await page.locator('[data-app-module="labs-directory"]').first().click();
  await page.getByRole('button', { name: 'Open Products' }).click();
  await page.waitForURL(/\/web\/our-products\.html$/);
  await page.getByRole('heading', { name: 'Our Products' }).waitFor();

  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'), { timeout: 20000 });
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 20000 });
  await page.locator('[data-app-module="labs-directory"]').first().click();
  await page.locator('[data-lab-href="/capabilities/forge"]').click();
  await page.waitForURL(/\/capabilities\/forge$/);
  await page.waitForFunction(() => document.title.includes('Capability Forge'));
  await page.locator('#vishnuForgeLauncher').click();
  await page.getByText('Governed self-created capabilities').waitFor();
  for (const tab of ['gaps','build','actions','generated','safety']) {
    await page.locator(`[data-forge-tab="${tab}"]`).click();
    await page.locator(`[data-forge-view="${tab}"]`).waitFor({ state: 'visible' });
    assert.ok(await page.locator(`[data-forge-tab="${tab}"]`).evaluate(element => element.classList.contains('active')),
      `Capability Forge ${tab} tab should be selected from Direct Home`);
  }
  assert.deepEqual(forgeApiFailures, [], 'Direct Home should pass existing owner-device authorization for Forge reads');

  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'), { timeout: 20000 });
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 20000 });
  await page.locator('[data-app-module="labs-directory"]').first().click();
  await page.getByRole('button', { name: 'Production readiness' }).click();
  await page.waitForURL(/\/capabilities\/forge\/production-readiness$/);
  await page.getByRole('heading', { name: 'Production readiness' }).waitFor();
  await page.locator('#checks .check').first().waitFor();
  assert.doesNotMatch(await page.locator('#checks').innerText(), /Loading/,
    'Forge V3 readiness should load its owner-gated checks from Direct Home');
  await page.locator('#refresh').click();
  await page.locator('#checks .check').first().waitFor();
  assert.deepEqual(forgeApiFailures, [], 'Forge V3 readiness and provider catalog reads should not be denied to the local owner device');

  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'), { timeout: 20000 });
  await page.locator('[data-app-module="labs-directory"]').first().click();
  await page.getByRole('button', { name: 'Open Advanced Settings' }).click();
  await page.getByRole('heading', { name: 'Advanced' }).waitFor();

  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'), { timeout: 20000 });
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 20000 });
  await page.locator('[data-app-module="tools"]:visible').first().click();
  await page.getByRole('heading', { name: 'Apps & Tools' }).waitFor();
  const capabilityManager=page.locator('#appsCapabilityManager');
  await capabilityManager.waitFor();
  assert.equal(await capabilityManager.getAttribute('href'),'/capabilities/','Apps & Tools should link to the canonical capability manager');
  await capabilityManager.click();
  await page.getByRole('heading', { name: 'Capability Console' }).waitFor();
  await page.getByRole('heading', { name: 'API and MCP management' }).waitFor();

  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'), { timeout: 20000 });
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 20000 });
  await page.locator('[data-app-module="tools"]:visible').first().click();
  await page.getByRole('heading', { name: 'Apps & Tools' }).waitFor();
  const gmail = page.locator('[data-app-configure="gmail"]');
  await gmail.waitFor();
  assert.equal(await page.evaluate(() => typeof window.vishnuOpenConnectorSettings), 'function', 'Direct Home should expose the canonical connector manager');
  await gmail.click();
  const connectorDialog = page.locator('dialog.rp-add-dialog');
  await connectorDialog.waitFor();
  await connectorDialog.getByRole('heading', { name: 'Gmail' }).waitFor();
  await connectorDialog.getByText(/not configured/i).waitFor();
  const connectButton=connectorDialog.locator('[data-connect]');
  await connectButton.waitFor();
  failGmailConnect=true;
  const failedConnect=page.waitForResponse(response=>response.url().endsWith('/connectors/gmail/oauth/start'));
  await connectButton.click();
  assert.equal((await failedConnect).status(),503,'Configure should reach the OAuth-start API and surface its failure');
  const connectError=connectorDialog.locator('[role="alert"]');
  await connectError.waitFor();
  await page.waitForFunction(()=>document.querySelector('dialog.rp-add-dialog [role="alert"]')?.textContent.includes('Provider setup unavailable for test.'));
  assert.match(await connectError.innerText(),/Provider setup unavailable for test\./);
  assert.equal(await connectButton.isEnabled(),true,'A failed OAuth start should keep the settings dialog open and allow retry');
  await connectorDialog.getByRole('button', { name: 'Close' }).click();
  assert.deepEqual(errors, [], 'Labs navigation should not produce browser errors');
  console.log('Direct Home browser checks passed: all 19 non-owner module destinations, Agents and Products links, and Apps & Tools connector settings open from the real Home route.');
} finally {
  await browser.close();
}
