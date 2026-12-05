import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const base=(process.env.PWA_PREVIEW_URL||'http://127.0.0.1:8771').replace(/\/$/,'');
const modules=[
  ['conversations','Conversations'],['today','Your focus'],['labs','Workspaces'],
  ['labs-directory','Open Projects'],['projects','Projects'],['search','Global Search'],
  ['ai-intelligence','AI Intelligence & Models'],['memory','Ambient memory'],['automations','Automations'],
  ['file-preview','My Files & AI Analysis'],['knowledge','Knowledge & Notes'],
  ['tools','Tools'],['devices','Trusted Devices'],['activities','Activity'],['work','Live work'],
  ['dashboard','Overview'],['settings','Settings'],['workflows','Workflows'],
  ['system','System Status']
];
async function clickModuleNavigation(page,module){
  if(module==='search'){
    await page.locator('#referenceDesktopSidebar [data-reference-search]').click();
    return;
  }
  if(module==='system'){
    await page.locator('#referenceDesktopSidebar [data-app-module="home"]').click();
    await page.getByRole('button',{name:/View system status/}).click();
    return;
  }
  const button=page.locator(`#referenceDesktopSidebar [data-app-module="${module}"]`);
  if(await button.count()&&!(await button.first().isVisible())){
    const more=page.locator('#referenceDesktopSidebar .p2-sidebar-more');
    await more.click();
    assert.equal(await more.getAttribute('aria-expanded'),'true','More should expose its accessible navigation menu');
    assert.equal(await page.locator('#p2SidebarMoreMenu').getAttribute('role'),'menu');
    if(module==='activities'){
      await page.waitForFunction(()=>document.querySelector('#p2SidebarMoreMenu')?.contains(document.activeElement),null,{timeout:3000});
      await page.keyboard.press('Escape');
      await page.locator('#p2SidebarMoreMenu').waitFor({state:'detached'});
      assert.equal(await more.getAttribute('aria-expanded'),'false','Escape should close More and restore its collapsed state');
      assert.ok(await more.evaluate(element=>element===document.activeElement),'Escape should return focus to More');
      await more.click();
    }
    await page.locator(`#p2SidebarMoreMenu [data-p2-more-module="${module}"]`).click();
    await page.locator('#p2SidebarMoreMenu').waitFor({state:'detached'});
    return;
  }
  await button.waitFor({state:'visible',timeout:10000});
  await button.click();
}
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined});
try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}});
  const errors=[];
  let emergencyStopWrites=0;
  let approvalDecisionWrites=0;
  let workAttentionReads=0,notificationCenterReads=0;
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',request=>{if(request.method()==='GET'&&request.url().includes('/work/attention?limit=200'))workAttentionReads++;if(request.method()==='GET'&&request.url().includes('/notifications-center?limit=80'))notificationCenterReads++;if(request.method()==='POST'&&request.url().endsWith('/system/emergency-stop'))emergencyStopWrites++;if(request.method()==='POST'&&/\/approval\/[^/]+\/(approve|reject)$/.test(request.url()))approvalDecisionWrites++});
  let failNextStatusRefresh=false,injectServiceFailureState=false,injectActivitySourceFixture=false,activitySourceOpened=false,activityNextPageServed=false,failNextActivityPage=true;
  await page.route(/\/activities\?limit=200(?:&|$)/,async route=>{
    if(!injectActivitySourceFixture){await route.continue();return}
    if(route.request().url().includes('cursor=activity-page-2')){
      if(failNextActivityPage){failNextActivityPage=false;await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({detail:'Temporary activity page failure.'})});return}
      activityNextPageServed=true;
      await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({activities:[{id:'activity-page-two',kind:'tool',label:'Tool',action:'Second activity page',status:'completed',created_at:new Date().toISOString(),details:{tool_id:'test-tool'}}],has_more:false,next_cursor:null})});return;
    }
    await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({activities:[{id:'activity-source-test',kind:'knowledge',label:'Knowledge',action:'document indexed',status:'completed',created_at:new Date().toISOString(),details:{source_id:'activity-test-document',filename:'Activity source test'}}],has_more:true,next_cursor:'activity-page-2'})});
  });
  await page.route(/\/knowledge\/activity-test-document(?:\?|$)/,async route=>{
    activitySourceOpened=true;
    await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({id:'activity-test-document',title:'Canonical activity source test',source:'upload',access_class:'Owner controlled',version:1,metadata:{description:'Opened from its audited activity.'},chunks:[]})});
  });
  await page.route(/approvals-center/,async route=>{
    const id='direct-home-approval-test',url=route.request().url();
    const item={approval_id:id,execution_id:'execution-direct-home-test',tool_id:'file.write',destination:'reports/quarterly.md',data_classification:'internal',created_at:Math.floor(Date.now()/1000)-30,expires_at:Math.floor(Date.now()/1000)+300,max_uses:1,device_bound:true,session_bound:true,status:'pending'};
    await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(url.includes(id)?item:{authority:'approval_manager',approvals:[item]})});
  });
  await page.route(/system\/status/,async route=>{
    if(failNextStatusRefresh){failNextStatusRefresh=false;await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({detail:'System status unavailable for test.'})});return}
    if(injectServiceFailureState){
      const response=await route.fetch(),data=await response.json();
      data.model={...(data.model||{}),state:'unavailable',primary_provider:'local-model',providers:[
        {id:'local-model',model:'test-local',private:true,configured:true,health:{state:'unavailable'}},
        {id:'cloud-provider',model:'unconfigured',private:false,configured:false,health:{state:'not_configured'}}
      ]};
      data.integrations=[
        {id:'calendar',name:'Calendar',configured:true,state:'degraded',healthy:false,last_error_code:'healthcheck_failed'},
        {id:'drive',name:'Drive',configured:false,state:'not_configured',healthy:null}
      ];
      await route.fulfill({response,contentType:'application/json',body:JSON.stringify(data)});injectServiceFailureState=false;return;
    }
    await route.continue();
  });
  await page.goto(`${base}/web/`,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
  await page.waitForFunction(()=>document.querySelector('#devicePill')?.textContent==='Trusted device',{timeout:20000});
  await page.locator('#homeProjectsSection [data-open-work-attention]').waitFor({timeout:20000});
  const liveWorkAttention=page.waitForResponse(response=>response.url().includes('/work/attention?limit=200'));
  const liveNotifications=page.waitForResponse(response=>response.url().includes('/notifications-center?limit=80'));
  await page.locator('#homeProjectsSection [data-open-work-attention]').click();
  assert.equal((await liveWorkAttention).status(),200,'Home Attention Center should read canonical Work attention in Direct Home');
  assert.equal((await liveNotifications).status(),200,'Home Attention Center should read trusted-device notifications in Direct Home');
  await page.getByRole('heading',{name:'Attention Center'}).waitFor();
  await page.locator('.wac-filter[data-wac-filter="notifications"]').waitFor();
  assert.equal(workAttentionReads,1,'Opening Home Attention Center should load one Work attention snapshot');
  assert.equal(notificationCenterReads,1,'Opening Home Attention Center should load one device notification snapshot');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.wac-shell').getAttribute('hidden'),'','Escape should close the unified Attention Center');
  assert.ok(await page.evaluate(()=>document.activeElement?.matches('#homeProjectsSection [data-open-work-attention]')),
    'Closing Home Attention Center should return focus to the button that opened it');
  for(const [module,label] of modules){
    const workspaceShell=page.locator('#vishnuOs1620:not(.vos-hidden)');
    if(await workspaceShell.count()){
      await page.locator('#vishnuOs1620 .vos-sidebar [data-vos="nav:home"]').click();
      await page.locator('#vishnuOs1620').waitFor({state:'hidden'});
      await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
    }
    if(module==='activities')injectActivitySourceFixture=true;
    await clickModuleNavigation(page,module);
    if(module==='conversations'){
      const drawer=page.locator('#conversationDrawer');
      await drawer.waitFor({state:'visible'});
      assert.equal(await drawer.getAttribute('data-mode'),'conversations',
        'Chat navigation should open the conversation history drawer');
      await drawer.getByText(label,{exact:true}).waitFor();
      await drawer.locator('.conversations-row').first().waitFor({state:'visible'});
      assert.ok((await drawer.innerText()).includes('Primary Vishnu Context'),
        'Chat navigation should show the saved local conversation');
      assert.ok(await page.evaluate(()=>document.body.classList.contains('home-landing')),
        'Opening Chat history should preserve the Home surface behind the drawer');
      await page.locator('#closeDrawer').click();
      await drawer.waitFor({state:'hidden'});
      continue;
    }
    const surface=module==='labs'?'#vishnuOs1620':'#moduleBody';
    await page.locator(surface).getByText(label,{exact:false}).first().waitFor({timeout:15000});
    await page.waitForFunction(selector=>{
      const text=document.querySelector(selector)?.innerText?.trim()||'';
      return text.length>40&&!/^Loading…?\s*$/.test(text);
    },surface,{timeout:15000});
    assert.equal(await page.locator('#modulePanel').getAttribute('data-surface'),module,
      `${module} should open after activating its visible navigation control`);
    const body=await page.locator(surface).innerText();
    assert.ok(body.trim().length>40,`${module} should render a useful local screen`);
    assert.ok(!/^Loading…?\s*$/.test(body.trim()),`${module} should not remain on its loading screen`);
    if(module==='activities'){
      await page.getByRole('button',{name:'Load more activity'}).click();
      await page.waitForFunction(()=>document.querySelector('#toast')?.classList.contains('show')&&document.querySelector('#toast')?.textContent.includes('Temporary activity page failure.'));
      assert.ok(await page.locator('.rp-item[data-rp-activity="activity-source-test"]').count(),'A failed next page should retain the already loaded audit rows');
      await page.getByRole('button',{name:'Load more activity'}).click();
      await page.getByText('Second Activity Page',{exact:true}).waitFor();
      assert.ok(activityNextPageServed,'Load more should request the server-provided next snapshot cursor');
      const record=page.locator('.rp-item[data-rp-activity="activity-source-test"]');
      await record.click();
      await page.locator('[data-rp-activity-source="knowledge:activity-test-document"]').click();
      await page.getByRole('heading',{name:'Canonical activity source test'}).waitFor();
      assert.ok(activitySourceOpened,'Opening the audited source should request the canonical Knowledge record by ID');
      injectActivitySourceFixture=false;
    }
    if(module==='devices')assert.match(body,/Local Direct Home \(development only\)/,
      'Direct Home should expose its revocable local device in the security UI');
    if(module==='tools'){
      await page.locator('#moduleBody [data-rp-filter="connected"]').click();
      for(const label of await page.locator('#moduleBody .rp-service-card small').allTextContents())
        assert.match(label,/^Connected/,'Connected services filter should hide disconnected integrations');
      await page.locator('#moduleBody [data-rp-filter="available"]').click();
      for(const label of await page.locator('#moduleBody .rp-service-card small').allTextContents())
        assert.doesNotMatch(label,/^Connected/,'Available services filter should hide connected integrations');
      await page.locator('#moduleBody [data-rp-filter="all"]').click();
      assert.ok(await page.locator('#moduleBody .rp-tool-card').count()>0,
        'Returning to All should restore the available tools catalogue');
    }
    if(module==='dashboard'){
      for(const destination of ['system','models','devices','workflows','automations','work','attention','storage','integrations'])assert.ok(await page.locator(`#moduleBody [data-dashboard-module="${destination}"]`).isVisible(),`Dashboard should offer a working ${destination} destination`);
      for(const label of ['Operational health','Active work items','Items needing attention','Pending data sync','Connected services','Alerts & actions'])assert.ok((await page.locator('#moduleBody').innerText()).includes(label),`Dashboard should show ${label}`);
      const refreshResponses=Promise.all([
        page.waitForResponse(response=>response.url().endsWith('/system/status')),
        page.waitForResponse(response=>response.url().endsWith('/devices')),
        page.waitForResponse(response=>response.url().endsWith('/workflows')),
        page.waitForResponse(response=>response.url().endsWith('/automation-visibility/automations?limit=50')),
        page.waitForResponse(response=>response.url().endsWith('/work/summary')),
        page.waitForResponse(response=>response.url().endsWith('/work/attention')),
        page.waitForResponse(response=>response.url().endsWith('/data-plane/overview'))
      ]);
      await page.getByRole('button',{name:'Refresh overview'}).click();
      assert.deepEqual((await refreshResponses).map(response=>response.status()),[200,200,200,200,200,200,200],'Dashboard refresh should reload all seven canonical operational status sources');
      failNextStatusRefresh=true;
      const unavailableStatus=page.waitForResponse(response=>response.url().endsWith('/system/status'));
      await page.getByRole('button',{name:'Refresh overview'}).click();
      assert.equal((await unavailableStatus).status(),503,'Dashboard should handle a failed runtime status source');
      await page.getByText('Runtime status unavailable',{exact:true}).waitFor();
      assert.ok((await page.locator('#moduleBody').innerText()).includes('Could not load this status. Refresh the overview to try again.'),'Dashboard should show a safe generic status error');
      assert.ok((await page.locator('#moduleBody').innerText()).includes('Unavailable'),'Dashboard should label failed metrics instead of reporting false zeroes');
      const attentionButton=page.locator('#moduleBody [data-dashboard-module="attention"]');
      const attentionTarget=await attentionButton.evaluate(button=>{const r=button.getBoundingClientRect(),rail=document.querySelector('#referenceDesktopSidebar').getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return{buttonLeft:r.left,railRight:rail.right,centerHitsButton:hit===button||button.contains(hit)}});
      assert.ok(attentionTarget.buttonLeft>=attentionTarget.railRight-1&&attentionTarget.centerHitsButton,`Dashboard action must remain pointer-accessible beside the desktop rail: ${JSON.stringify(attentionTarget)}`);
      await attentionButton.click();
      await page.locator('#timelineDrawerMode:not(.hidden)').waitFor();
      assert.equal(await page.locator('[data-conversation-filter="attention"]').getAttribute('aria-pressed'),'true','Dashboard Attention should open the timeline filtered to actionable attention');
      await page.locator('#timelineCloseDrawer').click();
      await page.locator('#timelineDrawerMode').waitFor({state:'hidden'});
      await page.locator('#moduleBody [data-dashboard-module="storage"]').click();
      await page.getByRole('heading',{name:'Data & Storage'}).waitFor();
      await page.evaluate(async()=>window.openModule('dashboard'));
      await page.locator('#moduleBody [data-dashboard-module="devices"]').click();
      await page.waitForFunction(()=>document.querySelector('#modulePanel')?.dataset.surface==='devices');
      await page.evaluate(async()=>window.openModule('dashboard'));
      await page.locator('#moduleBody [data-dashboard-module="workflows"]').waitFor();
      await page.locator('#moduleBody [data-dashboard-module="workflows"]').click();
      await page.waitForFunction(()=>document.querySelector('#modulePanel')?.dataset.surface==='workflows');
      await page.evaluate(async()=>window.openModule('dashboard'));
      await page.locator('#moduleBody [data-dashboard-module="models"]').waitFor();
      await page.locator('#moduleBody [data-dashboard-module="models"]').click();
      await page.waitForFunction(()=>document.querySelector('#modulePanel')?.dataset.surface==='settings');
      await page.getByRole('heading',{name:'Models & Intelligence'}).waitFor();
      await page.setViewportSize({width:390,height:844});
      await page.evaluate(async()=>window.openModule('dashboard'));
      await page.locator('#moduleBody [data-dashboard-module="models"]').waitFor();
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'Mission Control should fit the phone viewport without horizontal scrolling');
      await page.setViewportSize({width:1440,height:1000});
    }
    if(module==='file-preview'){
      const storageOverview=page.waitForResponse(response=>response.url().endsWith('/data-plane/overview'));
      await page.getByRole('button',{name:'Connected Storage'}).click();
      const initialOverviewResponse=await storageOverview;
      assert.equal(initialOverviewResponse.status(),200,'Connected Storage should load the authenticated Data Plane overview');
      const initialOverview=await initialOverviewResponse.json();
      await page.getByRole('heading',{name:'Storage providers'}).waitFor();
      const provider=page.locator('[data-p3fl-provider]').first();
      await provider.waitFor();await provider.click();
      await page.getByText(/Credentials and secret values are never returned/).waitFor();
      const originalPolicy=initialOverview.settings.default_policy;
      const originalEntityPolicies=initialOverview.settings.entity_type_policies||{};
      const selectedPolicy=originalPolicy==='device_only'?'on_demand':'device_only';
      await page.locator('[data-p3fl-policy]').selectOption(selectedPolicy);
      const expectedEntityPolicies={...originalEntityPolicies,project:selectedPolicy,memory:originalPolicy,sensorium_episode:'device_only'};
      for(const control of await page.locator('[data-p3fl-entity-policy]').all()){
        const type=await control.getAttribute('data-p3fl-entity-policy');
        if(await control.isDisabled()){
          assert.equal(type,'sensorium_episode','Only the privacy-protected Sensorium policy should be locked');
          assert.equal(await control.inputValue(),'device_only','Sensorium episodes should remain device-only');
          continue;
        }
        await control.selectOption(expectedEntityPolicies[type]||'inherit');
      }
      const savePolicy=page.waitForResponse(response=>new URL(response.url()).pathname.endsWith('/data-plane/settings')&&response.request().method()==='PUT');
      await page.getByRole('button',{name:'Save storage policy'}).click();
      assert.equal((await savePolicy).status(),200,'Storage policy save should use the canonical settings API');
      await page.getByText('Storage policies saved for new data.').waitFor();
      await page.getByRole('button',{name:'Project files'}).click();
      await page.getByRole('button',{name:'Refresh'}).waitFor();
      const readBack=page.waitForResponse(response=>response.url().endsWith('/data-plane/overview'));
      await page.getByRole('button',{name:'Connected Storage'}).click();
      const persistedOverview=await readBack;
      assert.equal(persistedOverview.status(),200,'Reopening Connected Storage should read the saved Data Plane policy');
      const persisted=await persistedOverview.json();
      assert.equal(persisted.settings.default_policy,selectedPolicy,'The selected default policy should persist after leaving and reopening the page');
      assert.deepEqual(persisted.settings.entity_type_policies,expectedEntityPolicies,'Per-type rules should persist beside the global default');
      assert.deepEqual(persisted.counts,initialOverview.counts,'Changing the default for new data must not move or alter existing governed items');
      await page.setViewportSize({width:390,height:844});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'Connected Storage policy controls should fit the phone viewport');
      await page.setViewportSize({width:1440,height:1000});
      await page.locator('[data-p3fl-policy]').selectOption(originalPolicy);
      for(const control of await page.locator('[data-p3fl-entity-policy]').all()){
        const type=await control.getAttribute('data-p3fl-entity-policy');
        if(await control.isDisabled())continue;
        await control.selectOption(originalEntityPolicies[type]||'inherit');
      }
      const restorePolicy=page.waitForResponse(response=>new URL(response.url()).pathname.endsWith('/data-plane/settings')&&response.request().method()==='PUT');
      await page.getByRole('button',{name:'Save storage policy'}).click();
      assert.equal((await restorePolicy).status(),200,'The browser journey restores the runtime’s original policy');
    }
    if(module==='system'){
      assert.match(body,/Runtime API responding/,'System Status should report the authenticated runtime response');
      assert.match(body,/AI providers/,'System Status should list canonical model provider state');
      assert.match(body,/Connected services/,'System Status should list canonical integration health');
      assert.match(body,/Registered tools/,'System Status should list the canonical tool registry');
      assert.match(body,/Advanced runtime modules/,'System Status should expose the advanced runtime status projection');
      assert.match(body,/Refresh status/,'System Status should expose a refresh control');
      const refreshResponse=page.waitForResponse(response=>response.url().endsWith('/system/status'));
      await page.locator('#systemStatusRefresh').click();
      assert.equal((await refreshResponse).status(),200,'Refresh should reload the canonical System Status API');
      await page.locator('#systemStatusRefresh').waitFor();
      failNextStatusRefresh=true;
      const failedRefresh=page.waitForResponse(response=>response.url().endsWith('/system/status'));
      await page.locator('#systemStatusRefresh').click();
      assert.equal((await failedRefresh).status(),503,'The failure fixture should reach the status refresh request');
      await page.waitForFunction(()=>document.querySelector('#toast')?.classList.contains('show')&&document.querySelector('#toast')?.textContent.includes('System status unavailable for test.'));
      assert.ok((await page.locator('#moduleBody').innerText()).includes('Runtime API responding'),'A failed refresh should retain the last confirmed System Status');
      const retryResponse=page.waitForResponse(response=>response.url().endsWith('/system/status'));
      await page.locator('#systemStatusRefresh').click();
      assert.equal((await retryResponse).status(),200,'System Status should recover on a successful retry');
      await page.locator('#systemStatusRefresh').waitFor();
      injectServiceFailureState=true;
      const degradedResponse=page.waitForResponse(response=>response.url().endsWith('/system/status'));
      await page.locator('#systemStatusRefresh').click();
      assert.equal((await degradedResponse).status(),200,'System Status should load provider and integration failure states');
      await page.waitForFunction(()=>document.querySelector('#moduleBody')?.innerText.includes('Calendar')&&document.querySelector('#moduleBody')?.innerText.includes('degraded'));
      const degradedBody=await page.locator('#moduleBody').innerText();
      assert.match(degradedBody,/unavailable/,'Unreachable model provider state should be visible');
      assert.match(degradedBody,/Calendar[\s\S]*degraded/,'Degraded integration state should be visible');
      assert.match(degradedBody,/Drive[\s\S]*not configured/,'Unconfigured integration state should be visible');
    }
  }
  await page.evaluate(async()=>window.openModule('settings'));
  await page.locator('[data-settings-section="computer-control"]').click();
  await page.getByRole('heading',{name:'Computer & Browser Control'}).waitFor();
  await page.getByRole('heading',{name:'Current trusted device'}).waitFor();
  await page.getByRole('heading',{name:'Safety boundary'}).waitFor();
  assert.match(await page.locator('#moduleBody').innerText(),/Emergency stop[\s\S]*Not active/,
    'Computer Control should show canonical emergency-stop state');
  const controlStatus=page.waitForResponse(response=>response.url().endsWith('/system/status'));
  const controlDevices=page.waitForResponse(response=>response.url().endsWith('/devices'));
  await page.locator('#computerControlRefresh').click();
  assert.equal((await controlStatus).status(),200,'Computer Control refresh should reload authenticated runtime state');
  assert.equal((await controlDevices).status(),200,'Computer Control refresh should reload the current trusted device');
  await page.locator('#computerControlStop').click();
  await page.getByText('Stop all Vishnu tool actions? Conversation remains available.').waitFor();
  await page.locator('#actionDialogCancel').click();
  assert.equal(emergencyStopWrites,0,'Cancelling the emergency stop must not change runtime state');
  assert.match(await page.locator('#moduleBody').innerText(),/Emergency stop[\s\S]*Not active/,
    'Cancelling the emergency stop should preserve the canonical running state');
  assert.match(await page.locator('#moduleBody').innerText(),/This computer[\s\S]*Disabled/,
    'A fresh Direct Home runtime must default computer control off');
  const enableComputerControl=page.waitForResponse(response=>response.url().endsWith('/system/computer-control')&&response.request().method()==='PATCH');
  await page.getByRole('button',{name:'Enable on this computer'}).click();
  await page.getByText('Enable computer and browser control on this computer?').waitFor();
  await page.locator('#actionDialogSubmit').click();
  const enableComputerControlResponse=await enableComputerControl;
  assert.equal(enableComputerControlResponse.status(),200,'Enabling this runtime must use the authenticated setting API');
  assert.equal((await enableComputerControlResponse.json()).enabled,true,'The runtime API must persist the enabled state');
  await page.getByRole('button',{name:'Disable on this computer'}).waitFor();
  const devicePermissionsAfterEnable=await page.evaluate(async()=>{const result=await api('/devices');return result.devices.find(device=>device.id===result.current_device_id)?.permissions||[]});
  assert.ok(!devicePermissionsAfterEnable.includes('computer:control'),'Enabling the local runtime must not grant any trusted-device permission');
  const disableComputerControl=page.waitForResponse(response=>response.url().endsWith('/system/computer-control')&&response.request().method()==='PATCH');
  await page.getByRole('button',{name:'Disable on this computer'}).click();
  await page.getByText('Disable computer and browser control on this computer?').waitFor();
  await page.locator('#actionDialogSubmit').click();
  const disableComputerControlResponse=await disableComputerControl;
  assert.equal(disableComputerControlResponse.status(),200,'Disabling this runtime must use the authenticated setting API');
  assert.equal((await disableComputerControlResponse.json()).enabled,false,'The runtime API must persist the disabled state');
  await page.getByRole('button',{name:'Enable on this computer'}).waitFor();
  await page.evaluate(async()=>window.openModule('settings'));
  await page.locator('[data-settings-section="approvals"]').click();
  await page.getByRole('heading',{name:'Permissions & Approvals'}).waitFor();
  const approvalList=page.waitForResponse(response=>response.url().includes('/approvals-center')&&!response.url().includes('direct-home-approval-test'));
  await page.locator('#settingsOpenApprovalQueue').click();
  assert.equal((await approvalList).status(),200,'Settings should open the canonical pending approval list');
  await page.getByRole('heading',{name:'Review approvals'}).waitFor();
  await page.getByText('file.write',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Review',exact:true}).click();
  await page.getByRole('heading',{name:'Review approval'}).waitFor();
  await page.getByText('reports/quarterly.md',{exact:true}).waitFor();
  await page.getByText('internal',{exact:true}).waitFor();
  const approvalDetail=await page.locator('.project-approval-view').innerText();
  assert.match(approvalDetail,/1 maximum use\(s\)/,'Approval detail should show the bounded use limit');
  assert.match(approvalDetail,/Device-bound: true · Session-bound: true/,'Approval detail should show its trusted context binding');
  assert.match(approvalDetail,/execution-direct-home-test/,'Approval detail should show its canonical execution reference');
  assert.match(approvalDetail,/sensitive action parameters are intentionally withheld/,'Approval detail should explain that secret parameters are not exposed');
  await page.locator('[data-approval-back]').click();
  await page.getByRole('heading',{name:'Review approvals'}).waitFor();
  await page.getByRole('button',{name:'Close approvals'}).click();
  assert.equal(approvalDecisionWrites,0,'Reviewing and closing an approval must not decide or execute it');
  await page.evaluate(async()=>window.openModule('settings'));
  await page.locator('[data-settings-section="advanced"]').click();
  await page.getByRole('heading',{name:'Sensorium status & providers'}).waitFor();
  assert.match(await page.locator('#moduleBody').innerText(),/Live availability: not verified/,
    'Sensorium must distinguish saved evidence from live device availability');
  const sensoriumResponse=page.waitForResponse(response=>response.url().endsWith('/web/api/about/sensorium/status'));
  await page.locator('#sensoriumStatusRefresh').click();
  assert.equal((await sensoriumResponse).status(),200,'Sensorium refresh should load authenticated provider/evidence status');
  await page.getByRole('heading',{name:'Sensorium status & providers'}).waitFor();
  await page.setViewportSize({width:390,height:844});
  await page.evaluate(async()=>{await window.openModule('settings');await window.renderSettings('computer-control')});
  await page.getByRole('heading',{name:'Computer & Browser Control'}).waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),
    'Computer Control Settings should fit the phone viewport without horizontal overflow');
  await page.setViewportSize({width:1440,height:1000});
  const workSummary=page.waitForResponse(response=>response.url().endsWith('/work/summary'));
  await page.locator('#referenceDesktopSidebar [data-app-module="work"]').click();
  assert.equal((await workSummary).status(),200,'The visible Live Work navigation should load canonical Work summary');
  await page.waitForFunction(()=>document.querySelector('#modulePanel')?.dataset.surface==='work');
  const liveWorkTitle=await page.locator('#moduleTitle').innerText();
  assert.equal(liveWorkTitle,'Live work','Live Work should open its own route');
  const workflowsResponse=page.waitForResponse(response=>response.url().endsWith('/workflows'));
  await page.locator('#referenceDesktopSidebar [data-app-module="workflows"]').click();
  assert.equal((await workflowsResponse).status(),200,'The visible Workflows navigation should load canonical workflow definitions and runs');
  await page.waitForFunction(()=>document.querySelector('#modulePanel')?.dataset.surface==='workflows');
  const workflowsTitle=await page.locator('#moduleTitle').innerText();
  assert.equal(workflowsTitle,'Workflows','Workflows should open its own route');
  assert.notEqual(liveWorkTitle,workflowsTitle,'Live Work and Workflows should remain distinct destinations');
  await page.setViewportSize({width:390,height:844});
  await page.evaluate(async()=>window.openModule('home'));
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
  await page.locator('#historyButton').click();
  await page.locator('#appDrawer [data-app-module="work"]').click();
  await page.waitForFunction(()=>document.querySelector('#modulePanel')?.dataset.surface==='work');
  await page.locator('[data-live-work-workflows]').click();
  await page.waitForFunction(()=>document.querySelector('#modulePanel')?.dataset.surface==='workflows');
  const mobileMenu=page.locator('.rp-top-mobile [data-rp-menu]');
  await mobileMenu.waitFor({state:'visible'});
  await mobileMenu.click();
  await page.locator('#appDrawer').waitFor({state:'visible'});
  await page.locator('#appDrawer [data-app-module="home"]').click();
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
  await page.evaluate(async()=>window.openModule('home'));
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
  assert.deepEqual(errors,[],'Direct Home module navigation should not raise browser errors');
  console.log(`Direct Home main-module browser check passed (${modules.length} modules plus Home).`);
}finally{await browser.close();}
