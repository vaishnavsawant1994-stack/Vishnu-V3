import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8807').replace(/\/$/, '');
const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}),
});

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', undefined, { timeout: 20000 });
  const status = await page.evaluate(() => window.api('/system/status'));
  const privateProviders = (status.model?.providers || []).filter(provider => provider.private && provider.configured);
  const before = await page.evaluate(() => window.vishnuChatBridge.api('/os/workspaces'));
  const beforeIds = (before.workspaces || []).map(item => item.id).sort();
  if (!privateProviders.length) {
    console.log('SKIP: no private model provider is configured in this isolated Direct Home runtime.');
  } else {
    const description = 'A quiet learning space for astronomy lessons and observation notes.';
    const result = await page.evaluate(async value => window.vishnuChatBridge.api('/os/workspaces/recommend', {
      method: 'POST', body: JSON.stringify({ description: value }),
    }), description);
    const recommendation = result.recommendation;
    assert.equal(result.generated, true);
    assert.equal(result.records_created, false);
    assert.ok(['blank', 'software', 'product', 'business', 'research', 'creative', '3d', 'personal', 'learning'].includes(recommendation.template_id));
    assert.ok(recommendation.name_suggestion.length > 0 && recommendation.name_suggestion.length <= 120);
    assert.ok(recommendation.enabled_modules.length > 0);
    assert.ok(recommendation.enabled_modules.every(item => ['studio', 'projects', 'work', 'agents', 'files', 'knowledge', 'conversations', 'products', 'activity'].includes(item)));
    const workspaces = await page.evaluate(() => window.vishnuChatBridge.api('/os/workspaces'));
    assert.deepEqual((workspaces.workspaces || []).map(item => item.id).sort(), beforeIds,
      'generating a suggestion must not create persistent Workspace data');
    assert.deepEqual(errors, [], `private model recommendation raised browser errors: ${errors.join('\n')}`);
    console.log(`Direct Home private-model recommendation passed using configured provider ${privateProviders[0].id}: generated template/section suggestions stayed within the allowlist and created no records.`);
  }
} finally {
  await browser.close();
}
