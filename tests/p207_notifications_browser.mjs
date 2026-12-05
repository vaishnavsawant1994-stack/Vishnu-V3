import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,mkdir} from 'node:fs/promises';
import {chromium} from 'playwright';

const source=await readFile(new URL('../pwa/p207-notifications.js',import.meta.url),'utf8');
const style=await readFile(new URL('../pwa/p207-notifications.css',import.meta.url),'utf8');
const shots=process.env.P207_SCREENSHOT_DIR;
if(shots)await mkdir(shots,{recursive:true});
let rows=[],requests=[],approvalStatus='pending',facetFailures=0,facetCalls=0;
const fixture=()=>{approvalStatus='pending';rows=[
{id:'n1',kind:'notification',category:'work',title:'Work completed',body:'Verified task finished',created_at:'2026-10-22T10:00:00Z',read_at:null,pinned_at:null,priority:'normal',event_type:'workflow.completed',source_type:'workflow',source_id:'run-1',project_id:'p1',workspace_id:'ws1',source_authority:'notification_service',read_supported:true,pin_supported:true,dismiss_supported:true,status:'unread'},
{id:'n2',kind:'notification',category:'security',title:'Security update',body:'A verified device event',created_at:'2026-10-21T10:00:00Z',read_at:null,pinned_at:null,priority:'high',source_type:'security',project_id:'',source_authority:'notification_service',read_supported:true,pin_supported:true,dismiss_supported:true,status:'unread'},
{id:'n3',kind:'notification',category:'work',title:'Automation started',body:'Vishnu started an automation.',created_at:'2026-10-20T10:00:00Z',read_at:null,pinned_at:null,priority:'normal',event_type:'automation.started',source_type:'automation',source_id:'auto-1',source_authority:'notification_service',read_supported:true,pin_supported:true,dismiss_supported:true,status:'unread'},
{id:'n4',kind:'notification',category:'work',title:'Workflow could not create Work',body:'A workflow could not be added to canonical Work and needs your attention.',created_at:'2026-10-19T10:00:00Z',read_at:null,pinned_at:null,priority:'high',event_type:'workflow.work_projection_failed',source_type:'workflow',source_id:'run-2',source_authority:'notification_service',read_supported:true,pin_supported:true,dismiss_supported:true,status:'unread'},
{id:'n5',kind:'notification',category:'work',title:'WorkOrder blocked',body:'A WorkOrder is blocked and needs attention.',created_at:'2026-10-18T10:00:00Z',read_at:null,pinned_at:null,priority:'high',event_type:'work.order.blocked',source_type:'work',source_id:'wo-1',project_id:'p1',source_authority:'notification_service',read_supported:true,pin_supported:true,dismiss_supported:true,status:'unread'},
{id:'n6',kind:'notification',category:'task_reminders',title:'Today reminder',body:'A saved Today item is due.',created_at:'2026-10-17T10:00:00Z',read_at:null,pinned_at:null,priority:'normal',event_type:'everyday.item.surfaced',source_type:'today',source_id:'today-item-1',source_authority:'notification_service',read_supported:true,pin_supported:true,dismiss_supported:true,status:'unread'}
]};
const approval=()=>({id:'approval:a1',kind:'approval',category:'approvals',title:'Approval required: external tool',body:'A governed action requires your decision. Review the exact scope before responding.',created_at:'2026-10-22T11:00:00Z',read_at:null,pinned_at:null,priority:'high',source_type:'approval',source_id:'a1',status:approvalStatus,read_supported:false,pin_supported:false,dismiss_supported:false,source_authority:'approval_manager',approval:{approval_id:'a1',tool_id:'external_tool',status:approvalStatus,data_classification:'internal',expires_at:1799999999}});
const data=()=>[...rows,...(approvalStatus==='pending'?[approval()]:[])];
const html='<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+style+'</style></head><body><div id="sidebarInboxCount"></div><div id="modulePanel" class="open"><div class="module-head"><span id="moduleTitle"></span><span id="moduleText"></span><span id="moduleMetric"></span></div><div id="moduleBody" class="module-body"></div></div><script>'+
'window.localeZone=()=>"Asia/Kolkata";window.userDateKey=d=>new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit",day:"2-digit"}).format(d);window.formatUserDate=(d,o={})=>new Intl.DateTimeFormat("en-GB",{...o,timeZone:"Asia/Kolkata"}).format(d);window.formatUserDateTime=d=>new Intl.DateTimeFormat("en-GB",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Kolkata"}).format(d);window.openModule=async name=>{window.openedModule=name};window.openProject=async()=>{};window.vishnuOsWorkspaces={openWorkspace:async id=>{window.openedWorkspace=id}};window.__vishnuCanonicalProjectWork={openWorkOrderDetail:async(project,id)=>{window.openedWorkOrder={project,id};return id==="wo-1"}};window.vishnuReferencePages={openWorkflowReference:async id=>{window.openedWorkflowReference=id;return ["run-1","run-2"].includes(id)},openAutomationReference:async id=>{window.openedAutomationReference=id;return id==="auto-1"}};window.vishnuChatBridge={api:async(path,opts={})=>{const response=await fetch("/iphone/api"+path,{method:opts.method||"GET",body:opts.body,headers:{"Content-Type":"application/json"}});const body=await response.json();if(!response.ok)throw new Error(body.detail||"Failed");return body},requestConfirmation:async()=>true};'+
'</script><script src="/p207"></script><script>window.openModule("notifications")</script></body></html>';
const server=createServer(async(req,res)=>{
 const url=new URL(req.url,'http://localhost'),path=url.pathname,method=req.method;
 const body=await new Promise(resolve=>{let b='';req.on('data',v=>b+=v);req.on('end',()=>resolve(b?JSON.parse(b):{}))});
 requests.push(method+' '+path);
 const reply=(value,status=200,type='application/json')=>{res.writeHead(status,{'content-type':type});res.end(type==='application/json'?JSON.stringify(value):value)};
 if(path==='/')return reply(html,200,'text/html');
 if(path==='/p207')return reply(source,200,'application/javascript');
 if(path==='/iphone/api/notifications-center'&&method==='GET'){
   const q=(url.searchParams.get('q')||'').toLowerCase(),cat=url.searchParams.get('category')||'all',unread=url.searchParams.get('unread')==='true';
   let filtered=data().filter(x=>(cat==='all'||x.category===cat)&&(!unread||(x.read_supported&&!x.read_at))&&(!q||(x.title+' '+x.body).toLowerCase().includes(q)));
   return reply({notifications:filtered,counts:{all:data().length,unread:rows.filter(x=>!x.read_at).length,pending_approvals:approvalStatus==='pending'?1:0,work:rows.filter(x=>x.category==='work').length,security:rows.filter(x=>x.category==='security').length,approvals:approvalStatus==='pending'?1:0,messages:0,projects:0,system:0},coverage:{inbox:'available',approvals:'available'},next_offset:null});
 }
 if(path==='/iphone/api/workspaces'){
   if(url.searchParams.get('status')==='active'){facetCalls++;if(facetFailures>0){facetFailures--;return reply({detail:'Temporary Workspace filter outage'},503)}}
   return reply({workspaces:[{id:'ws1',name:'Test Workspace'}]});
 }
 if(path==='/iphone/api/projects')return reply({projects:[{id:'p1',name:'Test Project'}]});
 if(path==='/iphone/api/notifications-center/read-bulk'&&method==='POST'){let count=0;for(const x of rows){if(!x.read_at){x.read_at='2026-10-22T12:00:00Z';count++}}return reply({marked_read:count})}
 if(path==='/iphone/api/approvals-center/a1'&&method==='GET')return reply({approval_id:'a1',tool_id:'external_tool',status:approvalStatus});
 if(path==='/iphone/api/approval/a1/approve'&&method==='POST'){approvalStatus='completed';return reply({status:'approved'})}
 if(path==='/iphone/api/approval/a1/reject'&&method==='POST'){approvalStatus='rejected';return reply({status:'rejected'})}
 if(path==='/iphone/api/notifications-center/approval%3Aa1')return reply({notification:approval(),authority:'approval_manager',related:[]});
 const match=path.match(/^\/iphone\/api\/notifications-center\/(n[1-6])(?:\/(read|pin|dismiss))?$/);
 if(match){const item=rows.find(x=>x.id===match[1]);if(!item)return reply({detail:'Not found'},404);
 if(match[2]==='read'){item.read_at='2026-10-22T12:00:00Z';return reply({marked_read:true})}
 if(match[2]==='pin'){item.pinned_at=body.pinned?'2026-10-22T12:00:00Z':null;return reply({pinned:body.pinned})}
 if(match[2]==='dismiss'){rows=rows.filter(x=>x.id!==item.id);return reply({dismissed:true})}
 return reply({notification:item,related:[],authority:'notification_service'})}
 return reply({detail:'Unavailable'},404);
});
await new Promise(done=>server.listen(0,'127.0.0.1',done));
const browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH}:{})});
try{
 for(const width of [1536,390]){
   fixture();requests=[];facetFailures=width===1536?1:0;facetCalls=0;
  const page=await browser.newPage({viewport:{width,height:width===390?844:1024},deviceScaleFactor:1});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:'+server.address().port+'/');
  await page.getByRole('heading',{name:'Notifications & Alerts'}).waitFor();
   if(width===1536){
    await page.locator('#p207FacetStatus').waitFor({state:'visible'});
    assert.match(await page.locator('#p207FacetStatus').innerText(),/Workspace filter list.*unavailable/i);
    await page.locator('#p207FacetStatus [data-p207-action="retry-facets"]').click();
    await page.locator('#p207FacetStatus').waitFor({state:'hidden'});
    assert.equal(facetCalls,2,'filter retry should re-fetch Workspace options');
    assert.deepEqual(await page.locator('#p207Workspace option').allTextContents(),['All workspaces','Test Workspace'],
      'retry should replace the Workspace options instead of duplicating them');
   }
  await page.locator('.p207-item').first().waitFor();
    assert.equal(await page.locator('.p207-item').count(),7,
      'All must include six notifications and the pending governed approval');
  assert.equal(await page.locator('.p207-day h3').first().textContent(),'22 Oct 2026','notification day groups must format in the saved locale and time zone');
  assert.match(await page.locator('#p207Categories').innerText(),/Approvals/);
  await page.locator('[data-p207-cat="approvals"]').click();
  await page.waitForFunction(()=>document.querySelectorAll('.p207-item').length===1);
  assert.equal(await page.locator('.p207-item').count(),1);
  await page.locator('[data-p207-id="approval:a1"]').click();
  await page.getByText('Governed approval details').waitFor();
  if(width===390)assert.equal(await page.locator('#p207Detail.mobile-detail').count(),1);
  if(shots)await page.screenshot({path:shots+'/notifications-'+width+'.png'});
  await page.locator('[data-p207-action="approve"]').click();
  await page.getByText('Canonical result: approved',{exact:false}).waitFor();
  assert.ok(requests.includes('POST /iphone/api/approval/a1/approve'));
  assert.equal(approvalStatus,'completed');
  await page.locator('[data-p207-cat="all"]').click();
  assert.equal(await page.locator('#p207Query').isVisible(),true,'Notification search must be accessible at both breakpoints');
  await page.locator('#p207Query').fill('Work');
  await page.waitForFunction(()=>document.querySelectorAll('.p207-item').length===3);
  await page.locator('#p207Query').fill('');
   await page.waitForFunction(()=>document.querySelectorAll('.p207-item').length===6);
  if(width===390&&await page.locator('[data-p207-action="back"]').count()){
    await page.locator('[data-p207-action="back"]').click();
    await page.waitForFunction(()=>!document.querySelector('#p207Detail')?.classList.contains('mobile-detail'));
  }
  const notificationRow=page.locator('[data-p207-id="n1"]');
  if(width===390)await notificationRow.evaluate(e=>e.click());
  else await notificationRow.click();
  await page.locator('[data-p207-action="workspace"]:visible').first().click();
  await page.waitForFunction(()=>window.openedWorkspace==='ws1'&&window.openedModule==='labs');
   await page.locator('[data-p207-action="workflow"]:visible').first().click();
   await page.waitForFunction(()=>window.openedWorkflowReference==='run-1');
   if(await page.locator('[data-p207-action="back"]:visible').count())await page.locator('[data-p207-action="back"]:visible').click();
   await page.locator('[data-p207-id="n4"]').click();
   await page.getByRole('button',{name:/Open related Workflow/}).click();
   await page.waitForFunction(()=>window.openedWorkflowReference==='run-2');
   if(await page.locator('[data-p207-action="back"]:visible').count())await page.locator('[data-p207-action="back"]:visible').click();
   await page.locator('[data-p207-id="n3"]').click();
   assert.equal(await page.locator('[data-p207-action="workflow"]').count(),0,
     'automation IDs must not be presented as Workflow or run references');
   if(await page.locator('[data-p207-action="back"]:visible').count())await page.locator('[data-p207-action="back"]:visible').click();
   await page.locator('[data-p207-id="n5"]').click();
   await page.locator('[data-p207-action="work"]:visible').first().click();
   await page.waitForFunction(()=>window.openedWorkOrder?.project==='p1'&&window.openedWorkOrder?.id==='wo-1');
   assert.equal(await page.locator('#p207Status').textContent(),'Opening the linked WorkOrder.');
   await page.evaluate(()=>window.openModule('notifications'));
   rows.find(x=>x.id==='n5').source_id='stale-work-order';
   await page.locator('[data-p207-id="n5"]').click();
   await page.locator('[data-p207-action="work"]:visible').first().click();
   assert.match(await page.locator('#p207Status').textContent(),/no longer available/i,
     'stale WorkOrder links must be rejected by canonical Project resolution');
   await page.evaluate(()=>window.openModule('notifications'));
   await page.locator('[data-p207-id="n6"]').click();
    await page.locator('#p207Detail').getByRole('heading',{name:'Today reminder'}).waitFor();
   await page.locator('[data-p207-action="today"]:visible').first().click();
   await page.waitForFunction(()=>window.openedModule==='today');
   assert.equal(await page.locator('#p207Status').textContent(),'Opening Today for the due reminder.');
   await page.evaluate(()=>window.openModule('notifications'));
   const forgedToday=rows.find(x=>x.id==='n2');
   forgedToday.event_type='everyday.item.surfaced';forgedToday.source_id='unverified-item';
   await page.evaluate(()=>window.openModule('notifications'));
   await page.locator('[data-p207-id="n2"]').click();
   assert.equal(await page.locator('[data-p207-action="today"]').count(),0,
     'only notifications from the canonical Today event source may expose the Today action');
   await page.evaluate(()=>window.openModule('notifications'));
   await page.locator('[data-p207-id="n1"]').click();
  await page.locator('[data-p207-action="read"]:visible').click();
  assert.ok(rows.find(x=>x.id==='n1').read_at);
  await page.locator('[data-p207-action="pin"]:visible').click();
  assert.ok(rows.find(x=>x.id==='n1').pinned_at);
  assert.equal(await page.locator('[data-p207-action="pin"]:visible').count(),1,'Selected notification actions must remain available after pinning');
  if(width===1536){
    await page.locator('#p207ReadAll').click();
    assert.equal(rows.filter(x=>!x.read_at).length,0);
  }else{
    const layout=await page.evaluate(()=>({outer:document.documentElement.scrollWidth,view:innerWidth,offenders:[...document.querySelectorAll('body *')].map(e=>({tag:e.tagName,cls:e.className,text:e.textContent?.trim().slice(0,60),left:Math.round(e.getBoundingClientRect().left),right:Math.round(e.getBoundingClientRect().right),width:Math.round(e.getBoundingClientRect().width),scroll:e.scrollWidth,client:e.clientWidth})).filter(e=>e.right>innerWidth+2||e.left< -2).slice(0,12)}));
    assert.ok(layout.outer<=layout.view+3,JSON.stringify(layout));
    await notificationRow.evaluate(e=>e.click());
    await page.locator('#p207Detail.mobile-detail').waitFor();
    await page.locator('[data-p207-action="back"]').click();
    await page.locator('[data-p207-action="togglefilters"]').click();
    assert.equal(await page.locator('.p207-page.filters-open').count(),1);
  }
  assert.deepEqual(errors,[],errors.join('\n'));
  await page.close();
 }
  console.log('P2-07 browser fixture: canonical notification list, category, preview, governed approval, project/workspace/workflow/WorkOrder deep links with stale WorkOrder rejection, read/pin/bulk and mobile geometry passed.');
}finally{await browser.close();await new Promise(done=>server.close(done))}
