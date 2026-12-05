import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8784').replace(/\/$/, '');
const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH;
const browser = await chromium.launch({
  headless: true,
  ...(executablePath ? { executablePath } : {}),
});

try {
  const page = await browser.newPage({ viewport: { width: 1365, height: 900 } });
  const errors = [];
  const failedKnowledgeResponses = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => {
    if (response.url().includes('/api/knowledge') && response.status() >= 400) {
      failedKnowledgeResponses.push({ status: response.status(), url: response.url() });
    }
  });

  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device');
  await page.evaluate(() => window.openModule('knowledge'));
  await page.locator('#moduleBody .p3kn-page').waitFor();

  const title = `Direct Home note ${Date.now()}`;
  const content = '# A saved note\n\nKeep this note in canonical Knowledge.\n\n- First item\n- Second item';
  await page.locator('#moduleBody [data-kn-new]').click();
  const editor = page.locator('.knowledge-note-dialog');
  await editor.waitFor({ state: 'visible' });
  await editor.locator('#kn-title').fill(title);
  await editor.locator('#kn-content').fill(content);
  await editor.locator('[data-kn-tab="preview"]').click();
  const preview = editor.locator('#kn-preview');
  assert.equal(await preview.locator('h1').innerText(), 'A saved note');
  assert.equal(await preview.locator('li').count(), 2);
  await editor.locator('[data-kn-tab="edit"]').click();

  const saveResponse = page.waitForResponse(response =>
    response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/api/knowledge/notes'));
  await editor.getByRole('button', { name: 'Create note' }).click();
  const response = await saveResponse;
  assert.equal(response.status(), 201, 'New note should persist through the canonical Knowledge API');
  const created = await response.json();
  assert.ok(created.id, 'the saved Knowledge note should have a canonical ID');
  const stored = await page.evaluate(async id => {
    const response = await fetch('/iphone/api/knowledge/' + encodeURIComponent(id), {
      credentials: 'same-origin', headers: { Accept: 'application/json' },
    });
    return { status: response.status, body: await response.json() };
  }, created.id);
  assert.equal(stored.status, 200);
  assert.equal(stored.body.title, title);
  assert.equal(stored.body.content, content);
  assert.deepEqual(errors, [], 'Knowledge note creation should not raise browser errors');
  assert.deepEqual(failedKnowledgeResponses, [], 'Knowledge note creation should not fail any Knowledge request');

  console.log('Direct Home Knowledge New note passed: the visible editor previewed Markdown, saved a canonical note, and API readback matched the saved title and content.');
} finally {
  await browser.close();
}
