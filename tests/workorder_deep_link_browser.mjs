import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const root=new URL('../',import.meta.url);
const [workRuntime,detailRuntime,globalRuntime]=await Promise.all([
  readFile(new URL('pwa/projects-work-runtime.js',root),'utf8'),
  readFile(new URL('pwa/workorder-detail.js',root),'utf8'),
  readFile(new URL('pwa/global-work-awareness.js',root),'utf8'),
]);
const calls=[];
const summary={authority:'read_only_projection',projects_total:1,projects_with_work:1,active_projects:1,counts:{active:0,ready:0,work_orders:1},living:{state:'needs_attention'},projects:[{project_id:'project-2',project_name:'Research',state:'RECOVERY_REQUIRED'}],work_orders:[{project_id:'project-2',project_name:'Research',plan_id:'plan-2',task_id:'recover-step',work_order_id:'wo-recover',title:'Recover the browser step',worker_type:'browser',status:'RECOVERY_REQUIRED',ready:false}]};
const attention={authority:'read_only_projection',counts:{total:1,approval:0,recovery:1,review:0,blocked:0,urgent:1},living:{authority:'presentation_only',state:'needs_attention'},items:[]};
const snapshot={project_id:'project-2',available:true,authority:'existing_p10_p6_runtime',state:'RECOVERY_REQUIRED',p10_plan:{id:'plan-2',state:'RECOVERY_REQUIRED',tasks:[{id:'recover-step',status:'RECOVERY_REQUIRED'}]},work_plan:{id:'plan-2',version:1,readiness:'blocked',status:'blocked',milestones:[],work_orders:[{id:'wo-recover',title:'Recover the browser step',objective:'Reconcile existing browser state',worker_type:'browser',status:'recovery_required',resource_scope:{metadata:{p10_task_id:'recover-step'}}}]},live_work:{state:'RECOVERY_REQUIRED',task_counts:{RECOVERY_REQUIRED:1},ready_task_ids:[],active_task_ids:[],waiting_approval_task_ids:[],blocked_task_ids:['recover-step']},evidence:{total:0,by_task:{}}};
const detail={project_id:'project-2',plan_id:'plan-2',task_id:'recover-step',work_order_id:'wo-recover',title:'Recover the browser step',objective:'Reconcile the existing browser state before any retry',execution_status:'RECOVERY_REQUIRED',canonical_status:'recovery_required',safe_next_action:{label:'Reconcile current state',reason:'Do not repeat an uncertain action before verification.',authority:'existing recovery authority'},read_only:true};
const html=`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;background:#07101c;color:#eef5ff;font:14px system-ui}</style></head><body><main id="projectHost"></main><script>
var projectCurrent=null,projectTab='overview';window.__routeCalls=[];window.__apiCalls=[];window.prEsc=v=>String(v??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));window.showToast=()=>{};window.confirm=()=>true;
window.vishnuProjectContext=()=>projectCurrent?{id:projectCurrent.id,name:projectCurrent.name}:null;
window.openModule=async name=>window.__routeCalls.push({module:name});
window.openProject=async(id,section)=>{window.__routeCalls.push({project:id,section});projectCurrent={id,name:'Research'};projectTab=section;window.renderProjectLive(document.getElementById('projectHost'),projectCurrent)};
window.api=async(path,options={})=>{window.__apiCalls.push({path,method:options.method||'GET'});if(path==='/projects/project-2/work')return structuredClone(window.__snapshot);if(path==='/projects/project-2/work/plan-2/orders/recover-step')return structuredClone(window.__detail);throw new Error('Unhandled API '+path)};
window.__snapshot=${JSON.stringify(snapshot)};window.__detail=${JSON.stringify(detail)};window.renderProjectPlan=()=>{};window.renderProjectLive=()=>{};
</script><script src="/projects-work-runtime.js"></script><script src="/workorder-detail.js"></script><script src="/global-work-awareness.js"></script></body></html>`;
const server=createServer((req,res)=>{calls.push({url:req.url,method:req.method});if(req.url==='/projects-work-runtime.js'){res.writeHead(200,{'content-type':'application/javascript'});return res.end(workRuntime)}if(req.url==='/workorder-detail.js'){res.writeHead(200,{'content-type':'application/javascript'});return res.end(detailRuntime)}if(req.url==='/global-work-awareness.js'){res.writeHead(200,{'content-type':'application/javascript'});return res.end(globalRuntime)}if(req.url==='/iphone/api/work/summary'){res.writeHead(200,{'content-type':'application/json'});return res.end(JSON.stringify(summary))}if(req.url==='/iphone/api/work/attention'){res.writeHead(200,{'content-type':'application/json'});return res.end(JSON.stringify(attention))}res.writeHead(200,{'content-type':'text/html; charset=utf-8'});res.end(html)});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true});
try{
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/iphone/?project=project-2&section=live&work_order=wo-recover`,{waitUntil:'networkidle'});
  await page.locator('.wo-detail-shell:not([hidden])').waitFor();
  assert.match(await page.locator('.wo-detail-panel').innerText(),/Recover the browser step/);
  assert.deepEqual(await page.evaluate(()=>window.__routeCalls),[{module:'projects'},{project:'project-2',section:'live'}]);
  assert.equal(await page.evaluate(()=>window.__apiCalls.some(call=>call.path==='/projects/project-2/work/plan-2/orders/recover-step'&&call.method==='GET')),true,'the exact canonical Work Detail is read after resolving the WorkOrder reference');
  assert.equal(await page.evaluate(()=>window.__apiCalls.some(call=>call.method!=='GET')),false,'opening a deep link must not mutate or execute Work');
  assert.match(await page.evaluate(()=>location.search),/work_order=wo-recover/,'the URL remains a persistent direct link');
  assert.deepEqual(errors,[],errors.join(' | '));
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.wo-detail-shell').getAttribute('hidden'),'');
}finally{await browser.close();await new Promise(resolve=>server.close(resolve))}
console.log('End-to-end WorkOrder direct-link browser journey passed: trusted route → Project → canonical Work snapshot → read-only detail.');
