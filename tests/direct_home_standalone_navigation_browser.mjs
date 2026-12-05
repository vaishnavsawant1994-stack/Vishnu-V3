import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8771').replace(/\/$/, '');
const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}),
});

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${base}/iphone/our-products.html`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: 'Our Products' }).waitFor();
  await page.locator('.side-nav a').filter({ hasText: 'Projects' }).click();
  await page.waitForFunction(() => location.hash === '#projects' &&
    document.body.classList.contains('focused-module') &&
    document.querySelector('#moduleTitle')?.textContent === 'Projects');
  assert.equal(await page.locator('#modulePanel').evaluate(node => node.classList.contains('open')), true,
    'Products → Projects should open the actual Projects module after the trusted session is confirmed');

  await page.goto(`${base}/iphone/our-products.html`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: 'Our Products' }).waitFor();
  await page.locator('.side-nav a').filter({ hasText: 'Today' }).click();
  await page.waitForFunction(() => location.hash === '#today' &&
    document.querySelector('#todayScreen')?.getAttribute('aria-hidden') === 'false');

  await page.goto(`${base}/iphone/agents.html`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: /Agents/ }).first().waitFor();
  await page.locator('.aw-nav a').filter({ hasText: 'Knowledge' }).click();
  await page.waitForFunction(() => location.hash === '#knowledge' &&
    document.body.classList.contains('focused-module') &&
    document.querySelector('#moduleTitle')?.textContent === 'Knowledge');
  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.locator('#referenceDesktopSidebar [data-reference-create]').click();
  await page.waitForFunction(() => document.querySelector('#message')?.value.startsWith('Create '));
  assert.equal((await page.locator('#message').inputValue()).startsWith('Create '), true,
    'Create should focus the canonical Home composer with its action prompt');

  await page.locator('#referenceDesktopSidebar [data-p207-entry]').click();
  await page.getByRole('heading', { name: 'Notifications & Alerts' }).waitFor();
  await page.locator('#referenceDesktopSidebar [data-app-module="home"]').click();
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));

  await page.locator('#referenceDesktopSidebar [data-p204-entry]').click();
  await page.getByRole('heading', { name: 'Live Voice' }).waitFor();
  assert.equal(await page.locator('#p204Root').getAttribute('aria-hidden'), 'false',
    'Live Voice should open without requesting microphone access until Start Voice is selected');
  await page.locator('#p204Root .p204-sidebar [data-p204="nav:home"]').click();
  await page.locator('#p204Root').waitFor({ state: 'hidden' });

  await page.locator('#referenceDesktopSidebar [data-command-center-entry]').click();
  await page.getByRole('heading', { name: 'Command Center' }).waitFor();
  await page.locator('#ccCommandInput').waitFor({ state: 'visible' });
  await page.locator('#referenceDesktopSidebar [data-app-module="home"]').click();
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));

  await page.locator('#referenceDesktopSidebar [data-reference-agents]').click();
  await page.waitForURL('**/web/agents.html');
  await page.getByRole('heading', { name: /Agents/ }).first().waitFor();
  assert.deepEqual(errors, [], 'standalone navigation buttons should not produce browser exceptions');
  console.log('Direct Home navigation passed: Products/Agents standalone sidebars and Home Create, Agents, Live Voice, Notifications, and Command Center controls reach their expected surfaces.');
} finally {
  await browser.close();
}
