import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const base=new URL('../',import.meta.url);
const [css,source]=await Promise.all([
  readFile(new URL('pwa/reference-pages.css',base),'utf8'),
  readFile(new URL('pwa/reference-pages.js',base),'utf8')
]);
const browser=await chromium.launch({headless:true});
try{
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  page.setDefaultTimeout(10000);
  await page.setContent('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><div class="app-shell"><header class="topbar">Vishnu</header><nav class="nav">Home</nav><section class="module-panel open" id="modulePanel"><header class="module-head">Activity</header><div class="module-body" id="moduleBody"></div></section></div>',{url:'http://localhost/'});
  await page.addStyleTag({content:css});
  await page.addScriptTag({content:`
    window.escapeHtml=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    window.sectionIcon=()=>'<svg viewBox="0 0 24 24"></svg>';
    window.sectionCap=value=>String(value||'').replace(/[-_]+/g,' ');
    window.showToast=()=>{};
    window.openAppDrawer=()=>{};window.closeAllDrawers=()=>{};window.__activityRequests=[];
    window.api=async path=>{
      window.__activityRequests.push(path);const url=new URL(path,'http://localhost');
      if(url.pathname.endsWith('/activities')){
        const project=url.searchParams.get('project'),system=url.searchParams.get('system'),cursor=url.searchParams.get('cursor');
        const suffix=cursor?'page two':'page one';
        return {activities:[{id:'activity-'+suffix,kind:'work',label:'Work',action:'work.order.'+String(project||'all')+' '+String(system||'all')+' '+suffix,status:'completed',created_at:new Date().toISOString(),details:{project_id:project||'project-a',work_order_id:'work-order-a',plan_id:'plan-a',system:system||'calendar'}}],has_more:!cursor,next_cursor:cursor?null:'cursor-one'};
      }
      return {};
    };
    window.__workDetailCalls=[];window.openProject=async(projectId,tab)=>{window.__workDetailCalls.push(['project',projectId,tab])};window.__vishnuCanonicalProjectWork={openWorkOrderDetail:async(projectId,workOrderId)=>{window.__workDetailCalls.push(['work',projectId,workOrderId]);return true}};window.openModule=name=>{document.getElementById('modulePanel').dataset.surface=name;return Promise.resolve()};
  `});
  await page.addScriptTag({content:source});
  await page.evaluate(()=>window.openModule('activities'));
  await page.getByRole('heading',{name:'Activity'}).waitFor();
  await page.getByPlaceholder('Project ID').fill('project-a');
  await page.getByPlaceholder('Project ID').press('Tab');
  await page.getByPlaceholder('System or integration').fill('calendar');
  await page.getByPlaceholder('System or integration').press('Tab');
  await page.getByText(/project a calendar page one/i).waitFor();
  await page.getByRole('button',{name:'Load more activity'}).click();
  await page.getByText(/project a calendar page two/i).waitFor();
  await page.getByRole('button',{name:'Tasks',exact:true}).click();
  await page.getByText(/project a calendar page one/i).waitFor();
  await page.locator('[data-rp-activity="activity-page one"]').click();
  const openWorkDetail=page.getByRole('button',{name:'Open Work detail'});
  assert.equal(await openWorkDetail.count(),1,`Activity details: ${await page.locator('#moduleBody').innerText()}`);
  await openWorkDetail.click();
  assert.deepEqual(await page.evaluate(()=>window.__workDetailCalls),[['project','project-a','live'],['work','project-a','work-order-a']]);
  const scopedRequests=(await page.evaluate(()=>window.__activityRequests)).filter(path=>path.includes('/activities?'));
  assert.ok(scopedRequests.length>=3,`Expected initial and scoped activity requests: ${JSON.stringify(scopedRequests)}`);
  for(const path of scopedRequests.slice(-2)){
    const url=new URL(path,'http://localhost');
    assert.equal(url.searchParams.get('project'),'project-a');
    assert.equal(url.searchParams.get('system'),'calendar');
  }
  assert.deepEqual(await page.evaluate(()=>window.__referencePageErrors||[]),[]);
}finally{
  await browser.close();
}
