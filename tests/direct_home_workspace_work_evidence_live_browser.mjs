import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const base=(process.env.PWA_PREVIEW_URL||'http://127.0.0.1:8771').replace(/\/$/,'');
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined});
try{
  const context=await browser.newContext({viewport:{width:1280,height:900},serviceWorkers:'block'});
  const page=await context.newPage();
  const errors=[];
  const evidenceResponses=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('response',response=>{
    if(response.url().includes('/evidence'))evidenceResponses.push({url:response.url(),method:response.request().method(),status:response.status()});
  });
  await page.goto(base+'/web/',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
  await page.waitForFunction(()=>document.querySelector('#devicePill')?.textContent==='Trusted device');

  const project=await page.evaluate(async()=>{
    const response=await fetch('/iphone/api/projects',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({name:'Workspace evidence '+Date.now(),goal:'Prepare a concise evidence-backed local test result for this Project.'})});
    const data=await response.json();
    if(!response.ok)throw new Error(data.detail?.message||data.detail||`Project creation failed (${response.status})`);
    return data.project;
  });
  assert.ok(project?.id,'the live Project API should create a canonical Project');

  const plan=await page.evaluate(async({id,goal})=>{
    const response=await fetch('/iphone/api/projects/'+encodeURIComponent(id)+'/work/plan',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({query:goal})});
    const data=await response.json();
    if(!response.ok)throw new Error(data.detail?.message||data.detail||`Canonical Work planning failed (${response.status})`);
    return data;
  },{id:project.id,goal:'Write one sentence summarizing this Project goal from the text provided. Do not use tools, files, a browser, or external sources.'});
  assert.equal(plan.created,true,'the configured local model should create a canonical Work plan: '+JSON.stringify({
    status:plan.work_plan?.status,
    orders:(plan.work_plan?.work_orders||[]).map(item=>({id:item.id,worker_type:item.worker_type,dependencies:item.dependencies,capabilities:item.allowed_capabilities,tool:item.resource_scope?.metadata?.requested_tool})),
    blockers:plan.review?.blockers,
    warnings:plan.review?.warnings,
  }));
  const planId=plan.p10_plan?.id;
  const taskId=plan.p10_plan?.tasks?.[0]?.id;
  assert.ok(planId&&taskId,'canonical Work planning should return real plan and task IDs');

  const workspace=await page.evaluate(async name=>{
    const response=await fetch('/iphone/api/os/workspaces',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({name,description:'Live canonical Work evidence qualification',template_id:'blank'})});
    const data=await response.json();
    if(!response.ok)throw new Error(data.detail?.message||data.detail||`Workspace creation failed (${response.status})`);
    return data.workspace;
  },'Evidence '+Date.now());
  assert.ok(workspace?.id,'the live Workspace API should create a canonical Workspace');
  const linked=await page.evaluate(async({workspaceId,projectId})=>{
    const response=await fetch('/iphone/api/os/workspaces/'+encodeURIComponent(workspaceId)+'/links',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({kind:'project',resource_id:projectId})});
    const data=await response.json();
    if(!response.ok)throw new Error(data.detail?.message||data.detail||`Project link failed (${response.status})`);
    return data;
  },{workspaceId:workspace.id,projectId:project.id});
  assert.ok(linked,'the canonical Workspace should accept its canonical Project link');

  await page.evaluate(()=>window.openModule('labs'));
  await page.locator('#vishnuOs1620 h1').getByText('Workspaces').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="classic-workspaces"]').click();
  await page.locator('.ws-page').waitFor();
  await page.getByRole('button',{name:'Open Vishnu OS Workspace library'}).click();
  await page.evaluate(({id})=>window.vishnuOsWorkspaces.openWorkspace(id,'work'),{id:workspace.id});
  const evidenceButton=page.locator('#vishnuOs1620 [data-vos^="work-evidence|"]').first();
  await evidenceButton.waitFor({timeout:30000});
  const evidencePath=`/iphone/api/projects/${encodeURIComponent(project.id)}/work/${encodeURIComponent(planId)}/tasks/${encodeURIComponent(taskId)}/evidence`;

  await evidenceButton.click();
  try{await page.locator('#vishnuOs1620 .vos-evidence-json').waitFor({timeout:30000});}
  catch{throw new Error('Workspace did not render live evidence; button='+await evidenceButton.getAttribute('data-vos')+'; responses='+JSON.stringify(evidenceResponses)+'; dialog='+JSON.stringify(await page.locator('#vishnuOs1620 [role="dialog"]').allTextContents()));}
  assert.ok(evidenceResponses.some(response=>response.method==='GET'&&response.status===200),'the canonical evidence endpoint should return successfully: '+JSON.stringify(evidenceResponses));
  await page.locator('#vosWorkEvidenceTitle').waitFor();
  const liveEvidence=JSON.parse(await page.locator('#vishnuOs1620 .vos-evidence-json').innerText());
  assert.ok(Array.isArray(liveEvidence),'the UI should render the canonical live evidence array');
  await page.locator('#vishnuOs1620 button[data-vos="close-work-evidence"]').click();

  let injected503=false;
  await page.route('**/evidence*',async route=>{
    if(route.request().method()==='GET'){
      injected503=true;
      await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({detail:'Temporary evidence service outage'})});
      return;
    }
    await route.continue();
  });
  await page.locator('#vishnuOs1620 [data-vos^="work-evidence|"]').first().click();
  await page.locator('#vishnuOs1620 [role="alert"]').waitFor({timeout:10000});
  assert.equal(injected503,true,'the test must intercept the canonical evidence GET');
  assert.ok(evidenceResponses.some(response=>response.method==='GET'&&response.status===503),'the injected failure should reach the canonical evidence request: '+JSON.stringify(evidenceResponses));
  await page.unroute('**/evidence*');
  await page.locator('#vishnuOs1620 button[data-vos="close-work-evidence"]').click();
  await page.locator('#vishnuOs1620 [data-vos^="work-evidence|"]').first().click();
  await page.locator('#vishnuOs1620 .vos-evidence-json').waitFor();
  assert.ok(evidenceResponses.some(response=>response.method==='GET'&&response.status===200),'the evidence view should recover on a subsequent live request: '+JSON.stringify(evidenceResponses));
  await page.locator('#vishnuOs1620 button[data-vos="close-work-evidence"]').click();
  await page.locator('#vishnuOs1620 .vos-tabs [data-vos="settings"]').click();
  await page.locator('#vosWorkspaceProfileForm [name="name"]').fill('Live Workspace profile '+Date.now());
  await page.locator('#vosWorkspaceProfileForm [name="description"]').fill('Saved through the live Workspace Settings screen.');
  await page.locator('#vosWorkspaceProfileForm [name="pinned"]').check();
  await page.locator('#vosWorkspaceProfileForm button[type="submit"]').click();
  await page.getByRole('status').getByText('Workspace profile saved.').waitFor();
  const savedProfile=await page.evaluate(async id=>window.vishnuChatBridge.api('/os/workspaces/'+encodeURIComponent(id)),workspace.id);
  assert.match(savedProfile.workspace.name,/^Live Workspace profile /,'the canonical Workspace API should persist the edited name');
  assert.equal(savedProfile.workspace.description,'Saved through the live Workspace Settings screen.');
  assert.equal(savedProfile.workspace.pinned,true);
  await page.evaluate(({id})=>window.vishnuOsWorkspaces.openWorkspace(id,'settings'),{id:workspace.id});
  await page.locator('#vosWorkspaceProfileForm [name="name"]').waitFor();
  assert.equal(await page.locator('#vosWorkspaceProfileForm [name="description"]').inputValue(),savedProfile.workspace.description,'reopening Workspace Settings should reload the canonical profile');
  assert.deepEqual(errors,[],'live Workspace evidence success and failure handling should not produce browser errors');
  console.log('Live Workspace acceptance passed: a real local-model WorkPlan and canonical task loaded; evidence rendered, displayed a simulated 503, and recovered; profile name/description/pin saved through Settings and survived reopening. No task execution was started.');
}finally{await browser.close();}
