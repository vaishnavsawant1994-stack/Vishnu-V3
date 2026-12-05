import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url);const {chromium}=require('playwright');
const source=await readFile(new URL('../pwa/index.html',import.meta.url),'utf8');
const start=source.indexOf('function renderWorkflowPage('),end=source.indexOf('let workflowRefreshTimer',start);
assert.ok(start>=0&&end>start,'canonical Workflows renderer must be present');
const render=source.slice(start,end);
const browser=await chromium.launch({headless:true});
try{
 const page=await browser.newPage({viewport:{width:390,height:844}});
 await page.setContent('<main id="moduleBody"></main>');
 await page.evaluate(render=>{
  window.calls=[];window.notices=[];window.confirmations=[];window.failArchive=true;window.saved=[{id:'wf-1',title:'Preserved workflow',enabled:true,paused:false,trigger:{type:'manual'},steps:[{kind:'prompt',prompt:'Keep history.'}]}];window.runs=[];
  window.$=id=>document.getElementById(id);window.openWorkflowEditor=()=>{};
  window.sectionIcon=()=>'<svg></svg>';window.sectionEscape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  window.sectionHeader=title=>'<header><h1>'+title+'</h1></header>';window.sectionSearchMarkup=(id,label,value)=>'<input id="'+id+'" value="'+value+'">';
  window.sectionFilterMarkup=(id,items,active)=>'<nav>'+items.map(([key,label])=>'<button data-filter-group="'+id+'" data-filter="'+key+'">'+label+'</button>').join('')+'</nav>';
  window.sectionCap=value=>value;window.sectionStamp=()=>'';window.bindSectionHeader=()=>{};window.showToast=message=>window.notices.push(message);
  window.requestConfirmation=async message=>{window.confirmations.push(message);return true};
  window.api=async(path,options={})=>{
   window.calls.push({path,method:options.method||'GET'});
   if(options.method==='DELETE'){
    if(window.failArchive){window.failArchive=false;throw Error('Archive service unavailable')}
    const item=window.saved.find(workflow=>workflow.id==='wf-1');item.archived_at='2026-11-16T00:00:00+00:00';item.archived_enabled=item.enabled;item.archived_paused=item.paused;item.enabled=false;item.paused=true;return item;
   }
   if(options.method==='POST'&&path.endsWith('/restore')){const item=window.saved.find(workflow=>workflow.id==='wf-1');item.archived_at=null;item.enabled=item.archived_enabled;item.paused=item.archived_paused;return item}
   return {workflows:path.includes('include_archived=true')?window.saved:window.saved.filter(workflow=>!workflow.archived_at),runs:window.runs};
  };
  window.workflowPageFilter='all';window.workflowPageQuery='';window.workflowSchedulerStatus=null;window.workflowScheduleSummary=()=> 'Manual workflow';window.renderWorkflowPage=eval('('+render+')');
  window.loadWorkflows=async()=>{const data=await api('/workflows'+(window.workflowPageFilter==='archived'?'?include_archived=true':''));window.renderWorkflowPage(data.workflows||[],data.runs||[])};
  window.renderWorkflowPage(window.saved,window.runs);
 },render);
 const archive=page.locator('[data-workflow-archive="wf-1"]');
 await archive.click();
 await page.waitForFunction(()=>window.notices.includes('Archive service unavailable'));
 assert.equal(await archive.isEnabled(),true,'archive errors leave a retryable control');
 await archive.click();
 await page.waitForFunction(()=>window.saved[0].archived_at);
 assert.ok(await page.evaluate(()=>window.confirmations.some(message=>message.includes('run history stays available'))),'archive confirmation explains preserved history and restore');
 await page.evaluate(()=>{window.workflowPageFilter='archived';window.renderWorkflowPage(window.saved,window.runs)});
 assert.equal(await page.locator('.workflow-record').count(),1,'archived workflows appear in the archive filter');
 assert.equal(await page.locator('[data-workflow-run="wf-1"]').count(),0,'archived workflows cannot be run from the page');
 const restore=page.locator('[data-workflow-restore="wf-1"]');
 assert.equal(await restore.count(),1,'archived workflows expose Restore');
 await restore.click();
 assert.ok(await page.evaluate(()=>window.confirmations.some(message=>message.includes('previous enabled state'))),'restore confirmation explains when the workflow may run again');
 await page.waitForFunction(()=>window.calls.some(call=>call.path==='/workflows/wf-1/restore'));
 assert.equal(await page.evaluate(()=>window.saved[0].enabled),true,'restore returns the workflow to its former enabled state');
 assert.equal(await page.evaluate(()=>window.saved[0].paused),false,'restore returns the workflow to its former pause state');
 assert.equal(await page.locator('.workflow-record').count(),0,'a restored workflow leaves the archive view');
 console.log('Workflow archive browser checks passed: confirmation, retry, archive filtering, run lockout and reversible restore.');
}finally{await browser.close();}
