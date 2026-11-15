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
  await page.evaluate(()=>localStorage.removeItem('vishnu-project-setup-draft-v1'));
  const projectName='Wizard plan '+Date.now();
  await page.evaluate(()=>window.openModule('projects'));
  await page.getByRole('button',{name:/New project/i}).first().click();
  const wizard=page.locator('.project-wizard-page');
  await wizard.waitFor();
  await wizard.locator('input[name="name"]').fill(projectName);
  await wizard.locator('textarea[name="goal"]').fill('Confirm the Project wizard preserves its proposed task.');
  await page.locator('[data-wizard-next]').click();
  await page.locator('[data-wizard-next]').click();
  await page.locator('[data-wizard-add-task]').click();
  const taskDialog=page.locator('dialog.project-dialog');
  await taskDialog.getByRole('heading',{name:'Add planned task'}).waitFor();
  await taskDialog.locator('input[name="title"]').fill('Keep the planned task');
  await taskDialog.getByRole('button',{name:'Save'}).click();
  await page.locator('.project-plan-draft-row').getByText('Keep the planned task',{exact:true}).waitFor();
  const projectResponse=page.waitForResponse(response=>response.request().method()==='POST'&&/\/api\/projects(?:\?|$)/.test(response.url()));
  await page.locator('[data-wizard-create]').click();
  const saved=await projectResponse;
  const payload=await saved.json();
  assert.equal(saved.status(),201,`Project wizard task plan should be accepted: ${JSON.stringify(payload)}`);
  assert.equal(payload.project.name,projectName);
  assert.ok(payload.project.tasks.some(task=>task.title==='Keep the planned task'),
    'the saved Project must retain the task proposed in the wizard');
  assert.deepEqual(errors,[],'Project wizard plan creation should not raise browser errors');
  console.log('Direct Home Project wizard plan flow passed: proposed tasks are preserved by canonical Project creation.');
}finally{await browser.close();}
