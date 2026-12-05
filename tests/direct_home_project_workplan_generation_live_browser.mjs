import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const base=(process.env.PWA_PREVIEW_URL||'http://127.0.0.1:8789').replace(/\/$/,'');
const model=process.env.LOCAL_AI_MODEL||'qwen2.5vl:3b';
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined});
try{
  const page=await browser.newPage({viewport:{width:1365,height:900},serviceWorkers:'block'});
  const errors=[];const externalRequests=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',request=>{const url=new URL(request.url());if(url.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(url.hostname))return;if(url.protocol==='https:'&&url.hostname==='accounts.google.com'&&url.pathname==='/gsi/client')return;if(url.protocol!=='data:')externalRequests.push(url.origin+url.pathname)});
  await page.route('**/*',route=>{const url=new URL(route.request().url());if(url.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(url.hostname))return route.continue();if(url.protocol==='https:'&&url.hostname==='accounts.google.com'&&url.pathname==='/gsi/client')return route.fulfill({status:200,contentType:'application/javascript',body:''});return route.abort()});
  await page.goto(`${base}/web/`,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
  await page.waitForFunction(()=>document.querySelector('#devicePill')?.textContent==='Trusted device');
  const status=await page.evaluate(async()=>{const r=await fetch('/iphone/api/status',{credentials:'same-origin'});if(!r.ok)throw Error(`Status ${r.status}`);return r.json()});
  assert.equal(status.model?.primary_provider,'self_hosted');assert.equal(status.model?.provider?.model,model);assert.equal(status.model?.provider?.private,true);
  const name='Local canonical WorkPlan '+Date.now();
  const project=await page.evaluate(async name=>{const r=await fetch('/iphone/api/projects',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,goal:'Read the current local runtime status with exactly the registered read-only system_info action and return one short summary. Do not use write or external actions.'})});const data=await r.json();if(!r.ok)throw Error(JSON.stringify(data));return data.project},name);
  assert.ok(project?.id);
  await page.evaluate(async id=>{await window.openModule('projects');await window.openProject(id,'plan')},project.id);
  const generate=page.locator('#projectTabContent [data-cw-generate]');await generate.waitFor({timeout:20000});
  const planned=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().includes(`/projects/${project.id}/work/plan`),{timeout:180000});
  await generate.click();const plannedResponse=await planned;const plannedBody=await plannedResponse.json();
  assert.equal(plannedResponse.status(),200,`canonical WorkPlan generation should succeed: ${JSON.stringify(plannedBody)}`);
  assert.ok(plannedBody.goal_id,'the Project WorkPlan should bind to the owner goal');
  const snapshot=await page.evaluate(async id=>{const r=await fetch(`/iphone/api/projects/${id}/work`,{credentials:'same-origin'});const body=await r.json();if(!r.ok)throw Error(JSON.stringify(body));return body},project.id);
  assert.equal(snapshot.project_id,project.id,'the canonical WorkPlan must stay scoped to its Project');
  let completedSafeOrder=false;
  if(plannedBody.created){
    assert.ok(snapshot.p10_plan?.id,'the canonical projection must include its authoritative P10 plan');
    assert.ok(snapshot.work_plan?.id,'the generated plan must have a canonical versioned WorkPlan');
    assert.ok(Array.isArray(snapshot.work_plan.work_orders),'the WorkPlan must expose its governed WorkOrders');
    assert.match(await page.locator('#projectTabContent').innerText(),/Readiness|WorkOrder|Plan ·/,'the Projects screen should render actual canonical plan state');
    const readyIds=new Set((snapshot.live_work?.ready_task_ids||[]).map(String));
    const safeOrder=snapshot.work_plan.work_orders.find(order=>{
      const taskId=String(order.resource_scope?.metadata?.p10_task_id||order.project_task_id||String(order.id||'').split(':').at(-1)||''),scope=order.resource_scope||{};
      const requestedTool=String(scope.metadata?.requested_tool||order.requested_tool||order.action||'');
      return readyIds.has(taskId)&&requestedTool==='system_info'&&!(scope.allowed_connectors||[]).length&&!(scope.allowed_destinations||[]).length;
    });
    if(safeOrder){
      const taskId=String(safeOrder.resource_scope?.metadata?.p10_task_id||safeOrder.project_task_id||String(safeOrder.id||'').split(':').at(-1));
      const execute=page.locator(`#projectTabContent [data-cw-execute="${taskId}"]`);await execute.waitFor({timeout:15000});
      const started=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().includes(`/projects/${project.id}/work/${snapshot.p10_plan.id}/tasks/${taskId}/execute`),{timeout:30000});
      await execute.click();const response=await started;assert.equal(response.status(),200,`safe local WorkOrder should start through its Projects button: ${await response.text()}`);
      let latest=null;const deadline=Date.now()+180000;
      while(Date.now()<deadline){latest=await page.evaluate(async id=>{const r=await fetch(`/iphone/api/projects/${id}/work`,{credentials:'same-origin'});const body=await r.json();if(!r.ok)throw Error(JSON.stringify(body));return body},project.id);const task=latest.p10_plan?.tasks?.find(item=>String(item.id)===taskId);if(['COMPLETED','FAILED','BLOCKED','UNCERTAIN','WAITING_APPROVAL'].includes(String(task?.status||'').toUpperCase()))break;await page.waitForTimeout(2000)}
      const finalTask=latest.p10_plan?.tasks?.find(item=>String(item.id)===taskId);
      assert.equal(String(finalTask?.status||'').toUpperCase(),'BLOCKED',`unproven P3 permissions and automation prerequisites must keep even a read-only WorkOrder blocked: ${JSON.stringify(finalTask)}`);
      assert.equal(finalTask.action||'','', 'a blocked WorkOrder must not record an executed action');
      assert.equal(finalTask.result_ref,null,'a blocked WorkOrder must not claim an execution result');
      assert.match(String(finalTask.block_reason||''),/p3\.permissions.*p3\.automation/,'the canonical block reason must identify the missing safety prerequisites');
      assert.equal(await page.locator('#projectTabContent [data-cw-execute]').count(),0,'a blocked WorkOrder must not keep an execution control available');
      completedSafeOrder=false;
    }
  }else{
    assert.equal(snapshot.state,'not_planned','a held candidate must not become authoritative P10 work');assert.equal(snapshot.p10_plan,null);
    await page.getByRole('heading',{name:'Work plan on hold'}).waitFor();
    const reasons=[...(plannedBody.review?.blockers||[]),...(plannedBody.review?.warnings||[])].filter(Boolean);
    for(const reason of reasons)await page.getByText(String(reason),{exact:true}).waitFor();
    assert.ok(reasons.length,'a held plan should give the owner a concrete review reason');
    assert.equal(await page.locator('#projectTabContent [data-cw-execute]').count(),0,'a held plan must not expose an execution control');
    await page.getByText('Try plan again',{exact:true}).waitFor();
  }
  assert.deepEqual(errors,[],'canonical planning should not raise browser errors');
  assert.deepEqual(externalRequests,[],'planning in local-only mode must not access external browser services');
  console.log(plannedBody.created?`Direct Home canonical Project WorkPlan passed: ${model} generated a persisted P10-bound plan with ${snapshot.work_plan.work_orders.length} WorkOrders${completedSafeOrder?' and completed one read-only system_info WorkOrder from the Projects control':''}; no external browser service was called.`:`Direct Home canonical Project WorkPlan passed: ${model} held an invalid proposal, displayed its review reasons, and scheduled no work; no external browser service was called.`);
}finally{await browser.close()}
