import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const AxeBuilder = require('@axe-core/playwright').default;
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8771').replace(/\/$/, '');
const modules = [
  'conversations', 'today', 'labs', 'labs-directory', 'projects', 'ai-intelligence',
  'memory', 'file-preview', 'knowledge', 'tools', 'devices', 'activities', 'work', 'search',
  'dashboard', 'settings', 'workflows', 'system',
];
const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });

try {
  for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({
      viewport,
      isMobile: viewport.width < 500,
      hasTouch: viewport.width < 500,
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.body.classList.contains('home-landing'));
    await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device');

    const surfaces = ['home', ...modules];
    for (const name of surfaces) {
      if (name !== 'home') {
        await page.evaluate(async module => window.openModule(module), name);
        await page.waitForFunction(module => document.querySelector('#modulePanel')?.dataset.surface === module, name);
        await page.waitForTimeout(150);
      }
      if (name === 'settings') {
        const region = page.locator('.settings-model-strip');
        assert.equal(await region.getAttribute('role'), 'region');
        assert.equal(await region.getAttribute('aria-label'), 'Configured AI providers');
        assert.equal(await region.getAttribute('tabindex'), '0');
        assert.ok(await region.evaluate(element => getComputedStyle(element).overflowX === 'auto'));
      }
      const result = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      const violations = result.violations.map(item => ({
        id: item.id,
        impact: item.impact,
        description: item.description,
        targets: item.nodes.slice(0, 3).map(node => node.target),
      }));
      assert.deepEqual(violations, [], `${viewport.width}px ${name} accessibility violations`);
      const geometry = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth }));
      assert.ok(geometry.scrollWidth <= geometry.width + 2, `${viewport.width}px ${name} has horizontal overflow: ${JSON.stringify(geometry)}`);
    }
    assert.deepEqual(errors, [], `${viewport.width}px Direct Home browser errors`);
    await context.close();
  }
  console.log(`Direct Home accessibility browser check passed: Home and ${modules.length} modules at desktop and phone sizes meet WCAG 2.1 A/AA axe checks with no horizontal overflow.`);
} finally {
  await browser.close();
}
