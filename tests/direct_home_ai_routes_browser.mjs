import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8775').replace(/\/$/, '');
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}) });

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const directHome = async () => {
    await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.body.classList.contains('home-landing'), { timeout: 20000 });
    await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 20000 });
  };
  const openAi = async () => {
    await directHome();
    await page.locator('[data-app-module="ai-intelligence"]').first().click();
    await page.getByRole('heading', { name: 'AI Intelligence & Models' }).waitFor();
  };

  await openAi();
  await page.locator('[data-ai-tab="Models"]').click();
  await page.getByRole('heading', { name: 'Models & Intelligence' }).waitFor();

  await openAi();
  await page.locator('[data-ai-tab="Providers"]').click();
  await page.getByRole('heading', { name: 'AI Providers', exact: true }).waitFor();
  await page.getByRole('status').getByText('Provider credentials remain protected in Direct Home. Open Vishnu in normal signed-in mode to manage provider connections.', { exact: true }).waitFor();
  assert.equal(await page.locator('#modulePanel').getAttribute('data-surface'), 'ai-intelligence',
    'Direct Home must keep Owner Controls unavailable while explaining the provider boundary');

  await openAi();
  await page.locator('[data-ai-tab="Routing"]').click();
  await page.getByRole('heading', { name: 'Models & Intelligence' }).waitFor();

  await openAi();
  await page.locator('[data-ai-tab="Tools & Agents"]').click();
  await page.getByRole('heading', { name: 'Tools & Agent Workforce' }).waitFor();
  await page.getByRole('button', { name: 'Open Apps & Tools' }).click();
  await page.locator('#moduleBody .rp-page[data-rp-page="tools"]').waitFor();

  await openAi();
  await page.locator('[data-ai-tab="Tools & Agents"]').click();
  await page.getByRole('button', { name: 'Open Agent Workforce' }).click();
  await page.waitForURL('**/web/agents.html', { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: 'Agents', exact: true }).waitFor();

  assert.deepEqual(errors, [], 'AI route links should not produce browser errors');
  console.log('Direct Home AI route checks passed: Models, Providers, Routing, Apps & Tools, and Agent Workforce opened their canonical screens.');
} finally {
  await browser.close();
}
