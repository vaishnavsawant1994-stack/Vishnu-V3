import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8771').replace(/\/$/, '');
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}) });

try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device');
  const runtimeOcrCapability = await page.evaluate(() => window.api('/knowledge/ocr/status'));
  assert.equal(typeof runtimeOcrCapability.available, 'boolean', 'the live OCR status must report actual runtime readiness');
  assert.ok(Array.isArray(runtimeOcrCapability.supported_formats));
  await page.evaluate(() => window.openModule('knowledge'));
  const livePicker = page.locator('[data-knowledge-supported-formats]');
  await livePicker.waitFor({ state: 'attached' });
  const liveAccept = (await livePicker.getAttribute('accept') || '').split(',');
  const liveImageFormats = liveAccept.filter(extension => /\.(png|jpe?g|webp|tiff?)$/i.test(extension));
  assert.deepEqual(liveImageFormats, runtimeOcrCapability.available ? runtimeOcrCapability.supported_formats : [],
    'the visible upload options must agree with actual OCR provider readiness');
  if (runtimeOcrCapability.available) await page.getByText('Image uploads are supported by this runtime.').waitFor();
  else await page.getByText('Image text requires OCR setup.').waitFor();

  await page.evaluate(() => {
    window.__knowledgeOcrCapability = { available: false, supported_formats: ['.jpg', '.png', '.tiff', '.webp'] };
    window.__knowledgeOcrFailure = false;
    const original = window.api;
    window.api = (path, ...args) => String(path) === '/knowledge/ocr/status'
      ? (window.__knowledgeOcrFailure ? Promise.reject(new Error('OCR capability is unavailable')) : Promise.resolve(window.__knowledgeOcrCapability))
      : original(path, ...args);
  });

  await page.evaluate(() => window.openModule('knowledge'));
  const picker = page.locator('[data-knowledge-supported-formats]');
  try {
    await picker.waitFor({ state: 'attached', timeout: 10000 });
  } catch {
    throw new Error(`Knowledge picker did not render. Surface=${await page.locator('#modulePanel').getAttribute('data-surface')}; body=${(await page.locator('#moduleBody').innerText()).slice(0, 500)}; errors=${JSON.stringify(errors)}`);
  }
  const textOnlyFormats = await picker.getAttribute('accept');
  assert.match(textOnlyFormats, /\.pdf/);
  assert.match(textOnlyFormats, /\.docx/);
  assert.doesNotMatch(textOnlyFormats, /\.png|\.jpg|\.webp|\.tiff/,
    'the Knowledge picker must not offer images when the runtime reports that OCR is unavailable');
  await page.getByText(/Image text requires OCR setup/).waitFor();

  await page.evaluate(() => { window.__knowledgeOcrCapability.available = true; });
  await page.evaluate(() => window.openModule('knowledge'));
  await page.waitForFunction(() => document.querySelector('[data-knowledge-supported-formats]')?.accept.includes('.png'));
  const imageFormats = await picker.getAttribute('accept');
  for (const extension of ['.jpg', '.png', '.tiff', '.webp']) assert.ok(imageFormats.includes(extension), `${extension} should be offered when OCR is available`);
  await page.getByText('Image uploads are supported by this runtime.').waitFor();

  await page.evaluate(() => { window.__knowledgeOcrFailure = true; });
  await page.evaluate(() => window.openModule('knowledge'));
  await page.waitForFunction(() => document.querySelector('[data-knowledge-supported-formats]') &&
    !document.querySelector('[data-knowledge-supported-formats]').accept.includes('.png'));
  await page.getByText('Image uploads are hidden because OCR capability could not be checked.').waitFor();
  assert.deepEqual(errors, [], 'Knowledge capability discovery should not produce browser errors');
  console.log('Direct Home Knowledge format check passed: text/document formats remain available without OCR; supported images appear when configured; image choices stay hidden if capability lookup fails.');
} finally {
  await browser.close();
}
