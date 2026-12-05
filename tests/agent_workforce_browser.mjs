import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const base=process.env.PWA_PREVIEW_URL||'http://127.0.0.1:4173';
const screenshotDir=process.env.AGENT_WORKFORCE_SCREENSHOT_DIR||'';
if(screenshotDir)fs.mkdirSync(screenshotDir,{recursive:true});
const shot=async(page,name)=>{if(screenshotDir)await page.screenshot({path:`${screenshotDir}/${name}`,fullPage:false})};

const mk=(id,name,role,description,instances,active,version='1.0',system_owned=true,caps=[])=>({id,slug:id.replace('agent-',''),name,role,description,system_owned,preferred_version:{id:`ver-${id}`,template_id:id,version,state:'preferred',capabilities:caps,tools:role==='coding'?['github','git','terminal','files']:[],memory_policy:'project_only'},version_count:role==='coding'?4:1,instance_count:instances,active_instance_count:active});
const templates=[
  mk('agent-vishnu','Vishnu','project_manager','Main AI orchestrator',5,5,'2.1',true,['orchestration','planning','management']),
  mk('agent-project-manager','Project Manager','project_manager','Project planning and team coordination',8,7,'1.3',true,['planning','coordination','reporting']),
  mk('agent-coding','Coding Agent','coding','Software development and repository work',32,27,'1.2',true,['development','git','testing','code_review']),
  mk('agent-research','Research Agent','research','Web research and information gathering',18,14,'2.1',true,['web_research','analysis','sources']),
  mk('agent-browser','Browser Agent','browser','Web browsing and automation',11,8,'1.4',true,['browsing','data_extraction','automation']),
  mk('agent-data','Data Agent','data','Data analysis and processing',9,7,'1.1',true,['analysis','sql','visualization']),
  mk('agent-qa','QA Agent','qa','Testing and quality assurance',12,9,'1.3',true,['testing','validation']),
  mk('agent-security','Security Agent','security','Security review and vulnerability analysis',8,5,'1.3',true,['security','audit']),
  mk('agent-design','Design Agent','design','UI/UX design and visual systems',6,5,'1.0',true,['ui_ux','design']),
  mk('agent-reviewer','Reviewer Agent','reviewer','Code and content review',12,9,'2.0',true,['review','verification']),
  mk('agent-custom','Custom Agent','custom','Owner-created specialist agents',8,7,'1.0',false,['custom']),
];
const projects=[{id:'project-a',name:'Vishnu',goal:'Ship Vishnu',status:'active'},{id:'project-b',name:'The Perspective',goal:'Ship publication',status:'active'},{id:'project-c',name:'Website Redesign',goal:'Refresh web experience',status:'active'},{id:'project-d',name:'Aerospace Research',goal:'Research program',status:'active'}];
const coding=templates.find(x=>x.id==='agent-coding');
const detail={...coding,versions:[
  {...coding.preferred_version,id:'ver-coding-12',version:'1.2',state:'preferred',created_at:'2026-09-14T10:00:00Z',instructions:'Preferred coding agent.'},
  {...coding.preferred_version,id:'ver-coding-13rc',version:'1.3-rc',state:'experimental',qualification:{requires_qualification:true,authority:false},created_at:'2026-10-10T10:00:00Z',instructions:'Candidate improvements.'},
  {...coding.preferred_version,id:'ver-coding-11',version:'1.1',state:'stable',created_at:'2026-08-22T10:00:00Z',instructions:'Previous stable version.'},
  {...coding.preferred_version,id:'ver-coding-10',version:'1.0',state:'archived',created_at:'2026-07-14T10:00:00Z',instructions:'Legacy version.'}],instances:[
  {id:'coding-01',version_id:'ver-coding-12',project_id:'project-a',state:'working',current_work_order_id:'work-api',model_provider:'anthropic',model_id:'claude'},
  {id:'coding-02',version_id:'ver-coding-12',project_id:'project-b',state:'working',current_work_order_id:'work-tests',model_provider:'openai',model_id:'gpt'},
  {id:'coding-03',version_id:'ver-coding-12',project_id:'project-c',state:'working',current_work_order_id:'work-ui',model_provider:'anthropic',model_id:'claude'},
  {id:'coding-04',version_id:'ver-coding-12',project_id:'project-a',state:'working',current_work_order_id:'work-review',model_provider:'openai',model_id:'gpt'},
  {id:'coding-05',version_id:'ver-coding-12',project_id:'project-d',state:'idle',current_work_order_id:null,model_provider:null,model_id:null},
  {id:'coding-06',version_id:'ver-coding-12',project_id:'project-a',state:'working',current_work_order_id:'work-fix',model_provider:'anthropic',model_id:'claude'},
  {id:'coding-07',version_id:'ver-coding-12',project_id:'project-a',state:'idle',current_work_order_id:null,model_provider:null,model_id:null}],observations:[{id:'obs-1',kind:'verification_success',summary:'Regression suite passed.',score:1,project_id:'project-a',created_at:'2026-10-10T10:00:00Z'}],conversations:[]};

async function mockApi(page){
  const versionPromotions=[];page.versionPromotions=versionPromotions;page.createdAgents=[];page.sentAgentChatMessages=[];
  await page.route('**/api/projects*',r=>r.fulfill({status:200,contentType:'application/json',body:JSON.stringify({projects})}));
  await page.route('**/api/agents**',async r=>{const req=r.request(),path=new URL(req.url()).pathname.replace(/^\/web\/api/, '/iphone/api'),method=req.method();let body;
    if(path==='/iphone/api/agents/summary')body={total_agents:templates.length,total_instances:129,active_instances:96,working_now:76,idle:33,projects_using_agents:4,running_tasks:37,success_rate:94.7};
    else if(path==='/iphone/api/agents'&&method==='POST'){const payload=JSON.parse(req.postData()||'{}'),id='agent-created-'+(page.createdAgents.length+1),item=mk(id,payload.name,payload.role,payload.description,0,0,'1.0',false,payload.capabilities||[]);item.preferred_version.state='candidate';item.preferred_version.tools=payload.tools||[];page.createdAgents.push(payload);templates.push(item);body={template:item,version:item.preferred_version};}
    else if(path==='/iphone/api/agents'&&method==='GET')body={agents:templates};
    else if(path==='/iphone/api/agents/agent-coding'&&method==='GET')body=detail;
    else if(path==='/iphone/api/agents/agent-coding/conversations'&&method==='GET')body={conversations:[]};
    else if(path==='/iphone/api/agents/agent-coding/conversations'&&method==='POST')body={conversation:{id:'chat-1',template_id:'agent-coding',version_id:'ver-coding-12',instance_id:'coding-01',project_id:'project-a',title:'Coding Agent · Vishnu',state:'active',created_at:'2026-10-10T10:00:00Z',updated_at:'2026-10-10T10:00:00Z'}};
    else if(path==='/iphone/api/agents/conversations/chat-1'&&method==='GET')body={id:'chat-1',template_id:'agent-coding',version_id:'ver-coding-12',instance_id:'coding-01',project_id:'project-a',title:'Coding Agent · Vishnu',state:'active',messages:[]};
    else if(path==='/iphone/api/agents/conversations/chat-1/messages'&&method==='POST'){page.sentAgentChatMessages.push(JSON.parse(req.postData()||'{}'));body={conversation:{id:'chat-1',project_id:'project-a'},user_message:{role:'user',content:'Check the failing tests',created_at:'2026-10-10T10:01:00Z'},assistant_message:{role:'assistant',content:'I can inspect the Project-scoped test context. Tool execution remains governed by Vishnu.',provider:'test',model_id:'test-model',created_at:'2026-10-10T10:01:01Z'},usage:{total_tokens:10},model_output_authority:false,tool_execution_authority:false,completion_authority:false};}
    else if(path==='/iphone/api/agents/agent-coding/work-requests'&&method==='POST'){const payload=JSON.parse(req.postData()||'{}');body=payload.prompt==='Simulate planning hold'?{project_id:'project-a',template_id:'agent-coding',conversation_id:'chat-1',message:'Work planning is on hold. Required review evidence is missing. No work was dispatched. Review the Project plan before retrying.',work:{created:false,review:{blockers:['Required review evidence is missing.']}},team:[],unmapped_work_orders:[],execution_authority:false,tool_authority:false,completion_authority:false}:{project_id:'project-a',template_id:'agent-coding',conversation_id:'chat-1',message:'Canonical Project Work created for this request.',work:{created:true,plan_id:'plan-1'},team:[],unmapped_work_orders:[],execution_authority:false,tool_authority:false,completion_authority:false};}
    else if(path==='/iphone/api/agents/instances/coding-07/assignable-work'&&method==='GET')body={project_id:'project-a',work_orders:[{id:'work-queued',title:'Verify the Project build',status:'queued'}]};
    else if(path==='/iphone/api/agents/instances/coding-07/assign'&&method==='POST'){const instance=detail.instances.find(row=>row.id==='coding-07');instance.state='working';instance.current_work_order_id='work-queued';body={instance_id:'coding-07',project_id:'project-a',work_order_id:'work-queued',state:'assigned'};}
    else if(path==='/iphone/api/agents/versions/ver-coding-13rc/qualification'&&method==='POST'){const candidate=detail.versions.find(version=>version.id==='ver-coding-13rc');candidate.qualification={method:'server_governance_v1',status:'passed',passed:true,qualification_run_id:'agentqual_abc123',version_fingerprint:'a'.repeat(64),checks:[{id:'execution_authority_off',passed:true}],authority:false,qualified_by:'trusted-device'};body=candidate.qualification;}
    else if(path==='/iphone/api/agents/versions/ver-coding-13rc/state'&&method==='POST'){const requested=JSON.parse(req.postData()||'{}').state,candidate=detail.versions.find(version=>version.id==='ver-coding-13rc');if(['stable','preferred'].includes(requested)&&candidate.qualification?.status!=='passed')return r.fulfill({status:409,contentType:'application/json',body:JSON.stringify({detail:'current server-issued governance qualification required'})});versionPromotions.push(requested);detail.versions.forEach(version=>{if(version.state==='preferred')version.state='stable'});candidate.state=requested;body=candidate;}
    else if(path.startsWith('/iphone/api/agents/')&&method==='GET'&&!path.includes('/conversations')){const id=path.split('/').at(-1),item=templates.find(x=>x.id===id);if(item)body={...item,versions:[item.preferred_version],instances:[],observations:[],conversations:[]};}
    if(body===undefined)return r.fulfill({status:404,contentType:'application/json',body:JSON.stringify({detail:`No mock for ${method} ${path}`})});return r.fulfill({status:200,contentType:'application/json',body:JSON.stringify(body)});
  });
}
async function openAgentsFromHome(page){
  await page.goto(`${base}/web/`,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'),{timeout:20000});
  await page.waitForFunction(()=>document.querySelector('#devicePill')?.textContent==='Trusted device',{timeout:20000});
  const visibleLabs=page.locator('[data-app-module="labs-directory"]:visible').first();
  if(await visibleLabs.count())await visibleLabs.click();
  else{await page.locator('.p2-mobile-more').click();await page.locator('.app-drawer').waitFor({state:'visible'});await page.locator('.app-drawer [data-app-module="labs-directory"]').click()}
  await page.getByRole('button',{name:'Open Agents'}).click();
  await page.waitForURL(/\/web\/agents\.html$/);
}
const near=(v,t,tol,label)=>assert.ok(Math.abs(v-t)<=tol,`${label}: ${v} not within ${tol} of ${t}`);
async function box(page,s){const b=await page.locator(s).boundingBox();assert.ok(b,`missing ${s}`);return b}
async function noOverflow(page,label){const d=await page.evaluate(()=>({s:document.documentElement.scrollWidth,c:document.documentElement.clientWidth}));assert.ok(d.s<=d.c+2,`${label}: ${d.s}>${d.c}`)}

const browser=await chromium.launch({headless:true});
try{
  const desktop=await browser.newPage({viewport:{width:1536,height:1024}});await mockApi(desktop);await openAgentsFromHome(desktop);await desktop.getByRole('heading',{name:'Agents'}).waitFor();
  const codingCard=desktop.locator('.aw-agent-card[data-agent-id="agent-coding"]');await codingCard.waitFor();await desktop.evaluate(()=>scrollTo(0,0));await shot(desktop,'agents-desktop.png');
  assert.equal(await desktop.locator('[data-kpi="total_agents"]').first().textContent(),String(templates.length));assert.equal(await desktop.locator('[data-kpi="success_rate"]').textContent(),'94.7%');
  const sidebar=await box(desktop,'.aw-sidebar'),topbar=await box(desktop,'.aw-topbar');near(sidebar.width,196,2,'sidebar width');near(topbar.height,50,2,'topbar height');
  const cards=desktop.locator('.aw-agent-card');assert.ok(await cards.count()>=8,'dense agent grid expected');const c0=await cards.nth(0).boundingBox(),c1=await cards.nth(1).boundingBox(),c3=await cards.nth(3).boundingBox(),c4=await cards.nth(4).boundingBox();near(c0.y,c1.y,2,'row alignment');near(c0.y,c3.y,2,'four-column alignment');assert.ok(c4.y>c0.y+80,'fifth card should wrap');assert.ok(c1.x-c0.x>250,'reference card proportions expected');
  const detailBox=await box(desktop,'#agentDetail');assert.ok(detailBox.y>c4.y,'detail must sit below catalog');
  await desktop.getByRole('button',{name:/Create Agent/}).click();
  const createDialog=desktop.locator('#createAgentDialog');await createDialog.getByRole('heading',{name:'Create Custom Agent'}).waitFor();
  await createDialog.locator('[name="name"]').fill('Frontend Specialist');await createDialog.locator('[name="role"]').fill('frontend_engineer');await createDialog.locator('[name="description"]').fill('Builds interfaces');await createDialog.locator('[name="instructions"]').fill('Stay inside the active Project');await createDialog.locator('[name="capabilities"]').fill('react, testing');await createDialog.locator('[name="tools"]').fill('files');
  const customCreate=desktop.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname==='/web/api/agents');await createDialog.getByRole('button',{name:'Create Candidate'}).click();assert.equal((await customCreate).status(),200);await createDialog.waitFor({state:'hidden'});const createdCard=desktop.locator('.aw-agent-card[data-agent-id="agent-created-1"]');await createdCard.waitFor();assert.equal(desktop.createdAgents.length,1);assert.deepEqual(desktop.createdAgents[0].capabilities,['react','testing']);assert.deepEqual(desktop.createdAgents[0].tools,['files']);assert.equal(desktop.createdAgents[0].model_policy.authority,false);await createdCard.locator('.aw-badge.candidate').waitFor();
  await codingCard.click();await desktop.locator('.aw-evidence-snapshot').waitFor();
  assert.match(await desktop.locator('.aw-evidence-snapshot').innerText(),/Recorded observations\s*1/,'dashboard evidence count comes from saved observations');
  assert.match(await desktop.locator('.aw-evidence-snapshot').innerText(),/Mean score\s*1\.00/,'dashboard mean uses recorded numeric evidence');
  assert.match(await desktop.locator('.aw-project-mini').first().innerText(),/4 instance\(s\) · 3 working · 1 idle/,'Project panel reports actual instance states rather than synthetic progress');
  assert.deepEqual(await desktop.locator('.aw-capability-list .aw-chip').allTextContents(),['development','git','testing','code_review'],'dashboard skills come only from the selected version capabilities');
  assert.equal(await desktop.locator('.aw-sparkline,.aw-progress,.aw-donut').count(),0,'no fabricated trend, Project progress, or capability distribution is presented');
  await desktop.locator('[data-detail-action="chat"]').click();await desktop.getByRole('button',{name:'＋ New Chat'}).click();await desktop.locator('#agentChatSensitivity').selectOption('private_local');await desktop.locator('#agentChatInput').fill('Check the failing tests');await desktop.locator('#agentChatForm button[type="submit"]').click();await desktop.getByText('Tool execution remains governed by Vishnu.').waitFor();assert.equal(desktop.sentAgentChatMessages[0].sensitivity,'private_local','selected local-only privacy must reach the canonical Agent chat request');const heldPrompt='Simulate planning hold';await desktop.locator('#agentChatInput').fill(heldPrompt);await desktop.locator('[data-create-work]').click();await desktop.getByText('Work planning is on hold. Required review evidence is missing. No work was dispatched. Review the Project plan before retrying.').waitFor();assert.equal(await desktop.locator('#agentChatInput').inputValue(),heldPrompt,'a held plan must keep the request available for correction or retry');assert.equal(await desktop.locator('#chatMessages').getByText('Canonical Project Work created for this request.').count(),0,'a held plan must not show the success message');assert.equal(await desktop.locator('.aw-toast.error').isVisible(),true,'a held plan must be announced as an error');await desktop.locator('#agentChatInput').fill('Implement the verified fix as canonical Project Work');await desktop.locator('[data-create-work]').click();await desktop.getByText('Canonical Project Work created for this request.').waitFor();assert.equal(await desktop.locator('#agentChatInput').inputValue(),'','a successfully planned request should clear the composer');
  assert.ok(await desktop.locator('.aw-side-stack').isVisible());assert.ok(await desktop.locator('.aw-dashboard-lower').isVisible());await desktop.locator('#agentDetail').scrollIntoViewIfNeeded();await shot(desktop,'agents-chat-desktop.png');
  await desktop.locator('[data-detail-tab="versions"]').click();await desktop.getByText('Version history, performance and deployment.').waitFor();await noOverflow(desktop,'desktop');await shot(desktop,'agents-versions-desktop.png');
  await desktop.locator('[data-detail-tab="skills"]').click();await desktop.getByRole('heading',{name:/Capabilities/}).waitFor();await desktop.locator('.aw-chip').filter({hasText:'development'}).waitFor();await desktop.getByText('A package assignment does not grant tool access. Agents remain model-only; real actions still require canonical Work, registered tools, approvals and Evidence.').waitFor();
  await desktop.locator('[data-detail-tab="tools"]').click();await desktop.getByRole('heading',{name:'Tools requested by this Agent version'}).waitFor();assert.deepEqual(await desktop.locator('#detailBody .aw-chip').allTextContents(),['github','git','terminal','files']);await desktop.getByText('A request is not permission. ToolRegistry, current device scope, Vishnu policy, approvals and Evidence remain authoritative at execution time.').waitFor();
  await desktop.locator('[data-detail-tab="instances"]').click();
  const idleWorker=desktop.locator('#detailBody .aw-table tbody tr').filter({hasText:'coding-07'});
  const assignableResponse=desktop.waitForResponse(response=>response.request().method()==='GET'&&new URL(response.url()).pathname.endsWith('/instances/coding-07/assignable-work'));
  await idleWorker.getByRole('button',{name:'Assign Work'}).click();
  assert.equal((await assignableResponse).status(),200,'PWA should load only the service-approved same-Project Work selector');
  const assignDialog=desktop.locator('dialog.aw-dialog').last();
  await assignDialog.getByRole('heading',{name:'Assign to Project Work'}).waitFor();
  assert.match(await assignDialog.innerText(),/Verify the Project build/);
  const assignResponse=desktop.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith('/instances/coding-07/assign'));
  desktop.once('dialog',dialog=>dialog.accept());
  await assignDialog.getByRole('button',{name:'Assign Work'}).click();
  assert.equal((await assignResponse).status(),200,'confirmed PWA assignment should use the canonical assignment authority');
  await desktop.locator('#detailBody .aw-table tbody tr').filter({hasText:'coding-07'}).getByText('work-queue').waitFor();

  await desktop.locator('[data-detail-tab="versions"]').click();
  const qualifiedCandidate=desktop.locator('.aw-version[data-version-id="ver-coding-13rc"]');
  assert.equal(await qualifiedCandidate.getByRole('button',{name:'Mark stable'}).count(),0,'unqualified candidate must not offer stable promotion');
  const qualificationResponse=desktop.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith('/versions/ver-coding-13rc/qualification'));
  await qualifiedCandidate.getByRole('button',{name:'Run governance checks'}).click();
  const qualification=await qualificationResponse;
  assert.equal(qualification.status(),200,'qualification must be requested from the server authority');
  const qualificationResult=await qualification.json();
  assert.equal(qualificationResult.authority,false,'governance qualification cannot grant authority');
  assert.equal(qualificationResult.qualified_by,'trusted-device','qualification must be issued by the trusted server context');
  await qualifiedCandidate.getByRole('button',{name:'Mark stable'}).waitFor();
  desktop.once('dialog',dialog=>dialog.dismiss());
  await qualifiedCandidate.getByRole('button',{name:'Mark stable'}).click();
  assert.deepEqual(desktop.versionPromotions,[],'declining a stable promotion must not send a mutation');
  const promotionResponse=desktop.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith('/versions/ver-coding-13rc/state'));
  desktop.once('dialog',dialog=>dialog.accept());
  await qualifiedCandidate.getByRole('button',{name:'Make preferred'}).click();
  const promoted=await promotionResponse;
  assert.equal(promoted.status(),200,'confirmed promotion should use the existing qualified version state endpoint');
  assert.equal((await promoted.json()).state,'preferred');
  await desktop.locator('.aw-version[data-version-id="ver-coding-13rc"] .aw-badge.preferred').waitFor();

  const mobile=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});await mockApi(mobile);await openAgentsFromHome(mobile);await mobile.getByRole('heading',{name:'Agents'}).waitFor();await mobile.evaluate(()=>scrollTo(0,0));await shot(mobile,'agents-mobile.png');
  await mobile.locator('#menuButton').click();assert.equal(await mobile.evaluate(()=>document.body.classList.contains('sidebar-open')),true);await mobile.keyboard.press('Escape');assert.equal(await mobile.locator('.aw-agent-list').evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length),1);
  const mobileCoding=mobile.locator('.aw-agent-card[data-agent-id="agent-coding"]');await mobileCoding.click();await mobile.locator('[data-detail-tab="instances"]').click();await mobile.getByText('Runtime instances').waitFor();await noOverflow(mobile,'mobile');await mobile.locator('#agentDetail').scrollIntoViewIfNeeded();await shot(mobile,'agents-instances-mobile.png');
  await mobile.locator('[data-detail-tab="skills"]').click();await mobile.getByRole('heading',{name:/Capabilities/}).waitFor();await mobile.locator('.aw-chip').filter({hasText:'development'}).waitFor();await noOverflow(mobile,'mobile skills');
} finally {await browser.close()}
console.log('Agent Workforce reference-parity browser qualification passed, including confirmed Work assignment and qualified version promotion.');
