/* Browser regression for P2-02A using owner-scoped API fixtures.
 * UI qualification only: does not assert real-provider or physical-device acceptance.
 */
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {chromium} from 'playwright';
await mkdir('artifacts/p202',{recursive:true});
const browser=await chromium.launch({headless:true});
const base=process.env.PWA_PREVIEW_URL||'http://127.0.0.1:4173';
const errors=[];
const createdAt=new Date().toISOString();
const convo={id:'personal-1',title:'My daily planning',updated_at:createdAt,preview:'Can you plan my day?'};
const events=[
 {event_id:'u-1',kind:'user_message',payload:{text:'Can you plan my day?'},created_at:createdAt},
 {event_id:'a-1',kind:'assistant_message',payload:{text:'## Your Plan for Today\n9:00 – 10:00 - Focused work\n10:00 – 10:30 - Take a break\n11:00 – 12:00 - Personal projects\nAdjust any block for your actual commitments.'},created_at:createdAt}
];
let conversations=[convo],active={conversation:convo,events},creates=0,turns=0,modelState='ready',retryRequestIds=[],retryOutageSent=false,streamRequests=0,cancelledRequestIds=[],partialRequestIds=[];
const parsePath=url=>new URL(url).pathname.replace(/^\/(?:iphone|web)\/api/,'');
async function fixture(route){
 const req=route.request(),path=parsePath(req.url()),method=req.method();
 if(path==='/status')return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({owner_display_name:'Mira Chen',model:{state:modelState},conversation:active,conversations,memory_count:0,active_qualification:true})});
 let data={};
 if(path==='/preferences') data={};
 else if(path==='/projects'||path==='/projects?status=active')data={projects:[]};
 else if(path==='/conversations'&&method==='GET')data={conversations};
 else if(path==='/conversations'&&method==='POST'){
   creates++;
   const row={id:'personal-'+(creates+1),title:'New conversation',updated_at:new Date().toISOString()};
   conversations=[row,...conversations];active={conversation:row,events:[]};data=active;
 }
 else if(path.startsWith('/conversations/')&&method==='GET')data=active;
 else if(path.startsWith('/conversations/')&&path.endsWith('/activate'))data=active;
 else if(path==='/voice/turn'&&method==='POST'){
   turns++;if((req.headers()['accept']||'').includes('text/event-stream'))streamRequests++;const input=JSON.parse(req.postData()||'{}');
   if(input.transcript==='Cancel this Home response safely'){
     await new Promise(resolve=>setTimeout(resolve,700));
     return route.fulfill({status:200,contentType:'text/event-stream',body:'event: error\ndata: {"code":"turn_cancelled","message":"The response was cancelled."}\n\n'});
   }
   if(input.transcript==='Partial stream failure safely'){
     partialRequestIds.push(input.request_id);
     if(partialRequestIds.length===1){
       active.events.push({event_id:'user-partial-'+input.request_id,kind:'user_message',payload:{text:input.transcript},created_at:new Date().toISOString()});
       return route.fulfill({status:200,contentType:'text/event-stream',body:'event: delta\ndata: {"text":"This answer is only partial."}\n\nevent: error\ndata: {"code":"turn_failed","message":"The provider failed after partial output."}\n\n'});
     }
   }
   if(input.transcript==='Retry this Home message safely'){
     retryRequestIds.push(input.request_id);
     if(!retryOutageSent){retryOutageSent=true;return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({detail:{code:'provider_unavailable',message:'The configured model provider is unavailable.'}})});}
   }
   active.events.push({event_id:'user-new-'+turns,kind:'user_message',payload:{text:input.transcript},created_at:new Date().toISOString()});
   active.events.push({event_id:'assistant-new-'+turns,kind:'assistant_message',payload:{text:'Canonical Vishnu assistant reply'},created_at:new Date().toISOString()});
   data={conversation_id:active.conversation.id,conversation_title:active.conversation.title,reply:'Canonical Vishnu assistant reply',status:'completed'};
   if((req.headers()['accept']||'').includes('text/event-stream'))return route.fulfill({status:200,contentType:'text/event-stream',body:'event: delta\ndata: {"text":"Canonical Vishnu "}\n\nevent: delta\ndata: {"text":"assistant reply"}\n\nevent: complete\ndata: '+JSON.stringify(data)+'\n\n'});
 }
 else if(path==='/voice/operation/cancel'&&method==='POST'){
   const input=JSON.parse(req.postData()||'{}');cancelledRequestIds.push(input.request_id);data={cancelled:true,request_id:input.request_id};
 }
 else if(path==='/everyday/active'||path==='/everyday/timeline')data={items:[]};
 else if(path==='/access/options')data={passkey_available:false,password_available:false,google_available:false};
 return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data)});
}
try{
 const page=await browser.newPage({viewport:{width:1440,height:900},serviceWorkers:'block',hasTouch:false});
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('https://accounts.google.com/gsi/client',route=>route.fulfill({status:200,contentType:'application/javascript',body:''}));
 await page.route('**/web/api/**',fixture);
 await page.route('**/iphone/api/**',fixture);
 await page.goto(base+'/iphone/',{waitUntil:'commit',timeout:60000});
 // Vishnu intentionally starts on Home; open the saved Personal conversation
 // using the canonical transport before testing the dedicated Chat screen.
 await page.waitForFunction(()=>window.vishnuChatBridge&&document.body.classList.contains('home-landing'));
 await page.evaluate(async()=>{await window.vishnuChatBridge.openModule('home');await window.vishnuChatBridge.openConversation('personal-1')});
 await page.waitForFunction(()=>document.body.classList.contains('p202-personal-chat'),null,{timeout:20000});
 await page.locator('#p202Header').waitFor({state:'visible'});
 assert.equal(await page.locator('#p202Header .p202-conversation-name').innerText(),'My daily planning');
 assert.match(await page.locator('#p202Header .p202-context').innerText(),/Personal Conversation/);
 assert.equal(await page.locator('#neuralCanvas').count(),1,'canonical live neural canvas reused');
 assert.equal(await page.locator('#p202MobileNav').isVisible(),false,'mobile tabs hidden on desktop');
 assert.equal(await page.locator('#conversationsDrawerTitle').innerText(),'Chats');
 assert.equal(await page.locator('#p202Header').isVisible(),true);
 assert.equal(await page.locator('#messageStream .message-entry').count(),2,'canonical conversation history renders');
 assert.match(await page.locator('#messageStream').innerText(),/Can you plan my day/);
 await page.evaluate(()=>globalThis.vishnuStreamReply('Streaming reply preview'));
 assert.match(await page.locator('#messageStream').innerText(),/Streaming reply preview/,'partial assistant text appears in the live conversation transcript');
 await page.evaluate(()=>globalThis.vishnuFinishStreamReply());
 assert.doesNotMatch(await page.locator('#messageStream').innerText(),/Streaming reply preview/,'temporary streaming bubble is removed before the canonical reply renders');
 assert.equal(await page.locator('.p202-plan-card').count(),1,'structured plan based only on real assistant message');
 assert.equal(await page.locator('.p202-plan-row').count(),3);
 assert.equal(await page.locator('.p202-followup').count(),3);
 assert.equal(await page.locator('#chatDetailDesktop').isVisible(),false,'no mandatory Work/Project details panel');
 const followups={
  meetings:/actual meetings.*Ask for commitments/,
  personal:/include more personal time/,
  shorter:/concise version.*previous answer/
 };
 for(const [id,expected] of Object.entries(followups)){
  const sendsBefore=turns;
  await page.locator(`[data-p202-followup="${id}"]`).click();
  assert.match(await page.locator('#message').inputValue(),expected,`${id} follow-up should prepare an editable contextual prompt`);
  assert.equal(turns,sendsBefore,`${id} follow-up must not send automatically`);
 }
 await page.locator('#message').fill('');
 await page.locator('#p202ModelPlacement .p202-model').click();
 await page.locator('#p202ModelDialog').waitFor();
 assert.match(await page.locator('#p202ModelDialog').innerText(),/configured AI routing/);
 modelState='unavailable';
 const refreshedStatus=page.waitForResponse(response=>response.request().method()==='GET'&&new URL(response.url()).pathname.endsWith('/api/status'));
 await page.locator('#p202ModelDialog').getByRole('button',{name:'Refresh status'}).click();
 assert.equal((await refreshedStatus).status(),200,'Refresh status should reread the canonical runtime status');
 assert.match(await page.locator('#p202ModelStatus').innerText(),/Configured model state: unavailable/,'availability should reflect the latest runtime state');
 const settingsPage=await browser.newPage({viewport:{width:1280,height:800},serviceWorkers:'block'});
 await settingsPage.route('**/iphone/api/**',fixture);
 await settingsPage.route('**/web/api/**',fixture);
 await settingsPage.route('https://accounts.google.com/gsi/client',route=>route.fulfill({status:200,contentType:'application/javascript',body:''}));
 await settingsPage.goto(base+'/iphone/',{waitUntil:'commit'});
 await settingsPage.waitForFunction(()=>window.vishnuChatBridge&&document.body.classList.contains('home-landing'));
 await settingsPage.evaluate(()=>window.vishnuChatBridge.openConversation('personal-1'));
 await settingsPage.waitForFunction(()=>document.body.classList.contains('p202-personal-chat'));
 await settingsPage.locator('#p202ModelPlacement .p202-model').click();
 await settingsPage.locator('#p202ModelDialog').getByRole('button',{name:'AI Settings'}).click();
 await settingsPage.waitForFunction(()=>document.querySelector('#modulePanel')?.dataset.surface==='settings');
 await settingsPage.locator('#moduleBody h2').filter({hasText:'Models & Intelligence'}).waitFor({state:'visible'});
 await settingsPage.close();
 await page.locator('#p202ModelDialog').evaluate(dialog=>dialog.close());
 await page.locator('#p202ModelDialog').waitFor({state:'detached'});
 await page.waitForFunction(()=>document.body.classList.contains('p202-personal-chat'));
 await page.locator('#attachmentButton').click();
 await page.locator('#p202AttachmentDialog').waitFor();
 assert.match(await page.locator('#p202AttachmentDialog').innerText(),/Knowledge Library/);
 assert.match(await page.locator('#p202AttachmentDialog').innerText(),/Attach to this conversation/);
 assert.match(await page.locator('#p202AttachmentDialog').innerText(),/not added to Knowledge/i);
 await page.locator('#p202AttachmentDialog').getByText('Cancel').click();
 for(const [width,height] of [[320,650],[375,812],[390,844],[430,932],[768,1024],[1024,768],[1280,800],[1440,900],[1920,1080]]){
   await page.setViewportSize({width,height});
   const layout=await page.evaluate(()=>{
     const bb=s=>{const r=document.querySelector(s).getBoundingClientRect();return{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}};
     return {scrollWidth:document.documentElement.scrollWidth,composer:bb('#composer'),header:bb('#p202Header'),stream:bb('#messageStream')};
   });
   assert.ok(layout.scrollWidth<=width+1,'no horizontal overflow at '+width);
   assert.ok(layout.composer.left>=-1&&layout.composer.right<=width+1,'composer in viewport '+width);
   assert.ok(layout.stream.height>150,'readable transcript height at '+width);
   if(width<=760){
     assert.equal(await page.locator('#p202MobileNav').isVisible(),true,'five mobile tabs visible '+width);
     assert.equal(await page.locator('#p202MobileNav button').count(),5);
     assert.equal(await page.locator('#p202MobileNav [aria-current="page"]').count(),1);
   }
   if([390,768,1440].includes(width))await page.screenshot({path:'artifacts/p202/personal-'+width+'.png',fullPage:true});
 }
 await page.setViewportSize({width:390,height:844});
 await page.locator('#message').fill('A follow up');
 await page.locator('#message').press('Enter');
 await page.locator('#messageStream .message-entry.assistant').filter({hasText:'Canonical Vishnu assistant reply'}).last().waitFor({state:'visible',timeout:10000});
 assert.equal(turns,1,'one canonical server turn');
 assert.equal(streamRequests,1,'Home chat requests authenticated SSE streaming');
 assert.equal(active.conversation.id,'personal-1','conversation ID preserved');
 assert.equal(await page.locator('.p202-plan-card').count(),1,'existing plan card survives refreshed message rendering');
 await page.locator('#message').fill('Retry this Home message safely');
 const failedSend=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith('/api/voice/turn'));
 await page.locator('#sendButton').click();
 assert.equal((await failedSend).status(),503,'provider outage is shown as a failed message');
 await page.waitForFunction(()=>document.querySelectorAll('#messageStream .message-entry.assistant').length>=3,null,{timeout:10000});
 assert.equal(retryRequestIds.length,2,'exactly one request and one retry were sent');
 assert.ok(retryRequestIds[0],'the request has an idempotency key');
 assert.equal(retryRequestIds[1],retryRequestIds[0],'Retry reuses the same idempotency key');
 assert.equal(active.events.filter(event=>event.kind==='user_message'&&event.payload?.text==='Retry this Home message safely').length,1,'the accepted retry persists only one user turn');
 assert.equal(await page.locator('#message').inputValue(),'','successful retry clears the retained draft');
 await page.locator('#message').fill('Cancel this Home response safely');
 const cancelTurnRequest=page.waitForRequest(request=>request.method()==='POST'&&new URL(request.url()).pathname.endsWith('/api/voice/turn'));
 await page.locator('#sendButton').click();
 const activeTurnRequest=await cancelTurnRequest;
 const activeRequestId=JSON.parse(activeTurnRequest.postData()||'{}').request_id;
 const cancelButton=page.getByRole('button',{name:'Cancel current response'});
 await cancelButton.waitFor({state:'visible'});
 const cancelRequest=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith('/api/voice/operation/cancel'));
 await cancelButton.click();
 assert.equal((await cancelRequest).status(),200,'Stop response should use the canonical operation-cancel route');
 await page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith('/api/voice/turn'));
 await page.getByText('Response cancelled. Your message is available to edit and send again.',{exact:true}).waitFor();
 assert.deepEqual(cancelledRequestIds,[activeRequestId],'cancellation must be bound to the active canonical request ID');
 assert.equal(await page.locator('#message').inputValue(),'Cancel this Home response safely','cancelled prompt should be restored to the editable composer');
 assert.equal(await page.evaluate(()=>sessionStorage.getItem('personal-ai:v1:pending-turn')),null,'cancelled request identity must be cleared so it is not replayed');
 await page.locator('#message').fill('');
 await page.locator('#message').fill('Partial stream failure safely');
 const partialTurnRequest=page.waitForRequest(request=>request.method()==='POST'&&new URL(request.url()).pathname.endsWith('/api/voice/turn'));
 await page.locator('#sendButton').click();
 const firstPartialRequest=await partialTurnRequest;
 const partialRequestId=JSON.parse(firstPartialRequest.postData()||'{}').request_id;
 await page.locator('#messageStream .message-entry.partial').waitFor();
 assert.match(await page.locator('#messageStream .message-entry.partial').innerText(),/This answer is only partial/,
   'partial streamed text stays visible and is marked incomplete');
 assert.match(await page.locator('#messageStream .message-entry.partial').innerText(),/not a completed Vishnu answer/,
   'partial text is not presented as a canonical completed reply');
 assert.equal(partialRequestIds.length,1,'the partial-output failure must not trigger automatic retries');
 assert.equal(await page.locator('#messageStream .message-entry.system').count(),0,
   'provider failure must not be mislabeled as an approval rejection');
 assert.equal(await page.locator('#message').inputValue(),'Partial stream failure safely',
   'failed prompt remains available for review');
 const partialRetry=page.getByRole('button',{name:'Send as a new turn'});
 await partialRetry.waitFor();
 const newTurnRequest=page.waitForRequest(request=>request.method()==='POST'&&new URL(request.url()).pathname.endsWith('/api/voice/turn'));
 await partialRetry.click();
 const retryDialog=page.getByRole('dialog');
 await retryDialog.getByRole('heading',{name:'Start a new turn?'}).waitFor();
 assert.match(await retryDialog.innerText(),/could repeat an action/i,'retry confirmation explains possible repeated actions');
 await retryDialog.getByRole('button',{name:'Send as a new turn'}).click();
 const retriedTurn=await newTurnRequest;
 const newRequestId=JSON.parse(retriedTurn.postData()||'{}').request_id;
 assert.notEqual(newRequestId,partialRequestId,'explicit retry starts a new canonical turn instead of replaying a failed request ID');
 assert.deepEqual(partialRequestIds,[partialRequestId,newRequestId],'the explicit retry sends exactly one new logical turn');
 await page.locator('#messageStream .message-entry.assistant').filter({hasText:'Canonical Vishnu assistant reply'}).last().waitFor();
 assert.equal(await page.evaluate(()=>sessionStorage.getItem('personal-ai:v1:pending-turn')),null,
   'successful new turn clears its retry identity');
 await page.locator('#message').fill('');
 await page.locator('#p202Header .p202-context').evaluate(node=>node.scrollIntoView({block:'center',inline:'nearest'}));
 await page.locator('#p202Header .p202-context').click();
 await page.getByText(/No active projects are available|Create a project first/).first().waitFor({timeout:10000});
 assert.equal(active.conversation.id,'personal-1','context picker does not silently move personal chat');
 // The Personal UI is only a presentation surface: a canonical Project
 // context must not be relabeled as a Personal Conversation.
 await page.evaluate(()=>document.querySelector('#vContextChip span').textContent='Project · Private Workspace');
 await page.waitForFunction(()=>!document.body.classList.contains('p202-personal-chat'));
 assert.equal(await page.locator('#p202Header').isVisible(),false,'Project context hides Personal-only controls');
 await page.evaluate(()=>document.querySelector('#vContextChip span').textContent='General chat · No project context');
 await page.waitForFunction(()=>document.body.classList.contains('p202-personal-chat'));
 // Canonical New Chat leaves the previous conversation and its messages intact.
 await page.evaluate(()=>window.vishnuChatBridge.createConversation());
 await page.waitForFunction(()=>document.body.classList.contains('chat-new-empty'));
 await page.locator('#p202Welcome').waitFor({state:'visible'});
 assert.equal(await page.locator('#p202Welcome .p202-prompt').count(),4,'new chat offers four personal prompts');
 assert.equal(active.conversation.id,'personal-2','new Personal conversation was persisted');
 await page.locator('#p202Welcome .p202-prompt').first().click();
 assert.match(await page.locator('#message').inputValue(),/organize my day/i,'starter prepares an editable draft, not a tool action');
 assert.equal(turns,6,'the flow uses one initial turn, one provider retry, one cancellation, and one confirmed new turn after partial failure; choosing a suggestion sends nothing');
 await page.locator('#message').fill('');
 await page.screenshot({path:'artifacts/p202/personal-empty-mobile.png',fullPage:true});
 await page.evaluate(()=>window.vishnuChatBridge.openModule('home'));
 await page.waitForFunction(()=>!document.body.classList.contains('p202-personal-chat'));
 assert.equal(await page.locator('#p202Header').isVisible(),false,'Chat header fully hidden on Home');
 assert.equal(await page.locator('#p202MobileNav').isVisible(),false,'Chat-only mobile tabs do not leak into Home');
 assert.equal(await page.locator('#p202ModelPlacement').isVisible(),false,'Chat model control not shown on Home');
 assert.deepEqual(errors,[],'no uncaught browser exceptions');
 console.log('P2-02A Personal Chat passed: all three plan follow-ups prepared editable drafts without sending, alongside streaming, retry, cancellation, partial output, context, and responsive checks.');
}finally{await browser.close()}
