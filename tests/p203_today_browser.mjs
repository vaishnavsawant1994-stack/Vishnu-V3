import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,mkdir} from 'node:fs/promises';
import {chromium} from 'playwright';

const js=await readFile(new URL('../pwa/p203-today.js',import.meta.url),'utf8');
const css=await readFile(new URL('../pwa/p203-today.css',import.meta.url),'utf8');
const dir=process.env.P203_SCREENSHOT_DIR;
if(dir)await mkdir(dir,{recursive:true});
let approvals=[],requests=[],created=[],taskStates={},failedMutations={};
const localDay=()=>{const formatter=new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'});const parts=Object.fromEntries(formatter.formatToParts(new Date()).filter(x=>x.type!=='literal').map(x=>[x.type,x.value]));return parts.year+'-'+parts.month+'-'+parts.day};
const today=localDay();
const html='<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/client.css"><script>window.localeZone=()=>"Asia/Kolkata";window.formatUserTime=d=>new Intl.DateTimeFormat("en-IN",{hour:"2-digit",minute:"2-digit",hour12:false,timeZone:"Asia/Kolkata"}).format(d);window.formatUserDate=(d,o)=>new Intl.DateTimeFormat("en-IN",{...o,timeZone:"Asia/Kolkata"}).format(d);</script></head><body class="today-command-mode"><div id="todayCommandDashboard"></div><script src="/client.js"></script><script>'+
'window.calls=[];window.vishnuTodayP203Bridge={api:async(path,opts={})=>{const res=await fetch("/iphone/api"+path,{method:opts.method||"GET",headers:{"Content-Type":"application/json"},body:opts.body});const x=await res.json();if(!res.ok){const e=new Error(x.detail);e.status=res.status;throw e}return x},name:()=>"Test Owner",toast:msg=>window.calls.push(["toast",msg]),close:()=>window.calls.push(["close"]),runPrompt:async text=>window.calls.push(["prompt",text]),create:async(kind,day)=>window.calls.push(["create",kind,day]),attention:()=>window.calls.push(["attention"]),search:()=>window.calls.push(["search"]),navigate:mod=>window.calls.push(["navigate",mod]),goChat:()=>window.calls.push(["chat"]),attach:()=>window.calls.push(["attach"]),voice:()=>window.calls.push(["voice"]),openProject:id=>window.calls.push(["project",id])};window.vishnuP203.load();'+
'</script></body></html>';
const server=createServer(async(req,res)=>{
 const url=new URL(req.url,'http://localhost');
 function out(data,status=200,mime='application/json'){res.writeHead(status,{'content-type':mime});res.end(mime==='application/json'?JSON.stringify(data):data)}
 if(url.pathname==='/')return out(html,200,'text/html');
 if(url.pathname==='/client.js')return out(js,200,'application/javascript');
 if(url.pathname==='/client.css')return out(css,200,'text/css');
 requests.push(url.pathname+url.search);
 const path=url.pathname;
 if(path==='/iphone/api/everyday/timeline'){
   const day=url.searchParams.get('day');
   return out({items:day===today?[{id:'task-a',title:'Real scheduled task',kind:'task',due_at:day,status:taskStates['task-a']||'scheduled'},{id:'task-b',title:'Lifecycle task',kind:'task',due_at:day,status:taskStates['task-b']||'scheduled'},{id:'task-c',title:'Dismissal task',kind:'task',due_at:day,status:taskStates['task-c']||'scheduled'},{id:'meeting-a',title:'Real meeting',kind:'commitment',due_at:day+'T00:27:00Z',status:'scheduled'}]:[]});
 }
 if(path==='/iphone/api/projects/timeline')return out({items:url.searchParams.get('day')===today?[{id:'project-task-one',project_id:'project-one',project_name:'Verified Project',title:'Project task scheduled',status:'planned',due_date:today}]:[]});
 if(path==='/iphone/api/approvals-center')return out({approvals});
 if(path==='/iphone/api/approvals-center/approval-one')return out({approval_id:'approval-one',title:'Approve test change',tool:'governed_tool',description:'Exact test action',status:'pending'});
 if(path==='/iphone/api/approval/approval-one/approve'){approvals=[];return out({status:'approved',reply:'Approved through canonical authority.'})}
 if(path==='/iphone/api/work/attention')return out({items:[],counts:{total:0}});
 if(path==='/iphone/api/work/summary')return out({counts:{active:0},work_orders:[]});
 if(path==='/iphone/api/projects')return out({projects:[{id:'project-one',name:'Verified Project',status:'active',progress_percent:42},{id:'archived-one',name:'Archived Project',status:'archived'}]});
 if(path==='/iphone/api/agents/summary')return out({working_now:0,active_instances:0,total_agents:8});
 if(path==='/iphone/api/agents')return out({agents:[{name:'Definition not running'}]});
 if(path==='/iphone/api/activities')return out({activities:[{id:'log-1',action:'Real audit event',created_at:new Date().toISOString(),status:'completed'}]});
 if(/^\/iphone\/api\/everyday\/items\/(task-a|task-b|task-c)$/.test(path)){const id=path.split('/').at(-1);const title=({'task-a':'Real scheduled task','task-b':'Lifecycle task','task-c':'Dismissal task'})[id];return out({item:{id,title,due_at:today,status:taskStates[id]||'scheduled',source:'today_ui'}})}
 const mutation=path.match(/^\/iphone\/api\/everyday\/(task-a|task-b|task-c)\/(complete|snooze|reschedule|cancel|dismiss)$/);
 if(mutation){const [,id,action]=mutation;if(failedMutations[action]){failedMutations[action]--;return out({detail:'Temporary task update failure'},503)}const raw=await new Promise(resolve=>{let body='';req.on('data',chunk=>body+=chunk);req.on('end',()=>resolve(body))});let body={};try{body=raw?JSON.parse(raw):{}}catch{};created.push({id,action,body});taskStates[id]=({complete:'completed',snooze:'snoozed',reschedule:'scheduled',cancel:'cancelled',dismiss:'dismissed'})[action];return out({id,status:taskStates[id],...(action==='snooze'?{snoozed_until:body.until}:{}),...(action==='reschedule'?{due_at:body.due_at}:{})})}
 return out({detail:'Unmapped test endpoint'},404);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_EXECUTABLE_PATH?{executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH}:{})}),port=server.address().port;
try{
 for(const width of [320,390,1440]){
  approvals=[{approval_id:'approval-one',title:'Approve test change',status:'pending',description:'A governed action'}];
  requests=[];created=[];taskStates={};failedMutations={};
  const mobile=width<500,page=await browser.newPage({viewport:{width,height:mobile?844:960},deviceScaleFactor:mobile?2:1,isMobile:mobile,hasTouch:mobile});
  const errors=[];let dismissNextConfirm=false;page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',dialog=>{if(dialog.type()==='prompt')return dialog.accept('2026-11-21');if(dismissNextConfirm){dismissNextConfirm=false;return dialog.dismiss()}return dialog.accept()});
  await page.goto('http://127.0.0.1:'+port+'/');
  await page.locator('.p203-shell').waitFor();
  await page.getByRole('heading',{name:/Good (Morning|Afternoon|Evening), Test Owner/}).waitFor();
  await page.getByText('Real scheduled task').first().waitFor();
  await page.getByText('05:57',{exact:true}).waitFor();
  assert.match(await page.locator('.p203-source').innerText(),/Asia\/Kolkata/,'Today must use the saved Vishnu time zone');
  assert.ok(await page.getByText('Verified Project').count()>0,'canonical Project visible');
  assert.equal(await page.getByText('Definition not running').count(),0,'catalog agents must not pretend to be running');
  assert.ok((await page.locator('.p203-metric strong').allTextContents()).includes('1'),'real approval count');
  assert.ok(! (await page.locator('#todayCommandDashboard').innerText()).includes('Archived Project'),'archived Project hidden');
  await page.locator('[data-p203="summarize"]').click();
  const groundedDraft=await page.locator('#p203TopDraft').inputValue();
  assert.ok(groundedDraft.includes('Real scheduled task')&&groundedDraft.includes('Project task scheduled')&&groundedDraft.includes('Verified Project'),'Quick AI action must preview verified source data');
  assert.equal(await page.evaluate(()=>window.calls.filter(x=>x[0]==='prompt').length),0,'Quick actions may not send data without review');
  await page.locator('[data-p203="approvalDetail"]').first().click();
  await page.getByText('Exact test action').waitFor();
  await page.getByRole('button',{name:'Approve after review'}).click();
  await page.waitForFunction(()=>document.querySelector('.p203-metric.red strong')?.textContent==='0');
  assert.ok(requests.some(x=>x==='/iphone/api/approval/approval-one/approve'));
  await page.locator('#p203TopDraft').fill('Ask about my verified day');
  assert.equal(await page.locator('#p203BottomDraft').inputValue(),'Ask about my verified day','the upper and lower composer share one draft');
  await page.locator('#p203HeroForm .p203-send').click();
  assert.deepEqual((await page.evaluate(()=>window.calls.filter(x=>x[0]==='prompt').at(-1))),['prompt','Ask about my verified day']);
  const before=await page.locator('.p203-date-label').textContent();
  await page.locator('[data-p203="nextDay"]').click();
  await page.waitForFunction(previous=>document.querySelector('.p203-date-label')?.textContent!==previous,before);
  await page.getByText(/Nothing scheduled for/).waitFor();
  assert.ok(!await page.getByText('Real scheduled task').count(),'date-dependent source switched');
  await page.locator('[data-p203="goToday"]').click();
  await page.getByText('Real scheduled task').first().waitFor();
  await page.getByText('Project task scheduled').first().waitFor();
  await page.locator('[data-p203="item"][data-id="task-a"]').first().click();
  await page.locator('#p203DialogActions').getByRole('button',{name:'Complete'}).click();
  assert.equal(created.findLast(item=>item.id==='task-a')?.action,'complete','Complete should use the canonical Today mutation');
  assert.equal(taskStates['task-a'],'completed','completion should refresh the canonical item state');
  failedMutations.snooze=1;
  await page.locator('[data-p203="item"][data-id="task-b"]').first().click();
  await page.locator('#p203DialogActions').getByRole('button',{name:'Snooze one hour'}).click();
  await page.waitForFunction(()=>window.calls.some(call=>call[0]==='toast'&&String(call[1]).includes('Temporary task update failure')));
  assert.equal(taskStates['task-b'],undefined,'failed mutation must not change the canonical item state');
  await page.locator('[data-p203="item"][data-id="task-b"]').first().click();
  await page.locator('#p203DialogActions').getByRole('button',{name:'Snooze one hour'}).click();
  assert.equal(created.findLast(item=>item.id==='task-b')?.action,'snooze','Snooze should be retryable after an API error');
  assert.ok(created.findLast(item=>item.id==='task-b').body.until,'Snooze should send a concrete timezone-aware instant');
  await page.locator('[data-p203="item"][data-id="task-b"]').first().click();
  await page.locator('#p203DialogActions').getByRole('button',{name:'Reschedule'}).click();
  assert.equal(created.findLast(item=>item.id==='task-b')?.body.due_at,'2026-11-21','Reschedule should persist the selected local calendar date');
  assert.equal(created.findLast(item=>item.id==='task-b')?.body.timezone,'Asia/Kolkata','Reschedule should send the saved Vishnu timezone');
  await page.locator('[data-p203="item"][data-id="task-b"]').first().click();
  await page.locator('#p203DialogActions').getByRole('button',{name:'Cancel'}).click();
  assert.equal(taskStates['task-b'],'cancelled','confirmed Cancel should update the canonical item state');
  dismissNextConfirm=true;
  await page.locator('[data-p203="item"][data-id="task-c"]').first().click();
  await page.locator('#p203DialogActions').getByRole('button',{name:'Dismiss'}).click();
  assert.equal(taskStates['task-c'],undefined,'declining Dismiss must preserve the active item');
  await page.locator('[data-p203="item"][data-id="task-c"]').first().click();
  await page.locator('#p203DialogActions').getByRole('button',{name:'Dismiss'}).click();
  assert.equal(created.findLast(item=>item.id==='task-c')?.action,'dismiss','confirmed Dismiss should use the canonical Today mutation');
  assert.equal(taskStates['task-c'],'dismissed','dismissal should persist and refresh the item state');
  await page.waitForFunction(()=>document.querySelectorAll('[data-p203="item"][data-id="task-c"]').length===0);
  assert.equal(await page.locator('[data-p203="item"][data-id="task-c"]').count(),0,'dismissed items must disappear from the active Today list');
  await page.locator('[data-p203="projectTask"]').first().click();
  assert.deepEqual(await page.evaluate(()=>window.calls.filter(x=>x[0]==='project').at(-1)),['project','project-one']);
  await page.locator('[data-p203="addEvent"]').click();
  assert.deepEqual(await page.evaluate(()=>window.calls.filter(x=>x[0]==='create').at(-1)),['create','meeting',today]);
  await page.locator('.p203-top [data-p203="notifications"]').click();
  assert.deepEqual(await page.evaluate(()=>window.calls.filter(x=>x[0]==='navigate').at(-1)),['navigate','notifications'],'Notifications shortcut opens the existing canonical inbox');
  if(!mobile){
   await page.locator('.p203-composer-tools [data-p203="model"]').click();
   await page.locator('#p203DialogActions').getByRole('button',{name:'AI Settings'}).click();
   assert.deepEqual(await page.evaluate(()=>window.calls.filter(x=>x[0]==='navigate').at(-1)),['navigate','ai-settings'],'Today AI Settings routes to the shared model-settings entry point');
  }
  if(mobile){
   await page.locator('.p203-quick [data-p203="model"]').click();
   await page.locator('#p203DialogActions').getByRole('button',{name:'AI Settings'}).click();
   assert.deepEqual(await page.evaluate(()=>window.calls.filter(x=>x[0]==='navigate').at(-1)),['navigate','ai-settings'],
     'Phone Today AI Settings is reachable from the visible quick actions');
   await page.getByRole('navigation',{name:'Today mobile navigation'}).waitFor();
   assert.equal(await page.locator('.p203-mobile-nav [aria-current="page"]').count(),1);
   const geometry=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));
   assert.ok(geometry.scroll<=geometry.width+3,'No mobile overflow '+JSON.stringify(geometry));
  }
  if(dir)await page.screenshot({path:dir+'/today-'+width+'.png',fullPage:false});
  assert.deepEqual(errors,[],errors.join(' | '));
  await page.close();
 }
}finally{await browser.close();await new Promise(resolve=>server.close(resolve))}
console.log('P2-03 desktop/mobile canonical read model, approval review, date switching, draft sync, and complete/snooze/reschedule/cancel/dismiss item actions, decline/confirm behavior, and terminal-item filtering qualified.');
