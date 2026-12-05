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
  const failedResponses = [];
  const requests = [];
  let historyRequestFailures = 0;
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if (request.method() !== 'GET') requests.push({ method: request.method(), url: request.url() }); });
  page.on('response', response => { if (response.status() >= 400) failedResponses.push({ status: response.status(), url: response.url() }); });

  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device');
  const failHistoryOnce = route => {
    const request = route.request(), url = new URL(request.url());
    if (request.method() === 'GET' && url.pathname.endsWith('/api/conversations') && url.searchParams.get('limit') === '100' && historyRequestFailures === 0) {
      historyRequestFailures++;
      return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ detail: 'Temporary history outage' }) });
    }
    return route.continue();
  };
  await page.route('**/api/conversations**', failHistoryOnce);
  await page.evaluate(() => window.openConversationsDrawer());
  await page.locator('#conversationDrawer').waitFor({ state: 'visible' });
  const drawer = page.locator('#conversationManagerList');
  await drawer.getByRole('button', { name: 'Retry' }).waitFor({ state: 'visible' });
  assert.match(await drawer.innerText(), /Unable to load conversations/,
    'history failure should be visible with a retry action');
  assert.equal(historyRequestFailures, 1, 'the history request should fail once');
  await page.unroute('**/api/conversations**', failHistoryOnce);
  const historyRetry = page.waitForResponse(response =>
    response.request().method() === 'GET' && new URL(response.url()).pathname.endsWith('/api/conversations') && new URL(response.url()).searchParams.get('limit') === '100',
  { timeout: 8000 });
  await drawer.getByRole('button', { name: 'Retry' }).click();
  assert.equal((await historyRetry).status(), 200, 'Retry should reload the canonical history list');
  await page.waitForFunction(() => !document.querySelector('#conversationManagerList')?.innerText.includes('Unable to load conversations'));
  const expectedOutage = failedResponses.findIndex(item => item.status === 503 && new URL(item.url).pathname.endsWith('/api/conversations'));
  assert.notEqual(expectedOutage, -1, 'the injected history outage should be observed as a failed response');
  failedResponses.splice(expectedOutage, 1);
  await page.locator('#closeDrawer').click();
  await page.evaluate(() => window.openModule('conversations'));
  await page.waitForFunction(() => document.querySelector('#modulePanel')?.dataset.surface === 'conversations');

  const create = page.waitForResponse(response =>
    response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/api/conversations'),
  { timeout: 8000 }).catch(error => error);
  const newChatButton = page.locator('#moduleBody [data-rp-new-chat]');
  await newChatButton.evaluate(button => button.addEventListener('click', () => { button.dataset.browserAuditClicked = 'true'; }, { once: true }));
  await newChatButton.click();
  const response = await create;
  if (response instanceof Error) {
    const runtime = await page.evaluate(() => ({
      bridgeCreateConversation: typeof window.vishnuChatBridge?.createConversation,
      legacyGlobalCreateConversation: typeof window.createConversation,
      newChatButtonCount: document.querySelectorAll('[data-rp-new-chat]').length,
      buttonText: document.querySelector('[data-rp-new-chat]')?.textContent?.trim(),
      buttonHandler: document.querySelector('[data-rp-new-chat]')?.onclick?.toString() || null,
      buttonClicked: document.querySelector('[data-rp-new-chat]')?.dataset.browserAuditClicked === 'true',
      composerDraft: document.querySelector('#message')?.value || '',
      turnInFlight: window.vishnuChatBridge?.turnInFlight,
      activeConversation: window.vishnuChatBridge?.currentConversationId,
      location: window.location.href,
      globalCreateSource: window.createConversation?.toString?.().slice(0, 220),
      bridgeCreateSource: window.vishnuChatBridge?.createConversation?.toString?.().slice(0, 220),
    }));
    throw new Error(`New chat did not call its canonical API: ${JSON.stringify({ runtime, errors, requests })}`, { cause: response });
  }
  assert.equal(response.status(), 200, 'New chat should create a canonical conversation through the authenticated API');
  const result = await response.json();
  assert.ok(result.conversation?.id, 'the created conversation must have a canonical ID');
  await page.waitForFunction(id => window.vishnuChatBridge?.current?.id === id, result.conversation.id);
  assert.equal(await page.locator('#message').isVisible(), true, 'New chat should return to the live composer');

  await page.evaluate(() => window.openModule('tools'));
  await page.waitForFunction(() => document.querySelector('#modulePanel')?.dataset.surface === 'tools');
  const useWebResearch = page.locator('#moduleBody [data-rp-tool-use="web-research"]').first();
  await useWebResearch.waitFor({ state: 'visible' });
  assert.equal(await useWebResearch.isDisabled(), false, 'an available Web research tool should offer Use in chat');
  const toolConversation = page.waitForResponse(response =>
    response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/api/conversations'),
  { timeout: 8000 }).catch(error => error);
  await useWebResearch.click();
  const toolResponse = await toolConversation;
  assert.ok(!(toolResponse instanceof Error), `Use in chat should create a conversation: ${toolResponse instanceof Error ? toolResponse.message : ''}`);
  assert.equal(toolResponse.status(), 200);
  const toolResult = await toolResponse.json();
  assert.ok(toolResult.conversation?.id);
  await page.waitForFunction(id => window.vishnuChatBridge?.current?.id === id, toolResult.conversation.id);
  await page.waitForFunction(() => document.querySelector('#message')?.value.includes('Use Web research for my next request'));
  assert.deepEqual(errors, [], 'New chat should not raise uncaught JavaScript errors');
  assert.equal(failedResponses.some(item => item.url.includes('/api/conversations')), false,
    `the canonical conversation action must not fail: ${JSON.stringify(failedResponses)}`);

  console.log(`Direct Home Conversations and Tools passed: history outage showed Retry and recovered, New chat created a canonical conversation, and Use in chat created another conversation with the requested tool draft. Other failed resource responses: ${JSON.stringify(failedResponses)}`);
} finally {
  await browser.close();
}
