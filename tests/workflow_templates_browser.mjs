import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url);const {chromium}=require('playwright');
const source=await readFile(new URL('../pwa/index.html',import.meta.url),'utf8');
const start=source.indexOf('function renderWorkflowPage('),end=source.indexOf('\nlet workflowRefreshTimer',start);
assert.ok(start>=0&&end>start,'canonical Workflows renderer must be present');
const render=source.slice(start,end);
const browser=await chromium.launch({headless:true});
try{
 const page=await browser.newPage({viewport:{width:390,height:844}});
 await page.setContent(`<main id="moduleBody"></main>`);
 await page.evaluate(render=>{
  window.calls=[];window.notices=[];window.confirmations=[];window.failCreate=false;window.failReject=false;window.failActions=new Set();window.failWorkflowRead=false;window.textQueue=[];window.saved=[];window.runs=[];
  window.$=id=>document.getElementById(id);
  window.sectionIcon=()=>'<svg></svg>';window.sectionEscape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  window.sectionHeader=(title)=>`<header><h1>${title}</h1></header>`;window.sectionSearchMarkup=(id,label,value)=>`<input id="${id}" value="${value}">`;
  window.sectionFilterMarkup=()=>'';window.sectionCap=value=>value;window.sectionStamp=()=>'';window.sectionIcon=()=>'<svg></svg>';window.bindSectionHeader=()=>{};
  window.showToast=message=>window.notices.push(message);window.requestText=async()=>window.textQueue.shift()||null;window.requestConfirmation=async message=>{window.confirmations.push(message);return true};
  window.api=async(path,options={})=>{window.calls.push({path,options});if(path==='/workflows'&&options.method!=='POST'&&window.failWorkflowRead){window.failWorkflowRead=false;throw Error('Workflow refresh unavailable')}if(path.includes('/reject')&&window.failReject)throw Error('Approval service unavailable');if(window.failActions.has(path))throw Error('Action service unavailable: '+path);if(path==='/workflows'&&options.method==='POST'){if(window.failCreate)throw Error('Workflow storage unavailable');const item=JSON.parse(options.body);window.saved.push({...item,id:'saved-'+window.saved.length,enabled:true,paused:false});return{};}if(path==='/workflows/pause'){const body=JSON.parse(options.body),item=window.saved.find(workflow=>workflow.id===body.workflow_id);item.paused=body.paused;return {workflow_id:body.workflow_id,paused:body.paused};}if(path==='/workflows/enable'){const body=JSON.parse(options.body),item=window.saved.find(workflow=>workflow.id===body.workflow_id);item.enabled=body.enabled;return {workflow_id:body.workflow_id,enabled:body.enabled};}if(path.startsWith('/workflows/')&&options.method==='PUT'){const id=decodeURIComponent(path.split('/').pop()),item=window.saved.find(workflow=>workflow.id===id),body=JSON.parse(options.body);Object.assign(item,body);return item;}if(path==='/workflows')return {workflows:window.saved,runs:window.runs};return{};};
  window.workflowPageFilter='templates';window.workflowPageQuery='';window.renderWorkflowPage=eval('('+render+')');window.loadWorkflows=async()=>{const data=await api('/workflows');window.renderWorkflowPage(data.workflows||[],data.runs||[])};
  window.renderWorkflowPage([],[]);
 },render);
 assert.equal(await page.locator('[data-workflow-template]').count(),3,'all three templates expose an action');
 await page.locator('[data-workflow-template="1"]').click();
 await page.getByText('Research pipeline',{exact:true}).last().waitFor();
 const post=await page.evaluate(()=>window.calls.find(call=>call.options.method==='POST'));
 assert.equal(post.path,'/workflows');const body=JSON.parse(post.options.body);assert.equal(body.trigger.type,'manual');assert.equal(body.steps[0].kind,'prompt');assert.match(body.steps[0].prompt,/approved sources/);
 assert.equal(await page.locator('.workflow-record').count(),1,'successful template action persists and renders the saved workflow');
 await page.evaluate(()=>{window.failCreate=true;window.workflowPageFilter='templates';window.renderWorkflowPage([],[])});
 const failButton=page.locator('[data-workflow-template="0"]');await failButton.click();
 await page.waitForFunction(()=>window.notices.includes('Workflow storage unavailable'));
 assert.equal(await failButton.isEnabled(),true,'failed create lets the user retry');
 await page.evaluate(()=>{window.runs=[{id:'review-run-1',workflow_title:'Approval review',status:'waiting_approval'}];window.workflowPageFilter='all';window.failReject=true;window.renderWorkflowPage(window.saved,window.runs)});
 const rejectButton=page.locator('[data-run-reject="review-run-1"]');
 assert.equal(await rejectButton.count(),1,'a pending workflow approval should expose an explicit Reject action');
 assert.equal(await page.locator('[data-run-approve="review-run-1"]').count(),1,'the pending workflow approval should retain its Approve action');
 await rejectButton.click();
 await page.waitForFunction(()=>window.notices.includes('Approval service unavailable'));
 assert.equal(await rejectButton.isEnabled(),true,'failed rejection should leave the action retryable');
 await page.evaluate(()=>{window.failReject=false});
 await rejectButton.click();
 await page.waitForFunction(()=>window.calls.some(call=>call.path==='/workflows/runs/review-run-1/reject'));
 assert.equal(await page.evaluate(()=>window.calls.filter(call=>call.path==='/workflows/runs/review-run-1/reject').length),2,
   'Reject should call the canonical workflow rejection endpoint and remain retryable after an error');
 await page.evaluate(()=>{window.runs=[{id:'active-run-1',workflow_title:'Active',status:'running'},{id:'resume-run-1',workflow_title:'Recovery',status:'recovery_required'},{id:'review-run-1',workflow_title:'Approval review',status:'waiting_approval'}];window.workflowPageFilter='all';window.renderWorkflowPage(window.saved,window.runs)});
 const actions=[
  {selector:'[data-workflow-run="saved-0"]',path:'/workflows/saved-0/run'},
  {selector:'[data-run-cancel="active-run-1"]',path:'/workflows/runs/active-run-1/cancel'},
  {selector:'[data-run-resume="resume-run-1"]',path:'/workflows/runs/resume-run-1/resume'},
  {selector:'[data-run-approve="review-run-1"]',path:'/workflows/runs/review-run-1/approve'},
  {selector:'[data-run-reject="review-run-1"]',path:'/workflows/runs/review-run-1/reject'},
 ];
 for(const action of actions){
  await page.evaluate(({path})=>window.failActions.add(path),action);
  const button=page.locator(action.selector);await button.click();
  await page.waitForFunction(path=>window.notices.includes('Action service unavailable: '+path),action.path);
  assert.equal(await button.isEnabled(),true,`${action.path} failure should leave its action retryable`);
  const before=await page.evaluate(path=>window.calls.filter(call=>call.path===path).length,action.path);
  await page.evaluate(({path})=>window.failActions.delete(path),action);
  await page.locator(action.selector).click();
  await page.waitForFunction(({path,before})=>window.calls.filter(call=>call.path===path).length===before+1, {path:action.path,before});
 }
 await page.evaluate(()=>{window.textQueue=['Review workflow','Draft updates for review'];window.failCreate=true});
 await page.locator('#workflowAdd').click();
 await page.waitForFunction(()=>window.notices.includes('Workflow storage unavailable'));
 assert.equal(await page.locator('#workflowAdd').isEnabled(),true,'failed manual creation should stay retryable');
 await page.evaluate(()=>{window.failCreate=false;window.textQueue=['Review workflow','Draft updates for review']});
 await page.locator('#workflowAdd').click();
 await page.waitForFunction(()=>window.saved.some(item=>item.title==='Review workflow'));
 assert.equal(await page.locator('.workflow-record').count(),2,'manual creation persists and refreshes the saved workflow list');
 await page.evaluate(()=>{window.workflowPageFilter='all';window.renderWorkflowPage(window.saved,window.runs);window.textQueue=['Research workflow updated','Use only approved material and request review before sharing.']});
 const editWorkflow=page.locator('[data-workflow-edit="saved-0"]');
 assert.equal(await editWorkflow.count(),1,'supported single-prompt manual workflows expose Edit');
 await editWorkflow.click();
 await page.waitForFunction(()=>window.calls.some(call=>call.path==='/workflows/saved-0'&&call.options.method==='PUT'));
 const updateCall=await page.evaluate(()=>window.calls.find(call=>call.path==='/workflows/saved-0'&&call.options.method==='PUT'));
 const updateBody=JSON.parse(updateCall.options.body);assert.equal(updateBody.title,'Research workflow updated');assert.match(updateBody.steps[0].prompt,/approved material/);
 assert.equal(await page.locator('[data-workflow-pause="saved-0"]').count(),1,'enabled workflows expose Pause');
 await page.locator('[data-workflow-pause="saved-0"]').click();
 await page.waitForFunction(()=>window.saved.find(item=>item.id==='saved-0')?.paused===true);
 assert.equal(await page.locator('[data-workflow-resume="saved-0"]').count(),1,'paused workflows expose Resume');
 assert.equal(await page.locator('[data-workflow-run="saved-0"]').isDisabled(),true,'paused workflows cannot be run from the page');
 await page.locator('[data-workflow-resume="saved-0"]').click();
 await page.waitForFunction(()=>window.saved.find(item=>item.id==='saved-0')?.paused===false);
 assert.equal(await page.locator('[data-workflow-run="saved-0"]').isDisabled(),false,'resumed workflows can be run again');
 await page.evaluate(()=>{const item=window.saved.find(workflow=>workflow.id==='saved-1');item.enabled=false;window.renderWorkflowPage(window.saved,window.runs)});
 assert.equal(await page.locator('[data-workflow-enable="saved-1"]').count(),1,'disabled workflows expose Enable');
 assert.equal(await page.locator('[data-workflow-run="saved-1"]').isDisabled(),true,'disabled workflows cannot be run');
 await page.locator('[data-workflow-enable="saved-1"]').click();
 await page.waitForFunction(()=>window.saved.find(item=>item.id==='saved-1')?.enabled===true);
 assert.ok(await page.evaluate(()=>window.confirmations.includes('Enable this workflow? It may run when its trigger matches.')),'enabling should explain that matching triggers may run the workflow');
 assert.equal(await page.locator('[data-workflow-run="saved-1"]').isDisabled(),false,'enabled workflows can be run');
 await page.evaluate(()=>{window.workflowPageFilter='templates';window.renderWorkflowPage(window.saved,window.runs);window.failWorkflowRead=true});
 const refreshFailureTemplate=page.locator('[data-workflow-template="2"]');
 const savedBeforeRefreshFailure=await page.evaluate(()=>window.saved.length);
 await refreshFailureTemplate.click();
 await page.waitForFunction(()=>window.notices.includes('Workflow template was added, but the list could not refresh. Use Refresh to check its current state.'));
 assert.equal(await page.evaluate(()=>window.saved.length),savedBeforeRefreshFailure+1,'a refresh failure must not hide the successful template save');
 assert.equal(await refreshFailureTemplate.isDisabled(),true,'a successful template save with failed refresh must not invite duplicate submission');
 console.log('Workflow browser checks passed: create/edit/pause/resume/enable/run/cancel/approval actions call canonical routes, communicate errors, and preserve retry and duplicate safeguards.');
}finally{await browser.close();}
