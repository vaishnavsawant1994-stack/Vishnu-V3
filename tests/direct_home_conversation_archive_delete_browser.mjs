import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8796').replace(/\/$/, '');
const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH
    ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH }
    : {}),
});

try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${base}/web/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device');
  await page.evaluate(() => window.openModule('conversations'));
  await page.waitForFunction(() => document.querySelector('#modulePanel')?.dataset.surface === 'conversations');
  const createPromise = page.waitForResponse(response =>
    response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/api/conversations'),
  );
  await page.evaluate(() => window.vishnuChatBridge.createConversation());
  const created = await createPromise;
  assert.equal(created.status(), 200);
  const id = (await created.json()).conversation.id;
  assert.ok(id);
  await page.waitForFunction(conversationId => window.vishnuChatBridge.current?.id === conversationId, id);
  await page.waitForFunction(() => !document.body.classList.contains('home-landing'));

  const openDetails = async () => {
    const panel = page.locator('#chatDetailMobile');
    if (!(await panel.evaluate(element => element.classList.contains('open')))) {
      await page.locator('#p202Header .p202-more').click();
    }
    await page.waitForFunction(() => document.querySelector('#chatDetailMobile')?.classList.contains('open'));
  };
  const confirm = async expected => {
    await page.locator('#actionDialog').waitFor({ state: 'visible' });
    assert.match(await page.locator('#actionDialogMessage').textContent(), expected);
  };

  await openDetails();
  await page.locator('#chatDetailMobile [data-chat-detail="archive"]').click();
  await confirm(/Archive this conversation\?/i);
  await page.locator('#actionDialogCancel').click();
  let rows = await page.evaluate(() => window.vishnuChatBridge.api('/conversations?include_closed=true'));
  assert.equal(rows.conversations.find(row => row.id === id)?.closed_at, null,
    'canceling archive must preserve the conversation');

  const archiveRequest = page.waitForResponse(response =>
    response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith(`/api/conversations/${id}/archive`),
  );
  await page.locator('#chatDetailMobile [data-chat-detail="archive"]').click();
  await confirm(/Archive this conversation\?/i);
  await page.locator('#actionDialogSubmit').click();
  assert.equal((await archiveRequest).status(), 200);
  await page.waitForFunction(conversationId => window.vishnuChatBridge.current?.id !== conversationId, id);
  rows = await page.evaluate(() => window.vishnuChatBridge.api('/conversations?include_closed=true'));
  assert.ok(rows.conversations.find(row => row.id === id)?.closed_at,
    'confirmed archive must preserve history and set its closed timestamp');

  const deletedId = await page.evaluate(() => window.vishnuChatBridge.current?.id);
  assert.ok(deletedId && deletedId !== id, 'archiving must leave a new active conversation');
  await openDetails();
  await page.locator('#chatDetailMobile [data-chat-detail="delete"]').click();
  await confirm(/Permanently delete/i);
  assert.match(await page.locator('#actionDialogMessage').textContent(),
    /does not delete separately saved Memories or Knowledge/i);
  await page.locator('#actionDialogCancel').click();
  const preserved = await page.evaluate(async conversationId => {
    return (await window.vishnuChatBridge.api(`/conversations/${encodeURIComponent(conversationId)}`)).conversation.id;
  }, deletedId);
  assert.equal(preserved, deletedId, 'canceling delete must preserve the conversation');

  const deleteRequest = page.waitForResponse(response =>
    response.request().method() === 'DELETE' && new URL(response.url()).pathname.endsWith(`/api/conversations/${deletedId}`),
  );
  await openDetails();
  await page.locator('#chatDetailMobile [data-chat-detail="delete"]').click();
  await confirm(/Permanently delete/i);
  await page.locator('#actionDialogSubmit').click();
  const deletion = await deleteRequest;
  assert.equal(deletion.status(), 200);
  assert.equal(new URL(deletion.url()).searchParams.get('confirm'), 'true');
  rows = await page.evaluate(() => window.vishnuChatBridge.api('/conversations?include_closed=true'));
  assert.equal(rows.conversations.some(row => row.id === deletedId), false);
  const gone = await page.evaluate(async conversationId => {
    try { await window.vishnuChatBridge.api(`/conversations/${encodeURIComponent(conversationId)}`); return false; }
    catch (error) { return error.status === 404; }
  }, deletedId);
  assert.equal(gone, true, 'confirmed delete must make this isolated synthetic conversation unreadable');

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.evaluate(() => window.openModule('conversations'));
  await page.waitForFunction(() => document.querySelector('#modulePanel')?.dataset.surface === 'conversations');
  const desktopCreate = page.waitForResponse(response =>
    response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/api/conversations'),
  );
  await page.evaluate(() => window.vishnuChatBridge.createConversation());
  assert.equal((await desktopCreate).status(), 200);
  await page.waitForFunction(conversationId => window.vishnuChatBridge.current?.id !== conversationId, deletedId);
  await page.waitForFunction(() => !document.body.classList.contains('home-landing'));
  const desktopOptions = page.locator('#p202Header .p202-more');
  await desktopOptions.waitFor({ state: 'visible' });
  for (const width of [1280, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    const desktopHit = await desktopOptions.evaluate(button => {
      const rect = button.getBoundingClientRect();
      const target = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return target === button || button.contains(target);
    });
    assert.equal(desktopHit, true, `desktop utility controls must not cover Conversation options at ${width}px`);
  }
  await desktopOptions.click();
  await page.locator('#chatDetailDesktop').waitFor({ state: 'visible' });
  await page.locator('#chatDetailDesktop [data-chat-detail="archive"]').click();
  await confirm(/Archive this conversation\?/i);
  await page.locator('#actionDialogCancel').click();
  await page.locator('#chatDetailDesktop [data-chat-detail="delete"]').click();
  await confirm(/Permanently delete/i);
  await page.locator('#actionDialogCancel').click();
  assert.deepEqual(errors, []);
  console.log('Direct Home conversation lifecycle passed on phone and desktop: mobile archive/delete outcomes are verified, and desktop options are reachable with cancel-without-write confirmations.');
} finally {
  await browser.close();
}
