import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const base=(process.env.PWA_PREVIEW_URL||'http://127.0.0.1:8771').replace(/\/$/,'');
const browser=await chromium.launch({headless:true});
try{
  const page=await browser.newPage({viewport:{width:1365,height:900}});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(base+'/web/',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
  await page.waitForFunction(()=>document.querySelector('#devicePill')?.textContent==='Trusted device');
  const projectName='Approval flow '+Date.now();
  const project=await page.evaluate(async name=>{
    const response=await fetch('/iphone/api/projects',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({name,goal:'Verify proposal decisions do not start work.',tasks:[{client_id:'approval-task',title:'Stay planned after proposal approval',description:'',context_notes:'',owner:'owner',priority:'medium'}]})});
    const data=await response.json();if(!response.ok)throw new Error(data.detail?.message||data.detail||`Project setup failed (${response.status})`);return data.project;
  },projectName);
  assert.ok(project?.id);
  await page.evaluate(async id=>{await window.openModule('projects');await window.openProject(id,'approvals')},project.id);
  await page.locator('#moduleBody [data-project-action="new-proposal"]').waitFor();

  async function createProposal(title){
    await page.locator('#moduleBody [data-project-action="new-proposal"]').click();
    const dialog=page.locator('dialog.project-dialog');
    await dialog.getByRole('heading',{name:'New approval proposal'}).waitFor();
    await dialog.locator('input[name="title"]').fill(title);
    await dialog.locator('textarea[name="summary"]').fill('A bounded proposal for review.');
    await dialog.locator('textarea[name="impact_summary"]').fill('One local Project setting.');
    await dialog.locator('textarea[name="scope_summary"]').fill('This Project only.');
    await dialog.locator('input[name="task_ids"]').check();
    const responsePromise=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().includes(`/projects/${project.id}/approvals`));
    await dialog.getByRole('button',{name:'Save'}).click();
    const response=await responsePromise;
    const body=await response.json();
    assert.equal(response.status(),201,`proposal should be saved: ${JSON.stringify(body)}`);
    return body.project.approvals.find(item=>item.title===title);
  }

  const revision=await createProposal('Request a clearer task scope');
  await page.locator(`#moduleBody [data-proposal-review="${revision.id}"]`).click();
  const review=page.locator('dialog.project-approval-dialog');
  await review.getByRole('heading',{name:'Review proposal'}).waitFor();
  await review.locator('[data-proposal-changes]').click();
  assert.equal(await review.locator('[name="comments"]').evaluate(element=>document.activeElement===element),true,
    'requesting changes without a comment must stay in the dialog and focus the required comment field');
  await review.locator('[name="comments"]').fill('Name the exact configuration that changes.');
  const changesPromise=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().includes(`/approvals/${revision.id}/decision`));
  await review.locator('[data-proposal-changes]').click();
  const changesResponse=await changesPromise;
  const changed=await changesResponse.json();
  assert.equal(changesResponse.status(),200);
  assert.equal(changed.project.approvals.find(item=>item.id===revision.id).status,'changes_requested');
  assert.equal(changed.project.approvals.find(item=>item.id===revision.id).reviewer_comments,'Name the exact configuration that changes.');

  await page.locator(`#moduleBody [data-proposal-review="${revision.id}"]`).click();
  const reviseDialog=page.locator('dialog.project-dialog');
  await reviseDialog.getByRole('heading',{name:'Revise proposal'}).waitFor();
  await reviseDialog.locator('input[name="title"]').fill('Request a clearer task scope · revised');
  await reviseDialog.locator('textarea[name="summary"]').fill('The proposal now names the exact task scope.');
  await reviseDialog.locator('textarea[name="impact_summary"]').fill('One local Project setting, with a clear review boundary.');
  await reviseDialog.locator('textarea[name="scope_summary"]').fill('This Project only; no task execution is authorized.');
  const resubmitPromise=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().includes(`/approvals/${revision.id}/resubmit`));
  await reviseDialog.getByRole('button',{name:'Save'}).click();
  const resubmittedResponse=await resubmitPromise;
  assert.equal(resubmittedResponse.status(),200,'the visible Revise action should resubmit through the canonical API');
  const resubmitted=await resubmittedResponse.json();
  const revisedProposal=resubmitted.project.approvals.find(item=>item.id===revision.id);
  assert.equal(revisedProposal.title,'Request a clearer task scope · revised');
  assert.equal(revisedProposal.status,'pending','resubmission should return the proposal to review');
  assert.equal(revisedProposal.reviewer_comments,'','prior comments should move to history instead of remaining as active feedback');
  assert.deepEqual(revisedProposal.history.map(item=>item.decision),['changes_requested','resubmitted']);

  const approval=await createProposal('Approve scoped proposal');
  await page.locator(`#moduleBody [data-proposal-review="${approval.id}"]`).click();
  const approveDialog=page.locator('dialog.project-approval-dialog');
  const approvedPromise=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().includes(`/approvals/${approval.id}/decision`));
  await approveDialog.locator('[data-proposal-approve]').click();
  const approvedResponse=await approvedPromise;
  const approved=await approvedResponse.json();
  assert.equal(approvedResponse.status(),200);
  assert.equal(approved.project.approvals.find(item=>item.id===approval.id).status,'approved');
  const task=approved.project.tasks.find(item=>item.title==='Stay planned after proposal approval');
  assert.equal(task.status,'planned','a proposal decision must not start or change the linked task');
  assert.equal(task.execution_run_id,null,'proposal approval must not start an execution run');
  assert.deepEqual(errors,[],'Project proposal review should not raise browser errors');
  console.log('Direct Home Project approval flow passed: required change comments, visible proposal revision/resubmission with retained history, and no-work-started approval semantics.');
}finally{await browser.close();}
