import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const source = await readFile(new URL('../pwa/index.html', import.meta.url), 'utf8');
const workButton = source.match(/<button[^>]*data-app-module="work"[^>]*>[\s\S]*?<\/button>/)?.[0];
const workflowsButton = source.match(/<button[^>]*data-app-module="workflows"[^>]*>[\s\S]*?<\/button>/)?.[0];
const moduleMap = source.match(/^const modules=\{[^\n]+$/m)?.[0];
const openModule = source.match(/^async function openModule\(name\)\{[^\n]+$/m)?.[0];
const binder = "document.querySelectorAll('[data-app-module]').forEach(button=>button.onclick=()=>button.dataset.appModule==='labs-directory'?window.vishnuOpenLabsDirectory():window.openModule(button.dataset.appModule));";

assert.ok(workButton && workflowsButton && moduleMap && openModule, 'PWA navigation and module routing source must exist');
assert.ok(source.includes(binder), 'PWA app-module click binding must remain present');

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.setContent(`<nav>${workButton}${workflowsButton}</nav>
    <section id="modulePanel"><h1 id="moduleTitle"></h1><p id="moduleText"></p><span id="moduleMetric"></span><div id="moduleBody"></div></section>
    <div id="voicePanel"></div><div id="features"></div>`);
  await page.evaluate(({ moduleMap, openModule, binder }) => {
    window.location.hash = '';
    window.$ = id => document.getElementById(id);
    window.restoreIdentitySphere = window.closeFloatingMenus = window.closeAllDrawers = window.syncChatMenuAvailability = () => {};
    window.loadWorkflows = async () => { document.querySelector('#moduleBody').textContent = 'workflows-route'; };
    window.vishnuGlobalWork = { load: async () => { document.querySelector('#moduleBody').textContent = 'live-work-route'; } };
    window.eval(`${moduleMap}\n${openModule}\nwindow.openModule = openModule;`);
    window.eval(binder);
  }, { moduleMap, openModule, binder });

  await page.getByRole('button', { name: 'Live work' }).click();
  assert.equal(await page.locator('#modulePanel').getAttribute('data-surface'), 'work');
  assert.equal(await page.locator('#moduleTitle').textContent(), 'Live work');
  assert.equal(await page.locator('#moduleBody').textContent(), 'live-work-route');

  await page.getByRole('button', { name: 'Workflows' }).click();
  assert.equal(await page.locator('#modulePanel').getAttribute('data-surface'), 'workflows');
  assert.equal(await page.locator('#moduleTitle').textContent(), 'Workflows');
  assert.equal(await page.locator('#moduleBody').textContent(), 'workflows-route');
  console.log('PWA navigation browser checks passed: Live work and Workflows open distinct modules and loaders.');
} finally {
  await browser.close();
}
