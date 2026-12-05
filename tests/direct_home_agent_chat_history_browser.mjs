import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url);
const { chromium }=require('playwright');
const base=(process.env.PWA_PREVIEW_URL||'http://127.0.0.1:8779').replace(/\/$/,'');
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined});
try {
  const page=await browser.newPage({viewport:{width:1365,height:900}});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(`${base}/web/`,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
  await page.waitForFunction(()=>document.querySelector('#devicePill')?.textContent==='Trusted device',{timeout:20000});
  await page.evaluate(()=>window.openModule('labs-directory'));
  await page.getByRole('button',{name:'Open Agents'}).click();
  await page.waitForURL(/\/web\/agents\.html$/);
  const catalog=await page.evaluate(async()=>{const response=await fetch('/iphone/api/agents',{credentials:'same-origin'});if(!response.ok)throw new Error(`Agent catalog failed (${response.status})`);return response.json()});
  const agent=(catalog.agents||[]).find(row=>row.role==='coding')||catalog.agents?.[0];
  assert.ok(agent?.id,'Direct Home should expose a canonical Agent for the chat history journey');
  const stamp=Date.now();
  const project=await page.evaluate(async name=>{const response=await fetch('/iphone/api/projects',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({name,goal:'Verify saved Agent chat selection.'})});const data=await response.json();if(!response.ok)throw new Error(data.detail?.message||data.detail||`Project create failed (${response.status})`);return data.project},`Agent chat history ${stamp}`);
  assert.ok(project?.id,'the isolated chat must bind to a canonical Project');
  const instance=await page.evaluate(async({agentId,projectId})=>{const response=await fetch(`/iphone/api/agents/${encodeURIComponent(agentId)}/instances`,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({project_id:projectId})});const data=await response.json();if(!response.ok)throw new Error(data.detail?.message||data.detail||`Agent instance setup failed (${response.status})`);return data},{agentId:agent.id,projectId:project.id});
  assert.equal(instance?.project_id,project.id,'the chat Project must be assigned to the selected Agent');
  await page.reload({waitUntil:'domcontentloaded'});
  await page.locator('[data-detail-tab="chat"]').waitFor();
  const createConversation=async title=>page.evaluate(async({agentId,projectId,title})=>{const response=await fetch(`/iphone/api/agents/${encodeURIComponent(agentId)}/conversations`,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({project_id:projectId,title})});const data=await response.json();if(!response.ok)throw new Error(data.detail?.message||data.detail||`Conversation create failed (${response.status})`);return data.conversation},{agentId:agent.id,projectId:project.id,title});
  const older=await createConversation(`Earlier chat ${stamp}`);
  const recent=await createConversation(`Recent chat ${stamp}`);
  await page.locator('[data-detail-tab="chat"]').waitFor();
  await page.locator('[data-detail-tab="chat"]').click();
  await page.locator('#chatProjectSelect').selectOption(project.id);
  const selector=page.locator('#chatThreadSelect');
  await selector.waitFor();
  await page.locator(`#chatThreadSelect option[value="${older.id}"]`).waitFor({state:'attached'});
  await page.locator(`#chatThreadSelect option[value="${recent.id}"]`).waitFor({state:'attached'});
  assert.equal(await selector.isVisible(),true,'saved Agent chats must be visible and selectable');
  const recentRead=page.waitForResponse(response=>response.request().method()==='GET'&&new URL(response.url()).pathname.endsWith(`/api/agents/conversations/${recent.id}`));
  await selector.selectOption(recent.id);
  await recentRead;
  assert.equal(await selector.inputValue(),recent.id,'choosing a saved chat should load that canonical conversation');
  const newChatResponse=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith(`/api/agents/${agent.id}/conversations`));
  await page.getByRole('button',{name:'＋ New Chat'}).click();
  const createdResponse=await newChatResponse;
  assert.equal(createdResponse.status(),201,'New Chat should create a canonical Project-bound conversation');
  const created=await createdResponse.json();
  const newId=created.conversation.id;
  await page.locator(`#chatThreadSelect option[value="${newId}"]`).waitFor({state:'attached'});
  await page.waitForFunction(id=>document.querySelector('#chatThreadSelect')?.value===id,newId);
  assert.equal(await selector.inputValue(),newId,'new conversation should become the selected saved chat');
  const chatPrompt='Keep my Agent question retryable after a provider outage.';
  const chatInput=page.locator('#agentChatInput');
  let sendAttempts=0;
  const messagePath=`**/api/agents/conversations/${newId}/messages`;
  await page.route(messagePath,async route=>{
    sendAttempts++;
    const request=route.request().postDataJSON();
    assert.equal(request.prompt,chatPrompt,'retry must send the same retained prompt');
    if(sendAttempts===1){
      await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({detail:{code:'provider_unavailable',message:'The selected model provider is unavailable.'}})});
      return;
    }
    const stamp=new Date().toISOString();
    await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({
      conversation:{...created.conversation,updated_at:stamp},
      user_message:{id:'agentmsg_retry_user',conversation_id:newId,role:'user',content:chatPrompt,created_at:stamp},
      assistant_message:{id:'agentmsg_retry_reply',conversation_id:newId,role:'assistant',content:'Direct Home retry reply.',provider:'test-provider',model_id:'test-model',created_at:stamp},
      model_output_authority:false,tool_execution_authority:false,completion_authority:false
    })});
  });
  await chatInput.fill(chatPrompt);
  const firstSend=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith(`/api/agents/conversations/${newId}/messages`));
  await page.locator('#agentChatForm button[type="submit"]').click();
  assert.equal((await firstSend).status(),503,'provider outage should be reported as a failed send');
  await page.locator('#agentChatSendFailure').getByText(/Message wasn’t sent/).waitFor();
  assert.equal(await chatInput.inputValue(),chatPrompt,'failed Agent sends should retain the prompt in the composer');
  assert.equal(await page.locator('#chatMessages .aw-message.user').count(),0,'a failed send should not appear as a persisted conversation turn');
  const retryResponse=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith(`/api/agents/conversations/${newId}/messages`));
  await page.locator('#agentChatSendFailure').getByRole('button',{name:'Try again'}).click();
  assert.equal((await retryResponse).status(),200,'Try again should resubmit the retained message');
  await page.getByText('Direct Home retry reply.').waitFor();
  assert.equal(sendAttempts,2,'the retry should make exactly one second request');
  assert.equal(await chatInput.inputValue(),'','a successful retry should clear the composer');
  await page.unroute(messagePath);
  const olderRead=page.waitForResponse(response=>response.request().method()==='GET'&&new URL(response.url()).pathname.endsWith(`/api/agents/conversations/${older.id}`));
  await selector.selectOption(older.id);
  await olderRead;
  assert.equal(await selector.inputValue(),older.id,'the owner should be able to return to an earlier saved conversation');
  await page.setViewportSize({width:390,height:844});
  assert.equal(await selector.isVisible(),true,'saved chat selection must remain available at phone width');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth),false,'the chat history controls must not cause horizontal overflow on a phone');
  assert.deepEqual(errors,[],'Agent chat history selection should not raise browser errors');
  console.log('Direct Home Agent chat history passed: saved Project-scoped chats are selectable, new chats appear in history, provider errors retain the prompt, retry succeeds, and phone layout remains usable.');
} finally { await browser.close(); }
