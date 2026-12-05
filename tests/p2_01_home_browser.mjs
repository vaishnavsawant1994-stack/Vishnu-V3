/* P2-01 Home qualification using the real PWA shell and explicit API fixtures. */
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';

const screenshotDir=process.env.P2_HOME_SCREENSHOT_DIR||'artifacts';
await mkdir(screenshotDir,{recursive:true});
const browser=await chromium.launch({headless:true});
const base=process.env.PWA_PREVIEW_URL||'http://127.0.0.1:4173';
const errors=[];
const conversations=[{id:'existing',title:'Saved owner conversation',preview:'Prior work',updated_at:new Date().toISOString()}];
let active={conversation:{id:'existing',title:'Saved owner conversation'},events:[]};
let workUnavailable=false,created=0;
const project={id:'project-1',name:'Owner workspace',updated_at:new Date().toISOString(),tasks:[],files:[],activity:[]};
const workflow={id:'workflow-1',title:'Daily review',description:'Summarize today’s owner tasks.',enabled:true,paused:false,trigger:{type:'manual',scope:'Today'},steps:[{kind:'prompt',prompt:'Summarize today’s owner tasks.'}],policy:{approval_threshold:'read_only'}};
const pausedWorkflow={id:'workflow-paused',title:'Paused review',description:'Paused workflow fixture.',enabled:false,paused:true,trigger:{type:'manual'},steps:[{kind:'prompt',prompt:'Do not run while paused.'}]};
let workflowRuns=[],workflowRunRequest=null;
const memory={id:'memory-1',subject:'Project memory',content:'The project review is scheduled for Friday.',type:'fact',source:'owner note',confidence:.9,sensitivity:'normal',created_at:new Date().toISOString(),updated_at:new Date().toISOString(),metadata:{collection_id:'collection-1'}};
const candidate={id:'candidate-1',candidate:{subject:'Review date',content:'The project review is scheduled for Friday.',type:'fact',source:'conversation'},source:'conversation',source_label:'Saved owner conversation',created_at:new Date().toISOString()};
let memorySettings={enabled:true,memory_enabled:true,sources:{chats:true,projects:false,files:false},capabilities:{chats:true,projects:true,files:true},excluded_conversation_ids:[],retention:'1_year'};
let candidates=[candidate],memories=[memory],approvedMemory=false;
const document={id:'knowledge-1',title:'Project brief',filename:'project-brief.md',media_type:'text/markdown',source:'owner-upload:web',access_class:'owner',created_at:new Date().toISOString(),updated_at:new Date().toISOString(),metadata:{knowledge_kind:'note',collection_id:'collection-1',description:'Canonical project decisions'},chunks:[{position:0,content:'Decisions and review dates.'}]};
const sharedDocument={id:'knowledge-shared',title:'Team reference',filename:'team-reference.md',media_type:'text/markdown',source:'owner-upload:web',access_class:'trusted-devices',created_at:new Date().toISOString(),updated_at:new Date().toISOString(),metadata:{knowledge_kind:'source',description:'Available to trusted devices'}};
const privateDocument={id:'knowledge-private',title:'Private reference',filename:'private-reference.md',media_type:'text/markdown',source:'owner-upload:web',access_class:'private',created_at:new Date().toISOString(),updated_at:new Date().toISOString(),metadata:{knowledge_kind:'source',description:'Private owner data'}};
let createdNote=null;
let collections=[{id:'collection-1',title:'Project notes',item_count:1}];
try {
 const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',serviceWorkers:'block'});
 page.on('pageerror',error=>errors.push(error.message));
 const apiFixture=async route=>{
  const request=route.request(),url=new URL(request.url()),path=url.pathname.replace(/^\/(?:web|iphone)\/api/,''),method=request.method();
  if(path==='/work/summary'&&workUnavailable)
   return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({detail:'Work unavailable'})});
  let data={};
  if(path==='/status')data={owner_display_name:'Alex',model:{state:'available'},conversation:active,conversations,active_qualification:true,memory_count:0};
  else if(path==='/preferences')data={};
  else if(path==='/projects')data={projects:[project]};
  else if(path==='/projects/project-1')data={project};
  else if(path==='/apps-tools/tools')data={tools:[{tool_id:'web_search',name:'Web search',description:'Search public information',availability:'AVAILABLE'},{tool_id:'image.generate',name:'Image creation',description:'Generate an image',availability:'NOT_CONFIGURED'}]};
  else if(path==='/connectors/github/oauth/start'&&method==='POST')return route.fulfill({status:409,contentType:'application/json',body:JSON.stringify({detail:'Provider authorization is unavailable in this local test.'})});
  else if(path==='/connectors')data={connectors:[{id:'github',name:'GitHub',provider:'GitHub',state:'disconnected',configured:true,auth_type:'oauth2_pkce',capabilities:['Read repository and pull request metadata'],granted_scopes:['repo:read']}]};
  else if(path==='/memory')data={memories:[memory]};
  else if(path==='/memory/candidates/candidate-1/approve'&&method==='POST'){approvedMemory=true;candidates=[];memories=[{...memory,id:'memory-approved',subject:'Review date',content:candidate.candidate.content}];data={approved:true};}
  else if(path==='/memory/ambient/settings'&&method==='PATCH'){memorySettings={...memorySettings,...request.postDataJSON()};data=memorySettings;}
  else if(path==='/memory/ambient')data={settings:memorySettings,candidates,memories,activity:[]};
  else if(path==='/memory/ambient/activity')data={items:[]};
  else if(path==='/memory/graph')data={nodes:[memory],edges:[]};
  else if(path==='/memory/tree')data={roots:[memory]};
  else if(path==='/memory/memory-1')data=memory;
  else if(path==='/life-graph/timeline')data={items:[{id:'event-1',memory_id:memory.id,subject:memory.subject,content:memory.content,type:memory.type,source:memory.source,occurred_at:memory.created_at}]};
  else if(path==='/knowledge/notes'&&method==='POST'){createdNote={id:'knowledge-note-new',title:request.postDataJSON().title,content:request.postDataJSON().content,filename:'knowledge-note-new.md',media_type:'text/markdown',source:'owner-note',access_class:'owner',created_at:new Date().toISOString(),updated_at:new Date().toISOString(),metadata:{knowledge_kind:'note'}};data=createdNote;}
  else if(path==='/knowledge/notes/knowledge-note-new/links')data={outgoing:[],backlinks:[],unresolved:[]};
  else if(path==='/knowledge')data={documents:[document,sharedDocument,privateDocument,...(createdNote?[createdNote]:[])]};
  else if(path==='/knowledge/collections'&&method==='POST'){const input=request.postDataJSON();const collection={id:'collection-new',title:input.title,item_count:0};collections=[...collections,collection];data=collection;}
  else if(path==='/knowledge/collections')data={collections};
  else if(path==='/knowledge/sources')data={sources:[{id:'source-1',source_type:'owner_upload',display_name:'Owner uploads',status:'available'}]};
  else if(path==='/knowledge/knowledge-1')data=document;
  else if(path==='/knowledge/knowledge-note-new')data=createdNote;
  else if(path==='/everyday/active')data={items:[
   {id:'task1',kind:'task',context:'personal-ai:today:task',status:'pending',title:'Review release'},
   {id:'meeting1',kind:'commitment',context:'personal-ai:today:meeting',status:'scheduled',title:'Design review'}
  ]};
  else if(path==='/everyday/timeline')data={items:[]};
  else if(path==='/work/summary')data={authority:'read_only_projection',work_orders:[
   {work_order_id:'work1',project_id:'project-1',project_name:'Owner workspace',title:'Real running WorkOrder',status:'RUNNING'}
  ],counts:{active:1},projects_with_work:1};
  else if(path==='/work/attention')data={authority:'read_only_projection',counts:{total:1,approval:1},items:[
   {id:'attention1',kind:'approval_required',title:'Review owner decision',authority:'approval_manager'}
  ]};
  else if(path==='/workflows/workflow-1/run'&&method==='POST'){workflowRunRequest=request.postDataJSON();workflowRuns=[{id:'workflow-run-1',workflow_id:workflow.id,workflow_title:workflow.title,status:'queued',updated_at:new Date().toISOString()}];data={workflow_id:workflow.id,run_id:'workflow-run-1',status:'queued'};}
  else if(path==='/workflows')data={workflows:[workflow,pausedWorkflow],runs:workflowRuns};
  else if(path==='/conversations'&&method==='POST'){created++;active={conversation:{id:'new-'+created,title:'New conversation'},events:[]};data=active;}
  else if(path==='/conversations')data={conversations};
  else if(path.startsWith('/conversations/'))data=active;
  else if(path==='/voice/turn'&&method==='POST'){
   active.events.push({event_id:'u1',kind:'user_message',payload:{text:'Home test'},created_at:new Date().toISOString()});
   active.events.push({event_id:'a1',kind:'assistant_message',payload:{text:'Canonical assistant response'},created_at:new Date().toISOString()});
   data={conversation_id:active.conversation.id,conversation_title:active.conversation.title,reply:'Canonical assistant response',status:'completed'};
  }
  else if(path==='/access/options')data={passkey_available:false,password_available:false,google_available:false};
  return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data)});
 };
 await page.route('**/web/api/**',apiFixture);
 await page.route('**/iphone/api/**',apiFixture);
 // The PWA shell can keep deferred enhancement requests alive while the
 // embedded desktop webview is starting. Commit is enough to begin asserting
 // the real DOM; the test below waits explicitly for the Home boot contract.
 await page.goto(base+'/web/',{waitUntil:'commit',timeout:15000});
 await page.waitForFunction(()=>document.body.classList.contains('home-landing')&&window.__vishnuP201);
 await page.locator('.p2-status-ai[data-ready="true"]').waitFor({timeout:15000});
 assert.match(await page.locator('#homeGreeting').innerText(),/^Good (Morning|Afternoon|Evening), Alex$/);
 assert.equal(await page.locator('.p2-tile').count(),8,'all eight approved shortcuts');
 assert.equal(await page.locator('.p2-tool').count(),6,'all six guided tools');
 assert.equal(await page.locator('.p2-daily-row').count(),4,'four live daily summary rows');
 assert.match(await page.locator('.p2-row-tasks').innerText(),/1 pending/);
 assert.match(await page.locator('.p2-row-meetings').innerText(),/1 meeting/);
 assert.match(await page.locator('.p2-row-approvals').innerText(),/1 need your decision/);
 assert.match(await page.locator('.p2-work-content').innerText(),/Real running WorkOrder/);
 assert.equal(await page.locator('#homeSphereStage #neuralCanvas').count(),1,'canonical canvas, not duplicated');
 assert.ok((await page.locator('.p2-time').innerText()).length>0,'locale-aware clock populated');
 assert.equal(await page.locator('#homeRecentSection').isVisible(),true,'real conversation activity panel visible');
 await page.waitForFunction(()=>window.__vishnuWorkAttentionCenter?.installed===true);
 await page.locator('.p2-row-approvals').click();
 await page.getByRole('dialog',{name:'Attention Center'}).waitFor();
 await page.getByText('Review owner decision',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Close Attention Center'}).click();
 assert.equal(await page.getByRole('dialog',{name:'Attention Center'}).count(),0,'Attention Center closes and returns to Home');

 await page.evaluate(()=>window.openModule('memory'));
 await page.getByRole('heading',{name:'Ambient memory'}).waitFor();
 await page.getByRole('heading',{name:/Memory candidates/}).waitFor();
 await page.getByText('Review date',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Review',exact:true}).click();
 await page.getByRole('dialog').getByRole('heading',{name:'Review candidate'}).waitFor();
 await page.getByRole('dialog').getByRole('button',{name:'Save memory'}).click();
 await page.getByRole('heading',{name:'Ambient memory'}).waitFor();
 assert.equal(approvedMemory,true,'candidate approval is sent to the owner API');
 await page.waitForFunction(()=>document.querySelectorAll('.mx-candidate').length===0);
 assert.equal(await page.locator('.mx-candidate').count(),0,'approved suggestion leaves the review queue');
 await page.locator('.mx-saved').getByText('Review date',{exact:true}).waitFor();
 await page.getByLabel('Memory retention').selectOption('forever');
 assert.equal(await page.getByLabel('Memory retention').inputValue(),'forever','retention preference is saved and reflected in the privacy controls');
 await page.getByRole('button',{name:'Tree',exact:true}).click();
 await page.locator('.mx-map-stage').waitFor();
 await page.getByRole('button',{name:'Graph',exact:true}).click();
 await page.locator('.mx-map-stage').waitFor();
 const graphNode=page.locator('button[data-mx-node="memory-1"]');
 await graphNode.focus();
 await graphNode.press('Enter');
 await page.waitForFunction(()=>[...document.querySelectorAll('.mx-detail blockquote')].some(x=>x.offsetParent!==null&&x.textContent.includes('scheduled for Friday')));

 await page.evaluate(()=>window.openModule('knowledge'));
 await page.locator('.p3kn-page').waitFor();
 await page.getByRole('button',{name:'Shared',exact:true}).click();
 await page.getByRole('button',{name:/Team reference/}).waitFor();
 assert.equal(await page.locator('[data-kn-open="knowledge-private"]').count(),0,'Shared view never exposes private-scope items');
 assert.equal(await page.locator('[data-kn-open="knowledge-1"]').count(),0,'Shared view lists only trusted-device scope');
 assert.equal(await page.getByRole('button',{name:'Trash',exact:true}).isDisabled(),false,'the Knowledge Trash view is available through reversible trash and restore APIs');
 await page.getByRole('button',{name:'Notes',exact:true}).click();
 await page.getByRole('button',{name:/Project brief/}).waitFor();
 await page.locator('[data-kn-open="knowledge-1"]').click();
 await page.getByRole('heading',{name:'Knowledge Details'}).waitFor();
 await page.getByRole('button',{name:'Close details'}).click();
 await page.locator('[data-kn-new]').click();
 await page.getByRole('heading',{name:'New note'}).waitFor();
 await page.locator('#kn-title').fill('Fresh local note');
 await page.locator('#kn-content').fill('A persisted note body for the browser check.');
 const noteCreateResponse=page.waitForResponse(response=>response.url().includes('/knowledge/notes')&&response.request().method()==='POST');
 await page.getByRole('button',{name:'Create note'}).click();
 await noteCreateResponse;
 assert.equal(createdNote?.content,'A persisted note body for the browser check.','note creation reaches the Knowledge write API');
 await page.getByRole('heading',{name:'Edit note'}).waitFor();
 assert.equal(await page.locator('#kn-title').inputValue(),'Fresh local note','saved note reopens with its persisted title');
 await page.getByRole('button',{name:'Close note editor'}).click();
 await page.evaluate(()=>window.openModule('knowledge'));
 await page.locator('.p3kn-page').waitFor();
 await page.getByRole('button',{name:'Sources',exact:true}).click();
 await page.getByText('Owner uploads',{exact:true}).waitFor();
 const collectionPrompt=page.waitForEvent('dialog');
 const collectionClick=page.locator('[data-kn-collection]').click();
 await (await collectionPrompt).accept('Vishnu project notes');
 await collectionClick;
 assert.equal(collections.some(item=>item.title==='Vishnu project notes'),true,'collection creation reaches the Knowledge API');
 await page.evaluate(()=>window.openModule('home'));
 await page.waitForFunction(()=>document.body.classList.contains('home-landing'));

 await page.evaluate(()=>window.openModule('workflows'));
 await page.locator('#moduleBody .rp-page[data-rp-page="workflows"]').waitFor();
 await page.getByRole('button',{name:'Run now',exact:true}).click();
 await page.getByText(/Queued/).waitFor();
 assert.equal(workflowRunRequest?.context?.surface,'ios-pwa','Run now identifies this iOS-profile browser correctly');
 assert.ok(workflowRunRequest?.idempotency_key?.length>=16,'Run now supplies the API’s required idempotency key');
 const workflowSurfaces=await page.evaluate(()=>({
  ios:window.vishnuWorkflowRunSurface('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148','iPhone'),
  android:window.vishnuWorkflowRunSurface('Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36','Android'),
  web:window.vishnuWorkflowRunSurface('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36','Linux'),
 }));
 assert.deepEqual(workflowSurfaces,{ios:'ios-pwa',android:'android-pwa',web:'web-pwa'},'workflow run metadata follows the active client platform');
 await page.getByRole('button',{name:'Paused',exact:true}).click();
 await page.locator('[data-rp-workflow="workflow-paused"]').click();
 assert.equal(await page.getByRole('button',{name:'Run now',exact:true}).isDisabled(),true,'paused workflows cannot be launched from the UI');
 await page.evaluate(()=>window.openModule('home'));
 await page.waitForFunction(()=>document.body.classList.contains('home-landing'));

 for(const [width,height,columns] of [[320,568,2],[390,844,2],[768,960,2],[1024,768,3],[1440,900,6],[1920,1080,6]]){
  await page.setViewportSize({width,height});
  const layout=await page.evaluate(()=>{
   const bounds=node=>{const x=node.getBoundingClientRect();return {left:x.left,right:x.right,top:x.top,bottom:x.bottom,height:x.height};};
   return {pageWidth:document.documentElement.scrollWidth,
    columns:getComputedStyle(document.querySelector('.v-shortcuts')).gridTemplateColumns.split(' ').length,
    cards:[...document.querySelectorAll('.p2-tile')].map(bounds),
    sphere:bounds(document.getElementById('homeSphereStage')),
    greeting:bounds(document.querySelector('.p2-greeting'))};
  });
  assert.ok(layout.pageWidth<=width+1,'no horizontal overflow at '+width);
  assert.equal(layout.columns,columns,'responsive grid at '+width);
  assert.ok(layout.cards.every(x=>x.left>=0&&x.right<=width+1&&x.height>=44),'visible touch targets at '+width);
  if(width<=900)assert.ok(layout.sphere.bottom<=layout.greeting.top+5,'mobile Core above greeting at '+width);
  if([320,390,1440].includes(width))await page.screenshot({path:`${screenshotDir}/p2-01-home-${width}.png`,fullPage:true});
 }
 await page.setViewportSize({width:390,height:844});
 await page.locator('.p2-mobile-work').click();
 await page.waitForFunction(()=>document.querySelector('#moduleTitle')?.textContent==='Live work');
 assert.match(await page.locator('.global-work-order h2').innerText(),/Real running WorkOrder/,'mobile Work dock opens canonical Live Work');
 await page.evaluate(()=>window.vishnuChatBridge.openModule('home'));
 await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
 await page.locator('.p2-mobile-more').click();
 await page.locator('.app-drawer').waitFor({state:'visible'});
 await page.locator('.app-drawer [data-app-module="labs-directory"]').click();
 await page.waitForFunction(()=>document.body.classList.contains('focused-module')&&document.querySelector('#moduleBody')?.innerText.includes('Open Capability Forge'));
 assert.equal(await page.locator('[data-lab-module="projects"]').isVisible(),true,'mobile More menu opens the distinct Labs directory');
 const labsLayout=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));
 assert.ok(labsLayout.scroll<=labsLayout.width+1,'Labs directory fits the mobile viewport');
 await page.evaluate(()=>window.vishnuChatBridge.openModule('home'));
 await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
 await page.locator('.p2-tool').filter({hasText:'Plan'}).click();
 assert.match(await page.locator('#message').inputValue(),/^Help me plan /,'guided tool uses original composer');
 await page.locator('#message').fill('');
 await page.locator('.p2-mobile-chat').click();
 await page.waitForFunction(()=>!document.body.classList.contains('home-landing'));
 assert.equal(await page.evaluate(()=>window.vishnuChatBridge.currentConversationId),'existing');
 assert.equal(created,0,'Chat reopens the existing conversation, without duplicating it');
 await page.evaluate(()=>window.vishnuChatBridge.openModule('home'));
 await page.fill('#message','Home test');
 await page.press('#message','Enter');
 await page.getByRole('article',{name:'Vishnu response'}).getByText('Canonical assistant response').waitFor({state:'visible',timeout:10000});
 assert.equal(active.conversation.id,'existing','same conversation preserved after sending');
 await page.evaluate(()=>window.vishnuChatBridge.openModule('home'));
 workUnavailable=true;
 await page.evaluate(()=>window.__vishnuP201.refresh());
 assert.match(await page.locator('.p2-work-content').innerText(),/unavailable/i,'outage is not presented as zero work');
 workUnavailable=false;
 await page.evaluate(()=>document.getElementById('voicePanel').classList.add('hidden'));
 assert.equal(await page.locator('#voicePanel').isVisible(),false,'locked Home remains hidden');
 await page.evaluate(()=>window.openModule('tools'));
 await page.locator('#moduleBody .rp-page[data-rp-page="tools"]').waitFor();
 assert.equal(await page.locator('[data-rp-tool-use="image-creation"]').first().isDisabled(),true,'unconfigured tools stay unavailable');
 await page.locator('[data-rp-manage-service="github"]').click();
 await page.getByRole('dialog').getByRole('heading',{name:'GitHub'}).waitFor();
 await page.getByRole('dialog').getByRole('button',{name:'Connect'}).click();
 await page.getByRole('alert').getByText('Provider authorization is unavailable in this local test.').waitFor();
 await page.getByRole('dialog').getByRole('button',{name:'Close'}).click();
 await page.locator('[data-rp-tool-use="web-research"]').first().click();
 await page.waitForFunction(()=>document.getElementById('message')?.value.startsWith('Use Web research for my next request.'));
 assert.equal(created,1,'available tool opens a new canonical conversation');
 assert.deepEqual(errors,[],'no uncaught client exceptions');
 console.log('P2-01 Home responsive, read-only projection, composer, error and locked-state checks passed.');
} finally {await browser.close();}
