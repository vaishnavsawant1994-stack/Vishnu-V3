import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const base=(process.env.PWA_PREVIEW_URL||'http://127.0.0.1:8771').replace(/\/$/,'');
const browser=await chromium.launch({headless:true});
try{
  const page=await browser.newPage({viewport:{width:1365,height:900}});
  const errors=[];
  const requests=[];
  page.on('request',request=>{if(request.url().includes('/projects/'))requests.push({method:request.method(),url:request.url()})});
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(base+'/web/',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
  await page.waitForFunction(()=>document.querySelector('#devicePill')?.textContent==='Trusted device');
  const projectName='Task flow '+Date.now();
  const project=await page.evaluate(async name=>{
    const response=await fetch('/iphone/api/projects',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({name,goal:'Verify the Project task create and edit flow.'})});
    const data=await response.json();if(!response.ok)throw new Error(data.detail?.message||data.detail||`Project setup failed (${response.status})`);return data.project;
  },projectName);
  assert.ok(project?.id,'the test Project must be created by canonical Projects API');
  await page.evaluate(async id=>{await window.openModule('projects');await window.openProject(id,'overview')},project.id);
  await page.locator('#moduleBody [data-project-action="new-task"]').waitFor();
  await page.locator('#moduleBody [data-project-action="new-task"]').click();
  const create=page.locator('dialog.project-dialog');
  await create.getByRole('heading',{name:'Create task'}).waitFor();
  await create.locator('input[name="title"]').fill('Test the task editor');
  await create.locator('textarea[name="context_notes"]').fill('Private task notes belong to the canonical Project.');
  const createdResponse=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().includes(`/projects/${project.id}/tasks`),{timeout:7000}).catch(async()=>{
    console.error('Task create diagnostic:',{requests,dialog:await create.innerText().catch(()=>''),body:(await page.locator('#moduleBody').innerText()).slice(-800)});
    throw new Error('Create task did not call its canonical API');
  });
  await create.getByRole('button',{name:'Save'}).click();
  const created=await createdResponse;
  const createBody=await created.json();
  assert.equal(created.status(),201,`creating a task should return the canonical created response: ${JSON.stringify(createBody)}`);
  await page.locator('#moduleBody').getByText('Test the task editor',{exact:true}).waitFor();

  await page.locator('#moduleBody [data-project-task-edit]').first().click();
  const edit=page.locator('dialog.project-dialog');
  await edit.getByRole('heading',{name:'Edit task'}).waitFor();
  await edit.locator('input[name="title"]').fill('Test the task editor successfully');
  const editedResponse=page.waitForResponse(response=>response.request().method()==='PATCH'&&response.url().includes(`/projects/${project.id}/tasks/`));
  await edit.getByRole('button',{name:'Save'}).click();
  const edited=await editedResponse;
  assert.equal(edited.status(),200,'editing a task should return the canonical updated response');
  const editBody=await edited.json();
  await page.locator('#moduleBody').getByText('Test the task editor successfully',{exact:true}).waitFor();
  assert.ok(editBody.project.tasks.some(task=>task.title==='Test the task editor successfully'));
  assert.ok(editBody.project.tasks.some(task=>task.context_notes==='Private task notes belong to the canonical Project.'));
  assert.deepEqual(errors,[],'Project task actions should not raise browser errors');
  console.log('Direct Home Project task flow passed: create and edit use canonical APIs, persist task data, and keep task notes scoped to the Project.');
}finally{await browser.close();}
