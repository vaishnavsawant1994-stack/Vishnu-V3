import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url);const {chromium}=require('playwright');
const source=await readFile(new URL('../pwa/index.html',import.meta.url),'utf8');
const start=source.indexOf('function renderWorkflowPage('),end=source.indexOf('\nasync function loadWorkflows()',start);
assert.ok(start>=0&&end>start,'canonical Workflows renderer must be present');
const render=source.slice(start,end);
const browser=await chromium.launch({headless:true});
try{
 const page=await browser.newPage({viewport:{width:390,height:844}});
 await page.setContent(`<main id="moduleBody"></main><input id="workflowSearch"><button id="workflowRefresh"></button><button id="workflowAdd"></button>`);
 await page.evaluate(render=>{
  window.calls=[];window.notices=[];window.failCreate=false;window.saved=[];
  window.$=id=>document.getElementById(id);
  window.sectionIcon=()=>'<svg></svg>';window.sectionEscape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  window.sectionHeader=(title)=>`<header><h1>${title}</h1></header>`;window.sectionSearchMarkup=(id,label,value)=>`<input id="${id}" value="${value}">`;
  window.sectionFilterMarkup=()=>'';window.sectionCap=value=>value;window.sectionStamp=()=>'';window.sectionIcon=()=>'<svg></svg>';window.bindSectionHeader=()=>{};
  window.showToast=message=>window.notices.push(message);window.requestText=async()=>null;window.requestConfirmation=async()=>true;
  window.api=async(path,options={})=>{window.calls.push({path,options});if(path==='/workflows'&&options.method==='POST'){if(window.failCreate)throw Error('Workflow storage unavailable');const item=JSON.parse(options.body);window.saved.push({...item,id:'saved-'+window.saved.length,enabled:true,paused:false});return{};}if(path==='/workflows')return {workflows:window.saved,runs:[]};return{};};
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
 console.log('Workflow template browser checks passed: all templates actionable, saved via governed API, and errors keep retry available.');
}finally{await browser.close();}
