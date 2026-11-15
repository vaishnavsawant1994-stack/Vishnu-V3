import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url);const {chromium}=require('playwright');
const source=await readFile(new URL('../pwa/index.html',import.meta.url),'utf8');
const dialogStart=source.indexOf('<dialog id="workflowEditorDialog"'),dialogEnd=source.indexOf('</dialog>',dialogStart)+9;
const codeStart=source.indexOf('let workflowEditorState=null,workflowEditorReturnFocus=null;'),codeEnd=source.indexOf("let workflowPageFilter='all'",codeStart);
assert.ok(dialogStart>=0&&dialogEnd>dialogStart&&codeStart>=0&&codeEnd>codeStart,'workflow editor dialog and implementation must be present');
const dialogMarkup=source.slice(dialogStart,dialogEnd),editorCode=source.slice(codeStart,codeEnd);
const browser=await chromium.launch({headless:true});
try{
 const page=await browser.newPage({viewport:{width:900,height:900}});page.on('pageerror',error=>{throw error});
 await page.setContent(dialogMarkup);
 await page.evaluate(code=>{
  window.$=id=>document.getElementById(id);window.escapeHtml=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  window.clampManagedDialog=dialog=>{dialog.style.transform='translate3d(20px,20px,0)'};window.beginDialogDrag=()=>{};window.calls=[];window.notices=[];window.failSave=false;window.activeModule='workflows';
  window.api=async(path,options)=>{window.calls.push({path,method:options.method,body:JSON.parse(options.body)});if(window.failSave)throw Error('Workflow storage unavailable');return {id:'new-workflow'}};
  window.showToast=message=>window.notices.push(message);window.loadWorkflows=async()=>{};
  window.workflowEditor=new Function(code+';return {openWorkflowEditor,buildPayload:workflowEditorPayload,stepCount:()=>workflowEditorState?.steps.length}')();
 },editorCode);
 const existing={id:'weekly-1',title:'Weekly review',enabled:true,paused:false,trigger:{type:'schedule',repeat:'weekly',timezone:'UTC',local_time:'08:00',weekday:1},next_run_at:'2026-11-16T08:00:00+00:00',interval_seconds:null,policy:{max_runtime_seconds:1200,max_steps:25,max_retries:5,max_concurrent_runs:3,max_model_calls:70,max_tool_calls:30,max_cost:12,approval_threshold:'consequential'},steps:[
  {kind:'prompt',prompt:'Old instructions',retries:1,timeout_seconds:90,review_scope:'linked-project-only'},
  {kind:'condition',condition:{path:'project.ready',op:'truthy'},retries:0,timeout_seconds:30},
  {kind:'set',key:'summary',value:{reviewed:false},retries:0,timeout_seconds:30},
  {kind:'emit',event:'review.ready',payload:{source:'project'},retries:0,timeout_seconds:30},
 ]};
 await page.evaluate(workflow=>workflowEditor.openWorkflowEditor(workflow),existing);
 await page.locator('#workflowEditorName').fill('Weekly review updated');
 await page.locator('#workflowEditorTriggerType').selectOption('schedule');
 await page.locator('#workflowEditorNextRun').fill('2026-11-17T10:30');
 await page.locator('#workflowEditorRepeat').selectOption('weekly');
 await page.locator('#workflowEditorTimezone').fill('Asia/Kolkata');
 await page.locator('#workflowEditorLocalTime').fill('07:15');
 await page.locator('#workflowEditorWeekday').selectOption('2');
 await page.locator('[data-workflow-policy="max_runtime_seconds"]').fill('');
 const callsBeforePolicy=await page.evaluate(()=>calls.length);await page.locator('#workflowEditorSave').click();
 await expectText(page,'max runtime seconds must be between 1 and 86400.');
 assert.equal(await page.evaluate(()=>calls.length),callsBeforePolicy,'out-of-range policy values must block the API write');
 await page.locator('[data-workflow-policy="max_runtime_seconds"]').fill('1800');
 await page.locator('[data-workflow-policy="max_tool_calls"]').fill('45');
 await page.locator('#workflowEditorApprovalThreshold').selectOption('read_only');
 await page.locator('[data-step-prompt="0"]').fill('Use current approved project details.');
 await page.locator('[data-step-retries="0"]').fill('3');
 await page.locator('[data-step-condition="1"]').fill('not-json');
 const callsBefore=await page.evaluate(()=>calls.length);
 await page.locator('#workflowEditorSave').click();
 await expectText(page,'Step 2 condition must be valid JSON.');
 assert.equal(await page.evaluate(()=>calls.length),callsBefore,'invalid JSON should block the API write');
 await page.locator('[data-step-condition="1"]').fill('{"any":[{"path":"project.ready","op":"truthy"}]}');
 await page.locator('[data-step-value="2"]').fill('{"reviewed":true,"source":"workspace"}');
 await page.locator('[data-step-payload="3"]').fill('{"source":"workspace","approved":true}');
 await page.evaluate(()=>{window.expectedNextRun=new Date(document.getElementById('workflowEditorNextRun').value).toISOString()});
 await page.locator('#workflowEditorSave').click();
 await page.waitForFunction(()=>window.calls.some(call=>call.path==='/workflows/weekly-1'&&call.method==='PUT'));
 const update=await page.evaluate(()=>calls.find(call=>call.path==='/workflows/weekly-1'&&call.method==='PUT'));
 assert.equal(update.body.title,'Weekly review updated');assert.equal(update.body.trigger.type,'schedule');assert.equal(update.body.trigger.repeat,'weekly');assert.equal(update.body.trigger.timezone,'Asia/Kolkata');assert.equal(update.body.trigger.local_time,'07:15');assert.equal(update.body.trigger.weekday,2);assert.equal(update.body.next_run_at,await page.evaluate(()=>expectedNextRun));assert.equal(update.body.interval_seconds,null);assert.equal(update.body.trigger.policy.max_runtime_seconds,1800);assert.equal(update.body.trigger.policy.max_tool_calls,45);assert.equal(update.body.trigger.policy.approval_threshold,'read_only');assert.equal(update.body.trigger.policy.max_cost,12,'policy fields outside the editor must be preserved');
 assert.deepEqual(update.body.steps.map(step=>step.kind),['prompt','condition','set','emit']);assert.match(update.body.steps[0].prompt,/approved project/);assert.equal(update.body.steps[0].retries,3);assert.equal(update.body.steps[0].review_scope,'linked-project-only','editing must preserve step metadata the editor does not expose');assert.deepEqual(update.body.steps[1].condition,{any:[{path:'project.ready',op:'truthy'}]});assert.deepEqual(update.body.steps[2].value,{reviewed:true,source:'workspace'});assert.deepEqual(update.body.steps[3].payload,{source:'workspace',approved:true});
 await page.waitForFunction(()=>!document.getElementById('workflowEditorDialog').open);
 await page.evaluate(()=>workflowEditor.openWorkflowEditor(null));
 await page.locator('#workflowEditorName').fill('Event workflow');
 await page.locator('[data-step-prompt="0"]').fill('Draft a safe event summary.');
 await page.locator('#workflowEditorTriggerType').selectOption('event');
 await page.locator('#workflowEditorEvent').fill('project.completed');
 await page.locator('#workflowEditorEventCondition').fill('{"all":[{"path":"event.project_id","op":"truthy"}]}');
 await page.locator('#workflowEditorAddStep').click();
 assert.equal(await page.locator('[data-workflow-step]').count(),2,'Add step should render a second step');
 await page.locator('[data-step-kind="1"]').selectOption('set');
 await page.locator('[data-step-key="1"]').fill('result');
 await page.locator('[data-step-value="1"]').fill('"ready"');
 await page.locator('#workflowEditorSave').click();
 await page.waitForFunction(()=>window.calls.some(call=>call.path==='/workflows'&&call.method==='POST'));
 const create=await page.evaluate(()=>calls.find(call=>call.path==='/workflows'&&call.method==='POST'));
 assert.equal(create.body.trigger.type,'event');assert.equal(create.body.trigger.event,'project.completed');assert.deepEqual(create.body.trigger.condition,{all:[{path:'event.project_id',op:'truthy'}]});assert.deepEqual(create.body.steps.map(step=>step.kind),['prompt','set']);assert.equal(create.body.steps[1].key,'result');assert.equal(create.body.steps[1].value,'ready');
 await page.waitForFunction(()=>!document.getElementById('workflowEditorDialog').open);
 await page.evaluate(()=>workflowEditor.openWorkflowEditor(null));
 await page.locator('#workflowEditorName').fill('Failed save');await page.locator('[data-step-prompt="0"]').fill('Save me');
 await page.evaluate(()=>{window.failSave=true});await page.locator('#workflowEditorSave').click();
 await page.waitForFunction(()=>document.getElementById('workflowEditorError').textContent==='Workflow storage unavailable');
 assert.equal(await page.locator('#workflowEditorDialog').evaluate(dialog=>dialog.open),true,'a failed save should leave the editor open for correction or retry');
 assert.equal(await page.locator('#workflowEditorSave').isEnabled(),true,'a failed save should remain retryable');
 console.log('Workflow editor browser checks passed: all trigger types and step types serialize correctly, invalid JSON blocks writes, and API failures remain editable.');
}finally{await browser.close();}
async function expectText(page,text){await page.waitForFunction(expected=>document.getElementById('workflowEditorError').textContent===expected,text)}
