import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const base=(process.env.PWA_PREVIEW_URL||'http://127.0.0.1:8771').replace(/\/$/,'');
const browser=await chromium.launch({headless:true});
try{
  const page=await browser.newPage({viewport:{width:1280,height:900}});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(base+'/web/',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
  await page.waitForFunction(()=>document.querySelector('#devicePill')?.textContent==='Trusted device');
  await page.evaluate(()=>localStorage.removeItem('vishnu-project-setup-draft-v1'));

  const projectName='Studio live '+Date.now();
  const project=await page.evaluate(async name=>{
    const response=await fetch('/iphone/api/projects',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({name,goal:'Verify canonical Project data in Workspace Studio.',tasks:[{client_id:'studio-task-'+Date.now(),title:'Review Studio integration',description:'This private note must stay in the Project editor.',context_notes:'Sensitive task notes stay in the Project editor.',owner:'vishnu',priority:'medium'}]})});
    const data=await response.json();if(!response.ok)throw new Error(data.detail?.message||data.detail||`Project setup failed (${response.status})`);return data.project;
  },projectName);
  const projectId=project?.id;
  assert.ok(projectId,'the canonical Project should be created through Projects');
  await page.evaluate(async id=>{await window.openModule('projects');await window.openProject(id,'overview')},projectId);
  await page.getByRole('heading',{name:projectName}).waitFor();

  await page.evaluate(()=>window.openModule('labs'));
  await page.locator('.ws-page').waitFor();
  await page.getByRole('button',{name:'Open Vishnu OS Workspace library'}).click();
  await page.locator('#vishnuOs1620 [data-vos="create"]').first().click();
  await page.locator('#vosWorkspaceForm [name="name"]').fill('Studio '+Date.now());
  await page.locator('#vosWorkspaceForm [name="description"]').fill('Live canonical Project integration check.');
  await page.locator('#vosWorkspaceForm button[type="submit"]').click();
  await page.locator('#vishnuOs1620 [data-vos="link-project"]').click();
  await page.locator('#vosLinkProjectTitle').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="link-project-id:'+projectId+'"]').click();
  await page.locator('#vishnuOs1620 [data-vos="studio"]').first().click();
  await page.locator('#vishnuOs1620 .vos-studio-toolbar').waitFor();
  await page.locator('#vishnuOs1620 .vos-studio-grid, #vishnuOs1620 .vos-empty').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="add-panel"]').click();
  await page.locator('#vishnuOs1620 .vos-studio-panel').waitFor();
  await page.locator('#vishnuOs1620 .vos-studio-panel').getByText('Review Studio integration').waitFor();
  await page.locator('#vishnuOs1620 .vos-studio-panel').getByText(projectName).waitFor();
  assert.equal(await page.locator('#vishnuOs1620').getByText('This private note must stay in the Project editor.').count(),0,
    'Workspace Studio must not receive canonical task descriptions');
  const savedViewResponse=page.waitForResponse(response=>response.request().method()==='POST'&&
    new URL(response.url()).pathname.endsWith('/studio/views'));
  await page.locator('#vishnuOs1620 [data-vos="save-view"]').click();
  const savedView=await savedViewResponse;
  assert.equal(savedView.status(),201,'saving a Studio view should persist it through the canonical Workspace API');
  const savedViewBody=await savedView.json();
  assert.ok(savedViewBody.view?.layout?.panels?.some(panel=>panel.resource_id===projectId),
    'the saved view should retain the linked Project reference');
  const workspaceId=new URL(savedView.url()).pathname.split('/').slice(-3,-2)[0];
  assert.ok(workspaceId,'Studio save should target a Workspace');
  await page.evaluate(id=>window.vishnuOsWorkspaces.openWorkspace(id,'overview'),workspaceId);
  await page.evaluate(id=>window.vishnuOsWorkspaces.openWorkspace(id,'studio'),workspaceId);
  await page.locator('#vishnuOs1620 .vos-studio-panel').getByText('Review Studio integration').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="project-plan:'+projectId+'"]').click();
  await page.waitForFunction(({id})=>{const url=new URL(location.href);return url.searchParams.get('project')===id&&url.searchParams.get('section')==='plan'},{id:projectId});
  await page.locator('#moduleBody h2').filter({hasText:'Work plan'}).waitFor();
  await page.locator('#moduleBody').getByText('Generate Vishnu’s canonical WorkPlan',{exact:true}).waitFor();
  assert.deepEqual(errors,[],'live Direct Home Studio should not produce browser errors');
  console.log('Direct Home live Studio integration passed: canonical Project task metadata renders, task notes stay private, saved layouts restore, and Project Plan opens for editing.');
}finally{await browser.close();}
