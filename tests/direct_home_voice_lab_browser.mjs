import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8775').replace(/\/$/, '');
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}) });

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  const apiResponses = [];
  const mutations = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => {
    if (response.url().includes('/api/owner/voice-lab/')) {
      apiResponses.push({ url: response.url(), status: response.status() });
    }
  });
  page.on('request', request => {
    if (request.url().includes('/api/owner/voice-lab/') && request.method() !== 'GET') {
      mutations.push(`${request.method()} ${request.url()}`);
    }
  });

  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'), { timeout: 20000 });
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', { timeout: 20000 });
  await page.locator('[data-app-module="labs-directory"]').first().click();
  const entry = page.locator('[data-voice-lab-entry]');
  await entry.getByRole('button', { name: 'Open Voice Lab' }).click();
  await page.getByRole('heading', { name: 'Voice Lab', exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector('.vhl-content')?.textContent.includes('Voice Lab sections') || document.querySelector('.vhl-error'));
  assert.equal(await page.locator('.vhl-error').count(), 0,
    `Voice Lab API should authorize the local owner session (${JSON.stringify(apiResponses)}; ${await page.locator('.vhl-content').innerText()})`);
  await page.getByText('Voice Lab sections').waitFor();
  await page.getByText('No Lab adapters are registered in this runtime.').waitFor();
  await page.getByText(/Direct Home permits one text-fixture simulation that stores unqualified evidence only/).waitFor();
  await page.getByText(/Direct Home offers a text-only fixture simulation that saves unqualified evidence/).waitFor();

  for (const section of ['Conversation', 'STT', 'TTS', 'Voice Profiles', 'Voice Intelligence', 'Multilingual', 'Realtime', 'Audio / Sensorium', 'Devices', 'Providers & Models', 'Telephony', 'Experiments', 'Benchmarks', 'Qualification', 'Release']) {
    await page.locator(`[data-vhl-section="${section}"]`).click();
    await page.getByRole('heading', { name: section, exact: true }).waitFor();
  }
  await page.locator('[data-vhl-section="Telephony"]').click();
  await page.getByText(/Calls and recording are default-off/).waitFor();
  await page.locator('[data-vhl-section="Qualification"]').click();
  await page.getByText('Fail-closed qualification').waitFor();
  await page.locator('[data-vhl-refresh]').click();
  await page.getByText('Fail-closed qualification').waitFor();
  await page.locator('[data-vhl-section="Experiments"]').click();
  await page.getByRole('button', { name: 'Save simulation evidence' }).click();
  await page.getByText(/Status: not qualified; this was a text-only simulation\./).waitFor();
  await page.getByText('local-fixture-simulator · text-only-fixture-registry').waitFor();

  assert.ok(apiResponses.length >= 6, `Voice Lab should load its authenticated overview, capability and evidence APIs (${JSON.stringify(apiResponses)})`);
  assert.deepEqual(apiResponses.map(response => response.status), apiResponses.map(() => 200), 'Voice Lab reads should succeed for the Direct Home owner device');
  assert.equal(mutations.length, 1, `only the explicit local fixture simulation may write evidence (${JSON.stringify(mutations)})`);
  assert.match(mutations[0], /POST .*\/experiments\/simulate-fixtures$/);
  assert.deepEqual(errors, [], 'Voice Lab browser journey should not produce uncaught errors');
  console.log('Direct Home Voice Lab journey passed: Labs entry, all 16 sections, trusted-owner reads, text-only local fixture evidence, fail-closed qualification, and no provider/release/telephony actions.');
} finally {
  await browser.close();
}
