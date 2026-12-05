import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const base=(process.env.PWA_PREVIEW_URL||'http://127.0.0.1:8796').replace(/\/$/,'');
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined});
try{
  const page=await browser.newPage({viewport:{width:1280,height:900},serviceWorkers:'block'});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(base+'/web/',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
  await page.waitForFunction(()=>document.querySelector('#devicePill')?.textContent==='Trusted device');
  const cards=page.locator('.v-shortcuts .p2-tile');
  await cards.first().waitFor();
  assert.equal(await cards.count(),8,'Home should show all eight canonical quick actions');
  const card=label=>cards.filter({has:page.getByText(label,{exact:true})}).first();
  let addTaskWrites=0;
  page.on('request',request=>{if(request.method()==='POST')addTaskWrites++});
  const returnHome=async()=>{
    const today=page.locator('#todayScreen');
    if(await today.getAttribute('aria-hidden')==='false'){
      if(await page.locator('body').evaluate(node=>node.classList.contains('today-command-mode'))){
        await page.locator('#todayCommandDashboard [data-p203="home"]:visible').first().click();
      }else{
        await page.locator('#todayScreenClose').click();
      }
      await today.waitFor({state:'hidden'});
    }
    await page.evaluate(()=>window.openModule('home'));
    await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
    await cards.first().waitFor({state:'visible'});
  };

  await card('Today').click();
  await page.waitForFunction(()=>document.querySelector('#todayScreen')?.getAttribute('aria-hidden')==='false'||document.querySelector('#modulePanel')?.dataset.surface==='today');
  const today=page.locator('#todayScreen');
  if(await today.getAttribute('aria-hidden')!=='false'){
    assert.equal(await page.locator('#modulePanel').getAttribute('data-surface'),'today','Today card should open the Today module in the current Home layout');
    await page.locator('#moduleBody').getByText(/Today/i).first().waitFor();
  }
  await returnHome();

  const writesBeforeAddTask=addTaskWrites;
  await card('Add task').click();
  await page.locator('#todayDialog').waitFor({state:'visible'});
  assert.equal(addTaskWrites,writesBeforeAddTask,'Opening Home Add task must not save anything');
  await page.locator('#todayCancel').click();
  await page.locator('#todayDialog').waitFor({state:'hidden'});
  assert.equal(addTaskWrites,writesBeforeAddTask,'Canceling Home Add task must not write data');
  assert.equal(await page.evaluate(()=>document.body.classList.contains('home-landing')),true,
    'Canceling Home Add task should return to the Home surface');

  await returnHome();
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
  await card('My Work').click();
  await page.waitForFunction(()=>document.querySelector('#modulePanel')?.dataset.surface==='work');
  await page.locator('#moduleBody').getByText(/Live work|Work/i).first().waitFor();

  await returnHome();
  await card('Workspaces').click();
  await page.waitForFunction(()=>document.querySelector('#modulePanel')?.dataset.surface==='labs');
  await page.waitForFunction(()=>document.body.classList.contains('vos-active')&&document.querySelector('#vishnuOs1620')?.getBoundingClientRect().width>0);
  await page.locator('#vishnuOs1620').getByRole('heading',{name:'Workspaces',exact:true}).waitFor();

  await returnHome();
  await card('My Files').click();
  await page.waitForFunction(()=>document.querySelector('#modulePanel')?.dataset.surface==='file-preview');
  await page.locator('#moduleBody').getByText(/Files|file/i).first().waitFor();

  await returnHome();
  await card('Create').click();
  assert.match(await page.locator('#message').inputValue(),/^Create\s*$/,'Create card should put its prompt in the composer without sending it');

  await card('Continue Chat').click();
  await page.waitForFunction(()=>Boolean(window.vishnuChatBridge?.current?.id)||!document.body.classList.contains('home-landing'),{timeout:20000});

  const reloadHome=async()=>{
    await page.goto(base+'/web/',{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
    await page.waitForFunction(()=>document.querySelector('#devicePill')?.textContent==='Trusted device');
  };
  await reloadHome();
  await reloadHome();
  const toolsPanel=page.locator('.p2-tools-panel');
  const editTools=toolsPanel.locator('[data-p2-edit-tools]');
  const quickToolButtons=toolsPanel.locator('.p2-tool');
  assert.equal(await quickToolButtons.count(),6,'Home should show all six default Quick Tools');
  const initialTools=await page.evaluate(()=>JSON.parse(localStorage.getItem('vishnu.p2.quick-tools.v1')));
  assert.equal(initialTools,null,'a fresh Direct Home browser should start with the six built-in shortcuts');
  const writesBeforeTools=addTaskWrites;
  await editTools.click();
  const editToolsDialog=page.locator('dialog.p2-edit-tools');
  await editToolsDialog.waitFor({state:'visible'});
  for(const checkbox of await editToolsDialog.locator('input[type="checkbox"]').all()) await checkbox.uncheck();
  await editToolsDialog.getByRole('button',{name:'Save shortcuts'}).click();
  await page.getByText('Choose at least one shortcut.',{exact:true}).waitFor();
  assert.equal(await editToolsDialog.isVisible(),true,'an empty Quick Tools selection must keep the editor open');
  assert.equal(await page.evaluate(()=>localStorage.getItem('vishnu.p2.quick-tools.v1')),null,'an empty selection must not replace the saved shortcut list');
  assert.equal(addTaskWrites,writesBeforeTools,'Quick Tools preferences must not call a data-write API');
  await editToolsDialog.getByRole('button',{name:'Cancel'}).click();
  await editToolsDialog.waitFor({state:'detached'});

  await editTools.click();
  const secondToolsDialog=page.locator('dialog.p2-edit-tools');
  await secondToolsDialog.getByLabel('Analyze').uncheck();
  await secondToolsDialog.getByRole('button',{name:'Save shortcuts'}).click();
  await secondToolsDialog.waitFor({state:'detached'});
  const savedTools=['Summarize','Plan','Code','Create Image','Research'];
  assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('vishnu.p2.quick-tools.v1'))),savedTools,'Save shortcuts must persist the selected device-local preference');
  assert.equal(await quickToolButtons.count(),5,'Home should immediately render the five selected shortcuts');
  await reloadHome();
  assert.equal(await toolsPanel.locator('.p2-tool').count(),5,'the selected shortcuts should remain after Home reload');
  const quickToolPrompts={'Summarize':'Summarize ','Plan':'Help me plan ','Code':'Help me code ','Create Image':'Create an image of ','Research':'Research '};
  for(const [title,prompt] of Object.entries(quickToolPrompts)){
    await toolsPanel.locator('.p2-tool').filter({hasText:title}).click();
    assert.equal(await page.locator('#message').inputValue(),prompt,`${title} should prepare its documented prompt without sending it`);
    assert.equal(addTaskWrites,writesBeforeTools,`${title} should not send a message or call a write API`);
  }
  await editTools.click();
  const restoreToolsDialog=page.locator('dialog.p2-edit-tools');
  await restoreToolsDialog.getByLabel('Analyze').check();
  await restoreToolsDialog.getByRole('button',{name:'Save shortcuts'}).click();
  await restoreToolsDialog.waitFor({state:'detached'});
  await reloadHome();
  assert.equal(await toolsPanel.locator('.p2-tool').count(),6,'the editor should also allow a shortcut to be added again');
  quickToolPrompts['Analyze']='Analyze ';
  for(const [title,prompt] of Object.entries(quickToolPrompts)){
    await toolsPanel.locator('.p2-tool').filter({hasText:title}).click();
    assert.equal(await page.locator('#message').inputValue(),prompt,`${title} should prepare its documented prompt without sending it`);
    assert.equal(addTaskWrites,writesBeforeTools,`${title} should not send a message or call a write API`);
  }
  await reloadHome();
  await page.locator('.p2-row-meetings').click();
  await page.waitForFunction(()=>document.querySelector('#todayScreen')?.getAttribute('aria-hidden')==='false');
  await returnHome();
  await reloadHome();
  await page.locator('.p2-row-tasks').click();
  await page.waitForFunction(()=>document.querySelector('#todayScreen')?.getAttribute('aria-hidden')==='false');
  await returnHome();
  await reloadHome();
  await page.waitForFunction(()=>window.__vishnuWorkAttentionCenter?.installed===true);
  await page.locator('.p2-row-approvals').click();
  const attention=page.getByRole('dialog',{name:'Attention Center'});
  await attention.waitFor();
  await page.getByRole('button',{name:'Close Attention Center'}).click();
  await attention.waitFor({state:'detached'});
  await reloadHome();
  await page.locator('.p2-row-work').click();
  await page.waitForFunction(()=>document.querySelector('#modulePanel')?.dataset.surface==='work');

  await reloadHome();
  await page.locator('.p2-status-system').click();
  await page.waitForFunction(()=>document.querySelector('#modulePanel')?.dataset.surface==='system');
  await reloadHome();
  await page.locator('.p2-status-ai').click();
  await page.waitForFunction(()=>document.querySelector('#modulePanel')?.dataset.surface==='settings');

  await reloadHome();
  await page.locator('#homeRecentSeeAll').click();
  const history=page.locator('#p205Root[aria-hidden="false"]');
  await history.waitFor();
  await history.getByRole('heading',{name:'Conversation History'}).waitFor();
  assert.equal(await page.evaluate(()=>document.activeElement?.id),'p205Search','opening Recent Activity should move focus into Conversation History');
  await page.keyboard.press('Escape');
  await history.waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>document.activeElement?.id),'homeRecentSeeAll','closing Conversation History should return focus to its Home trigger');
  await reloadHome();
  await page.locator('[data-p2-view-work]').click();
  await page.waitForFunction(()=>document.querySelector('#modulePanel')?.dataset.surface==='work');

  assert.deepEqual(errors,[],'Home actions should not produce browser errors');
  console.log('Direct Home actions passed: eight quick cards, six Quick Tools with guarded local save and unsent prompt drafts, four daily rows, AI/system status, Recent Activity, and Active Work.');
}finally{await browser.close();}
