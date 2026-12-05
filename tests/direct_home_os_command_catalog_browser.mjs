import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8806').replace(/\/$/, '');
const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}),
});
const destinations = [
  { phrase: 'open mission control', command: 'dashboard', label: 'Open Mission Control', route: 'dashboard' },
  { phrase: 'show me today', command: 'today', label: 'Open Today', route: 'today' },
  { phrase: 'open notifications', command: 'notifications', label: 'Open Notifications', route: 'notifications' },
  { phrase: 'show my workflows', command: 'workflows', label: 'Open Workflows', route: 'workflows' },
  { phrase: 'open files', command: 'files', label: 'Open My Files', route: 'file-preview' },
  { phrase: 'show memory', command: 'memory', label: 'Open Memory', route: 'memory' },
  { phrase: 'open integrations', command: 'tools', label: 'Open Apps & Tools', route: 'tools' },
  { phrase: 'manage devices', command: 'devices', label: 'Open Trusted Devices', route: 'devices' },
  { phrase: 'show history', command: 'activity', label: 'Open Activity', route: 'activities' },
  { phrase: 'open products', command: 'products', label: 'Open Products', standalone: 'our-products.html' },
  { phrase: 'check system status', command: 'system', label: 'Open System Status', route: 'system' },
];

try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const modelPage = await context.newPage();
  const modelErrors = [];
  const modelRequests = [];
  let modelStatus = 200;
  modelPage.on('pageerror', error => modelErrors.push(error.message));
  await modelPage.route('**/api/os/workspaces/commands/suggest', async route => {
    modelRequests.push(route.request().postDataJSON());
    const body = modelStatus === 200 ? {
      suggestion: { destination_id: 'knowledge', reason: 'You asked to find saved notes.' },
      generated: true, actions_executed: false,
    } : { detail: 'Configured model routing is unavailable for Command Center suggestions' };
    await route.fulfill({ status: modelStatus, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await modelPage.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await modelPage.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', undefined, { timeout: 20000 });
  await modelPage.evaluate(() => window.openModule('labs'));
  await modelPage.locator('#vishnuOs1620:not(.vos-hidden) .vos-sidebar').waitFor();
  await modelPage.locator('#vishnuOs1620 .vos-globalbar .vos-global-search').click();
  await modelPage.locator('#vishnuOs1620 [data-vos-input="command"]').fill('help me find my saved notes');
  await modelPage.locator('#vishnuOs1620 [data-vos="ask-command-intent"]').click();
  const modelSuggestion = modelPage.locator('#vishnuOs1620 .vos-list-row').filter({ hasText: 'Review and open this destination' });
  try { await modelSuggestion.waitFor({ state: 'visible', timeout: 10000 }); }
  catch {
    throw new Error(`Model suggestion did not render. requests=${JSON.stringify(modelRequests)} errors=${JSON.stringify(modelErrors)} text=${JSON.stringify(await modelPage.locator('#vishnuOs1620').innerText())}`);
  }
  assert.deepEqual(modelRequests, [{ text: 'help me find my saved notes' }], 'only the typed request is sent to private routing');
  assert.equal(await modelPage.locator('#modulePanel').getAttribute('data-surface'), 'labs',
    'a model suggestion must not navigate before the owner selects it');
  await modelSuggestion.click();
  await modelPage.waitForFunction(() => document.querySelector('#modulePanel')?.dataset.surface === 'knowledge');
  modelStatus = 503;
  await modelPage.evaluate(() => window.openModule('labs'));
  await modelPage.locator('#vishnuOs1620:not(.vos-hidden) .vos-sidebar').waitFor();
  await modelPage.locator('#vishnuOs1620 .vos-globalbar .vos-global-search').click();
  await modelPage.locator('#vishnuOs1620 [data-vos-input="command"]').fill('look for an old document');
  await modelPage.locator('#vishnuOs1620 [data-vos="ask-command-intent"]').click();
  const modelError = modelPage.locator('#vishnuOs1620 [role="alert"]');
  await modelError.waitFor({ state: 'visible' });
  assert.match(await modelError.innerText(), /model routing is unavailable/i, 'unavailable routing must explain the failure');
  assert.equal(await modelPage.locator('#modulePanel').getAttribute('data-surface'), 'labs',
    'a failed model request must leave the current module open');
  await modelPage.locator('#vishnuOs1620 [data-vos="ask-command-intent"]').click();
  assert.equal(modelRequests.length, 3, 'the visible retry must issue a fresh request');
  await modelPage.locator('#vishnuOs1620 [data-vos-input="command"]').fill('show my saved projects');
  assert.equal(await modelError.count(), 0, 'editing the request clears stale failure feedback');
  assert.deepEqual(modelErrors, [], `model suggestion route raised browser errors: ${modelErrors.join('\n')}`);
  await modelPage.close();

  for (const destination of destinations) {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', undefined, { timeout: 20000 });
    await page.evaluate(() => window.openModule('labs'));
    await page.locator('#vishnuOs1620:not(.vos-hidden) .vos-sidebar').waitFor();
    await page.locator('#vishnuOs1620 .vos-globalbar .vos-global-search').click();
    if (destination.command === 'today') {
      await page.setViewportSize({ width: 390, height: 844 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 3),
        'the expanded Command Center must fit a phone viewport');
    }
    const input = page.locator('#vishnuOs1620 [data-vos-input="command"]');
    await input.fill(destination.phrase);
    const suggestion = page.locator('#vishnuOs1620 .vos-list-row').filter({ hasText: destination.label }).first();
    await suggestion.waitFor({ state: 'visible' });
    assert.equal(await suggestion.evaluate(element => element.textContent.includes('Suggested destination')), true,
      `${destination.command} must be a reviewable suggestion`);
    await suggestion.click();

    if (destination.standalone) {
      await page.waitForURL(url => url.pathname.endsWith(destination.standalone), { timeout: 15000 });
    } else {
      await page.waitForFunction(route => document.querySelector('#modulePanel')?.dataset.surface === route, destination.route, { timeout: 15000 });
    }
    const recent = await page.evaluate(async () => {
      const response = await fetch('/iphone/api/os/workspaces/commands/recent', { credentials: 'same-origin' });
      if (!response.ok) throw new Error(`Recent commands returned HTTP ${response.status}`);
      return response.json();
    });
    assert.ok(recent.commands.some(item => item.command_id === destination.command),
      `${destination.label} should be retained as an owner-scoped recent command`);
    if (destination.command === 'workflows') {
      await page.evaluate(() => window.openModule('labs'));
      await page.locator('#vishnuOs1620:not(.vos-hidden) .vos-sidebar').waitFor();
      await page.locator('#vishnuOs1620 .vos-globalbar .vos-global-search').click();
      const recentWorkflow = page.locator('#vishnuOs1620 .vos-list-row').filter({ hasText: 'Open Workflows' }).filter({ hasText: 'Recent' });
      await recentWorkflow.waitFor({ state: 'visible' });
      await recentWorkflow.click();
      await page.waitForFunction(() => document.querySelector('#modulePanel')?.dataset.surface === 'workflows');
    }
    assert.deepEqual(errors, [], `${destination.command} route raised browser errors: ${errors.join('\n')}`);
    await page.close();
  }
  console.log(`Direct Home Command Center passed: ${destinations.length} natural-language phrases produced safe suggestions, each selected route opened, and each action was retained in trusted-session recent history.`);
} finally {
  await browser.close();
}
