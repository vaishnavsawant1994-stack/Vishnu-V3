import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const base=(process.env.PWA_PREVIEW_URL||'http://127.0.0.1:8771').replace(/\/$/,'');
const model=process.env.LOCAL_AI_MODEL||'llama3.2';
const browser=await chromium.launch({
  headless:true,
  executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined,
});

try{
  const page=await browser.newPage({viewport:{width:1365,height:900},serviceWorkers:'block'});
  const errors=[];
  const externalRequests=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',request=>{
    const url=new URL(request.url());
    const isLocal=url.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(url.hostname);
    const isStubbedGoogleScript=url.protocol==='https:'&&url.hostname==='accounts.google.com'&&url.pathname==='/gsi/client';
    if(url.protocol!=='data:'&&!isLocal&&!isStubbedGoogleScript)externalRequests.push(url.origin+url.pathname);
  });
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(url.hostname)){
      await route.continue();
      return;
    }
    if(url.protocol==='https:'&&url.hostname==='accounts.google.com'&&url.pathname==='/gsi/client'){
      await route.fulfill({status:200,contentType:'application/javascript',body:''});
      return;
    }
    await route.abort();
  });

  await page.goto(`${base}/web/`,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
  await page.waitForFunction(()=>document.querySelector('#devicePill')?.textContent==='Trusted device');
  const status=await page.evaluate(async()=>{
    const response=await fetch('/iphone/api/status',{credentials:'same-origin',headers:{Accept:'application/json'}});
    if(!response.ok)throw new Error(`Runtime status failed (${response.status})`);
    return response.json();
  });
  assert.equal(status.model?.primary_provider,'self_hosted','the live conversation must select Vishnu’s local provider');
  assert.equal(status.model?.provider?.private,true,'the selected model provider must be local/private');
  assert.equal(status.model?.provider?.model,model,'the runtime must use the expected locally installed model');

  await page.evaluate(()=>window.openModule('conversations'));
  const originalConversationId=await page.evaluate(()=>window.vishnuChatBridge.current?.id||null);
  const createResponsePromise=page.waitForResponse(response=>
    response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith('/api/conversations'),
  {timeout:30000});
  await page.locator('#moduleBody [data-rp-new-chat]').click();
  const createResponse=await createResponsePromise;
  assert.equal(createResponse.status(),200,'New chat should create a canonical conversation before Home sends.');
  const created=await createResponse.json();
  const conversationId=created.conversation?.id;
  assert.ok(conversationId,'the created conversation must have a canonical ID');
  assert.notEqual(conversationId,originalConversationId,'New chat must select its newly created conversation');
  await page.waitForFunction(id=>window.vishnuChatBridge?.current?.id===id,conversationId);
  const prompt='Reply with one short sentence confirming that this answer came from Vishnu’s local model. Do not use tools.';
  await page.locator('#message').fill(prompt);
  const turnResponsePromise=page.waitForResponse(response=>
    response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith('/api/voice/turn'),
  {timeout:180000}).then(async response=>({response,stream:await response.text()}));
  await page.locator('#sendButton').click();
  const {response:turnResponse,stream}=await turnResponsePromise;
  assert.equal(turnResponse.status(),200,'the canonical conversation turn should complete successfully');
  const request=turnResponse.request().postDataJSON();
  assert.equal(request.conversation_id,conversationId,'the real model request must target the selected saved conversation');
  assert.equal(request.transcript,prompt);
  assert.match(stream,/event: complete\ndata: /,'the Home stream should finish with a completed local-model response');
  assert.doesNotMatch(stream,/event: error\n/,'the local-model turn should not finish as an error');
  const completedEvent=[...stream.matchAll(/^event: complete\ndata: (.+)$/gm)].at(-1);
  assert.ok(completedEvent,'the completed Home turn should include its response payload');
  const result=JSON.parse(completedEvent[1]);
  assert.equal(result.conversation_id,conversationId,'the model reply should be saved to the selected conversation');
  const reply=String(result.reply||'').trim();
  assert.ok(reply.length>12,'the local provider should return a visible assistant answer');
  const assistant=page.locator('#messageStream .message-entry.assistant').last();
  await assistant.waitFor({state:'visible',timeout:30000});
  await page.waitForFunction(id=>{
    const thread=window.vishnuChatBridge?.current;
    return thread?.id===id&&(thread.events||[]).some(event=>event.kind==='assistant_message');
  },conversationId,{timeout:30000});
  assert.ok((await assistant.innerText()).trim().includes(reply),
    'the canonical assistant message should match the real model response');
  assert.doesNotMatch(reply,/That tool is unavailable|model provider is unavailable|Response incomplete/i,
    'the streamed answer should be complete rather than a runtime error');

  await page.reload({waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
  await page.waitForFunction(()=>document.querySelector('#devicePill')?.textContent==='Trusted device');
  await page.evaluate(id=>window.vishnuChatBridge.openConversation(id),conversationId);
  await page.waitForFunction(id=>window.vishnuChatBridge?.current?.id===id&&
    (window.vishnuChatBridge.current.events||[]).some(event=>event.kind==='assistant_message'),conversationId);
  assert.match(await page.locator('#messageStream').innerText(),/Reply with one short sentence/,
    'the sent user turn should persist in canonical conversation history');
  assert.ok((await page.locator('#messageStream').innerText()).includes(reply),
    'the real provider answer should persist and reload from canonical conversation history');
  assert.deepEqual(errors,[],'the live local-model conversation should not raise browser errors');
  assert.deepEqual(externalRequests,[],'no external browser requests should escape the local fixture');
  console.log(`Direct Home local-model conversation passed: ${model} answered a real streamed Home turn; the user and assistant messages reloaded from canonical history, with the external login script intercepted before network access.`);
}finally{
  await browser.close();
}
