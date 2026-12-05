import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const source = await readFile(new URL('../pwa/voice-lab.js', import.meta.url), 'utf8');
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}) });

try {
  const page = await browser.newPage();
  await page.setContent('<!doctype html><html><body><div id="moduleBody"></div><div id="moduleTitle"></div><div id="moduleText"></div></body></html>');
  await page.evaluate(() => {
    window.escapeHtml = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    let overviewReads = 0;
    window.voiceLabRace = false;
    window.api = path => {
      if (path.endsWith('/overview')) {
        const ordinal = ++overviewReads;
        const knownGaps = window.voiceLabRace ? (ordinal === 2 ? 1111 : 2222) : 0;
        const delay = window.voiceLabRace && ordinal === 2 ? 900 : 30;
        return new Promise(resolve => setTimeout(() => resolve({
          sections: ['Overview'], known_gaps: knownGaps, capabilities: 0, qualification_required: 0,
          evidence_records: 0, experiments: 0, registered_lab_adapters: [], registered_telephony_adapters: [],
          raw_audio_retained_by_evidence_store: false,
        }), delay));
      }
      if (path.endsWith('/capabilities')) return Promise.resolve({ items: [], gap_ids: [], qualification_required_ids: [] });
      if (path.includes('/evidence')) return Promise.resolve({ items: [] });
      throw new Error(`Unexpected Voice Lab request: ${path}`);
    };
    window.loadLabs = () => {};
    window.openModule = async () => {};
  });
  await page.addScriptTag({ content: source });
  await page.evaluate(() => window.openModule('voice-lab'));
  await page.getByText('Voice Lab sections').waitFor();
  await page.evaluate(() => { window.voiceLabRace = true; });
  await page.locator('[data-vhl-refresh]').click();
  await page.locator('[data-vhl-refresh]').click();
  await page.getByText('2222', { exact: true }).waitFor();
  await page.waitForTimeout(1000);
  assert.equal(await page.getByText('1111', { exact: true }).count(), 0, 'A slower earlier refresh must not overwrite the latest Voice Lab data');
  assert.deepEqual(await page.locator('[data-vhl-section]').count(), 16, 'All Voice Lab sections should remain reachable after concurrent refreshes');
  console.log('Voice Lab refresh ordering browser regression passed.');
} finally {
  await browser.close();
}
