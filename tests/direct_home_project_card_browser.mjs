import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
if(!process.env.PWA_PREVIEW_URL)throw new Error('Set PWA_PREVIEW_URL to a fresh isolated Direct Home test runtime; this browser flow creates Project data.');
const base=process.env.PWA_PREVIEW_URL.replace(/\/$/,'');
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined});
try{
  const page=await browser.newPage({viewport:{width:1365,height:900},serviceWorkers:'block'});
  const errors=[];let failNextProjectList=false;
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(base+'/web/',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
  await page.waitForFunction(()=>document.querySelector('#devicePill')?.textContent==='Trusted device');
  await page.evaluate(()=>localStorage.removeItem('vishnu-project-setup-draft-v1'));

  const emptyProjects=page.locator('#homeProjectList .v-empty');
  await emptyProjects.getByRole('button',{name:'Create a project'}).waitFor();
  await emptyProjects.getByRole('button',{name:'Create a project'}).click();
  await page.waitForFunction(()=>document.querySelector('#modulePanel')?.dataset.surface==='projects');
  await page.getByRole('button',{name:/New project/i}).first().click();
  const wizard=page.locator('.project-wizard-page');await wizard.waitFor();
  const projectName='Home card '+Date.now();
  await wizard.locator('input[name="name"]').fill(projectName);
  await wizard.locator('textarea[name="goal"]').fill('Verify Home project cards open canonical Project workspaces.');
  await page.locator('[data-wizard-next]').click();
  await page.locator('[data-wizard-next]').click();
  const createdResponse=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith('/api/projects'));
  await page.locator('[data-wizard-create]').click();
  const created=await createdResponse;assert.equal(created.status(),201,'Project should be created through the canonical UI');
  const project=(await created.json()).project;assert.equal(project.name,projectName);

  await page.route('**/web/api/projects',async route=>{
    if(failNextProjectList&&route.request().method()==='GET'){
      failNextProjectList=false;
      return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({detail:'Temporary Project list failure'})});
    }
    return route.continue();
  });
  failNextProjectList=true;
  await page.evaluate(()=>window.openModule('home'));
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
  await page.waitForFunction(()=>{
    const host=document.querySelector('#homeProjectList');
    return host&&!host.querySelector('.v-empty')?.textContent.includes('Loading your projects');
  });
  const projectError=page.locator('#homeProjectList .v-error');
  await projectError.scrollIntoViewIfNeeded();
  await projectError.waitFor({state:'visible',timeout:3000});
  assert.match(await projectError.innerText(),/temporar|project|load|unavailable/i,'Home should explain the failed Project list load');
  assert.equal(await projectError.getByRole('button',{name:'Retry'}).count(),1,'Home should offer a visible retry action');
  await projectError.getByRole('button',{name:'Retry'}).click();

  const row=page.locator('#homeProjectList .v-project').filter({hasText:projectName});
  await row.waitFor();
  assert.match(await row.innerText(),/No recent update yet|Updated|Next:/,'Home card should show a truthful Project status summary');
  assert.equal(await page.getByRole('button',{name:new RegExp(projectName)}).count(),1,'Home project card should have a discoverable accessible name');
  await page.setViewportSize({width:390,height:844});
  await row.scrollIntoViewIfNeeded();
  const mobile=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth,rect:(()=>{const r=document.querySelector('#homeProjectList .v-project');return{left:r.getBoundingClientRect().left,right:r.getBoundingClientRect().right,width:r.getBoundingClientRect().width}})()}));
  assert.ok(mobile.scroll<=mobile.width+1,'Home with a live Project card should not overflow on a phone');
  assert.ok(mobile.rect.left>=0&&mobile.rect.right<=mobile.width+1,'Project card should fit within the phone viewport');
  await page.setViewportSize({width:1365,height:900});
  await row.click();
  await page.waitForFunction(id=>new URL(location.href).searchParams.get('project')===id,project.id);
  await page.locator('#modulePanel .project-workspace-sidebar').waitFor();
  assert.equal(await page.locator('#modulePanel .project-sidebar-identity strong').innerText(),projectName,
    'selecting the Home card should open the canonical Project workspace');
  await page.locator('#modulePanel .project-workspace-sidebar [data-project-tab="plan"]').click();
  const autonomy=page.locator('#modulePanel [data-project-autonomy-controls]');
  await autonomy.waitFor({timeout:10000});
  await page.waitForFunction(()=>{const card=document.querySelector('#modulePanel [data-project-autonomy-controls]');return ['true','error'].includes(card?.dataset.autonomyLoaded||'')},{timeout:15000});
  assert.match(await autonomy.innerText(),/Project autonomy · Assisted/i,
    'the real Project Plan should render the default owner-controlled autonomy policy');
  assert.deepEqual(await page.evaluate(()=>{const context=window.vishnuProjectContext?.();return {id:context?.id,section:context?.section}}),{id:project.id,section:'plan'},
    'Project Autonomy should receive active identity and section through the supported context bridge');
  assert.deepEqual(errors,[],'Home Project card recovery and navigation should not produce browser errors');
  console.log('Direct Home project card passed: canonical Project creation, list failure with Retry, live card summary, workspace navigation, and rendered Project Autonomy policy.');
}finally{await browser.close();}
