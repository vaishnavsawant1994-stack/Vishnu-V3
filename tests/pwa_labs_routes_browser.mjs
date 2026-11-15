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
  let delayedProjectLoads = 0;
  const statusRequests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => {
    if (response.url().includes('/iphone/api/owner/forge/') && response.status() >= 400) {
      forgeApiFailures.push(`${response.status()} ${response.url()}`);
    }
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
  });
  await page.route('**/api/status**', async route => {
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
  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'), { timeout: 20000 });
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 20000 });
  const statusStacks = await page.evaluate(() => window.__vishnuStatusStacks || []);
  const sessionChecks = statusStacks.filter(stack => stack.includes('at check (http'));
  assert.equal(sessionChecks.length, 1, `Direct Home should bootstrap one trusted-session check (matched ${statusRequests.join(', ')}; stacks ${JSON.stringify(statusStacks)})`);

  await page.evaluate(() => window.openModule('labs-directory'));
  await page.getByRole('button', { name: 'Open Projects' }).waitFor();
  await page.locator('[data-app-module="labs-directory"]').first().click();
  await page.getByRole('button', { name: 'Open Projects' }).waitFor();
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
    assert.equal(await page.locator(`[data-forge-view="${tab}"]`).evaluate(element => getComputedStyle(element).display), 'block',
      `Capability Forge ${tab} view should open from Direct Home`);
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
  const gmail = page.locator('[data-app-configure="gmail"]');
  await gmail.waitFor();
  assert.equal(await page.evaluate(() => typeof window.vishnuOpenConnectorSettings), 'function', 'Direct Home should expose the canonical connector manager');
  await gmail.click();
  const connectorDialog = page.locator('dialog.rp-add-dialog');
  await connectorDialog.waitFor();
  await connectorDialog.getByRole('heading', { name: 'Gmail' }).waitFor();
  await connectorDialog.getByText(/not configured/i).waitFor();
  await connectorDialog.getByRole('button', { name: 'Close' }).click();
  assert.deepEqual(errors, [], 'Labs navigation should not produce browser errors');
  console.log('Direct Home browser checks passed: Labs destinations and Apps & Tools connector settings open from the real Home route.');
} finally {
  await browser.close();
}
