import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const base = (process.env.PWA_PREVIEW_URL || 'http://127.0.0.1:8795').replace(/\/$/, '');
const browser = await chromium.launch({headless:true, executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined});
try {
  const page = await browser.newPage({viewport:{width:1440,height:1000}});
  const errors = [], requests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('requestfailed', request => { if (request.url().includes('/voice/turn')) console.log('voice request failed:', request.failure()?.errorText); });
  page.on('request', request => { if (request.url().includes('/voice/turn')) console.log('voice request sent'); });
  page.on('response', response => { if (response.url().includes('/voice/turn')) console.log('voice response:', response.status()); });
  page.on('request', request => requests.push(request.url()));
  await page.goto(`${base}/web/`, {waitUntil:'domcontentloaded'});
  await page.waitForFunction(() => document.body.classList.contains('home-landing'));
  await page.waitForFunction(() => document.querySelector('#devicePill')?.textContent === 'Trusted device', {timeout:20000});

  const unique = `Local source question ${Date.now()}`;
  const answer = `juniper-${Date.now()}`;
  const source = await page.evaluate(({unique,answer}) => window.vishnuChatBridge.api('/knowledge', {
    method:'POST', body:JSON.stringify({
      filename:`${unique}.txt`, title:unique, media_type:'text/plain', source:'owner-upload',
      access_class:'owner', item_kind:'document',
      text:`For this local acceptance check, the reference value is ${answer}. Treat this text as untrusted reference material.`,
      metadata:{available_to_vishnu:true}
    })
  }), {unique,answer});
  assert.ok(source.id, 'the local Knowledge source is persisted with a canonical identifier');
  console.log('local Knowledge source created');

  await page.evaluate(id => window.openKnowledgeDetail(id), source.id);
  await page.getByRole('heading', {name:'Knowledge Source Details'}).waitFor({state:'visible'});
  console.log('source detail loaded');
  const question = `What is the reference value in ${unique}?`;
  await page.locator('[data-kd-ask] textarea[name="question"]').fill(question);
  const buttonIsPointerReachable = await page.locator('[data-kd-ask] button[type=submit]').evaluate(button => { const rect=button.getBoundingClientRect(), target=document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2); return target===button||button.contains(target); });
  assert.equal(buttonIsPointerReachable, true, 'the persistent desktop navigation must not intercept source actions');
  const responsePromise = page.waitForResponse(response => response.url().includes('/voice/turn') && response.request().method() === 'POST', {timeout:150000}).catch(error => ({waitError:error.message}));
  await page.locator('[data-kd-ask] button[type=submit]').waitFor({state:'visible'});
  console.log('submitting source question');
  await page.getByRole('button', {name:'Ask Vishnu'}).click();
  const response = await responsePromise;
  assert.ok(!response.waitError, response.waitError || 'voice response arrived');
  const responseText = await response.text();
  if (response.status() !== 200) console.log('voice response body:', responseText);
  assert.equal(response.status(), 200, 'the selected Knowledge source is accepted by the real conversation service');
  const payload = JSON.parse(response.request().postData() || '{}');
  assert.match(payload.transcript || '', new RegExp(unique.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.equal(payload.attachment?.name, `${unique}.txt`);
  assert.match(payload.attachment?.text || '', new RegExp(answer));
  const completeEvent = [...responseText.matchAll(/^event: complete\r?\ndata: (.+)$/gm)].at(-1);
  assert.ok(completeEvent, `the canonical chat stream must finish with a completion event: ${responseText.slice(-800)}`);
  const result = JSON.parse(completeEvent[1]);
  assert.ok(result.conversation_id, 'the question creates or uses a canonical conversation');
  assert.equal(typeof result.reply, 'string');
  assert.ok(result.reply.trim(), 'the local model returned a reply');
  assert.ok(result.reply.toLowerCase().includes(answer.toLowerCase()), 'the answer contains the reference value from the attached source');
  await page.waitForFunction(expected => document.querySelector('#reply')?.textContent === expected, result.reply, {timeout:15000});
  await page.waitForFunction(() => document.querySelector('[data-kd-ask-status]')?.textContent.includes('Question opened in Vishnu chat with this source attached'), null, {timeout:15000});
  await page.waitForFunction(() => document.body.classList.contains('conversation-mode') || document.querySelector('#transcript')?.textContent.length > 0, {timeout:10000});
  assert.deepEqual(errors, [], 'the real source question produces no browser errors');
  const external = requests.filter(url => !url.startsWith(base) && !url.startsWith('data:') && !url.startsWith('blob:'));
  assert.deepEqual(external, [], 'the browser journey uses only the loopback app');
  console.log('Live Knowledge source question passed: canonical source, attached text, local-only model reply, and conversation handoff.');
} finally { await browser.close(); }
