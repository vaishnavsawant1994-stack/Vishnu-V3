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

  await directHome();
  await page.locator('[data-app-module="ai-intelligence"]').first().click();
  await page.getByRole('heading', { name: 'AI Intelligence & Models' }).waitFor();
  await page.locator('form[data-ai-settings]').waitFor();
  await page.locator('[data-ai-tab="Usage & Costs"]').click();
  await page.getByRole('heading', { name: 'Model Performance' }).waitFor();

  await directHome();
  await page.locator('[data-app-module="memory"]').first().click();
  await page.locator('#moduleBody .mx-page[data-memory-view="ambient"]').waitFor();
  await page.locator('[data-mx-view="graph"]').click();
  await page.locator('#moduleBody .mx-page[data-memory-view="graph"]').waitFor();
  await page.getByText('No saved memories yet').waitFor();

  await directHome();
  await page.locator('[data-app-module="knowledge"]').first().click();
  await page.getByRole('heading', { name: 'Knowledge' }).waitFor();
  await page.locator('#p3kn-upload').setInputFiles({
    name: 'direct-home-knowledge-smoke.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# Direct Home smoke check\nTemporary local development document.\n'),
  });
  await page.getByText(/direct-home-knowledge-smoke-[\w-]+\.md/).first().waitFor({ timeout: 15000 });

  assert.deepEqual(errors, [], 'Direct Home data sections should not produce browser errors');
  console.log('Direct Home data section checks passed: AI Intelligence, Memory Graph, and Knowledge upload work from the real Home route.');
} finally {
  await browser.close();
}
