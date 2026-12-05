import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8805').replace(/\/$/, '');
const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}),
});

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', undefined, { timeout: 20000 });

  const expected = await page.evaluate(async () => {
    const system = await window.api('/system/status');
    const devices = await window.api('/devices');
    const workflows = await window.api('/workflows');
    const automations = await window.api('/automation-visibility/automations?limit=50');
    const work = await window.api('/work/summary');
    const attention = await window.api('/work/attention');
    const storage = await window.api('/data-plane/overview');
    const activeDevices = (devices.devices || []).filter(item => !item.revoked).length;
    const activeRuns = (workflows.runs || []).filter(run => !['completed', 'failed', 'cancelled'].includes(String(run.status || '').toLowerCase())).length;
    const enabledAutomations = (automations.automations || []).filter(item => item.enabled).length;
    const counts = work.counts || {};
    const activeWork = ['active', 'verifying', 'recovering'].reduce((sum, key) => sum + (Number(counts[key]) || 0), 0);
    const attentionCount = Number(attention.counts?.total) || (attention.items || []).length;
    const sync = storage.counts || {};
    const integrationRows = (system.integrations || []).filter(item => item.configured);
    const healthyIntegrations = integrationRows.filter(item => item.healthy === true).length;
    const integrationValue = integrationRows.length ? `${healthyIntegrations}/${integrationRows.length} healthy` : 'None configured';
    return {
      system: 'Online',
      models: window.modelStateLabel(system.model),
      devices: String(activeDevices),
      workflows: String(activeRuns),
      automations: String(enabledAutomations),
      work: String(activeWork),
      attention: String(attentionCount),
      storage: String((Number(sync.pending_events) || 0) + (Number(sync.conflicts) || 0)),
      integrations: integrationValue,
    };
  });

  const dashboardNavigation = page.locator('#referenceDesktopSidebar [data-app-module="dashboard"]');
  if (await dashboardNavigation.isVisible()) await dashboardNavigation.click();
  else {
    await page.locator('#referenceDesktopSidebar .p2-sidebar-more').click();
    await page.locator('#p2SidebarMoreMenu [data-p2-more-module="dashboard"]').click();
  }
  await page.getByRole('heading', { name: 'Operational health' }).waitFor();
  for (const [destination, value] of Object.entries(expected)) {
    const card = page.locator(`#moduleBody [data-dashboard-module="${destination}"]`);
    await card.waitFor({ state: 'visible' });
    assert.equal((await card.locator('h3').innerText()).trim(), value,
      `Mission Control ${destination} metric should match its canonical runtime response`);
  }
  await page.getByRole('button', { name: 'Refresh overview' }).click();
  await page.waitForFunction(() => document.querySelector('#moduleBody [data-dashboard-refresh]')?.disabled === false);
  for (const [destination, value] of Object.entries(expected)) {
    assert.equal((await page.locator(`#moduleBody [data-dashboard-module="${destination}"] h3`).innerText()).trim(), value,
      `Refresh should preserve the canonical ${destination} metric`);
  }

  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 3),
    'Mission Control should fit a phone viewport without horizontal overflow');
  await page.locator('#moduleBody [data-dashboard-module="devices"]').click();
  await page.waitForFunction(() => document.querySelector('#modulePanel')?.dataset.surface === 'devices');
  assert.deepEqual(errors, [], `Mission Control raised browser errors: ${errors.join('\n')}`);
  console.log('Direct Home Mission Control live check passed: all nine metrics matched their canonical local API projections, refresh preserved the values, the Devices action opened its real route, and the layout fit a phone viewport.');
} finally {
  await browser.close();
}
