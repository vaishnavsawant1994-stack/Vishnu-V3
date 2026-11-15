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
  assert.equal(await cards.count(),6,'Home should show all six canonical quick actions');
  const card=label=>cards.filter({hasText:label}).first();

  await card('Today').click();
  await page.waitForFunction(()=>document.querySelector('#todayScreen')?.getAttribute('aria-hidden')==='false'||document.querySelector('#modulePanel')?.dataset.surface==='today');
  const today=page.locator('#todayScreen');
  if(await today.getAttribute('aria-hidden')==='false'){
    await page.locator('#todayScreenClose').click();
    await today.waitFor({state:'hidden'});
  }else{
    assert.equal(await page.locator('#modulePanel').getAttribute('data-surface'),'today','Today card should open the Today module in the current Home layout');
    await page.locator('#moduleBody').getByText(/Today/i).first().waitFor();
  }

  await page.evaluate(()=>window.openModule('home'));
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
  await card('My Work').click();
  await page.waitForFunction(()=>document.querySelector('#modulePanel')?.dataset.surface==='work');
  await page.locator('#moduleBody').getByText(/Live work|Work/i).first().waitFor();

  await page.evaluate(()=>window.openModule('home'));
  await card('Workspaces').click();
  await page.waitForFunction(()=>document.querySelector('#modulePanel')?.dataset.surface==='labs');
  await page.locator('#moduleBody').getByText(/Workspaces/i).first().waitFor();

  await page.evaluate(()=>window.openModule('home'));
  await card('My Files').click();
  await page.waitForFunction(()=>document.querySelector('#modulePanel')?.dataset.surface==='file-preview');
  await page.locator('#moduleBody').getByText(/Files|file/i).first().waitFor();

  await page.evaluate(()=>window.openModule('home'));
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
  await page.locator('.p2-row-meetings').click();
  await page.waitForFunction(()=>document.querySelector('#modulePanel')?.dataset.surface==='today');
  await reloadHome();
  await page.locator('.p2-row-tasks').click();
  await page.waitForFunction(()=>document.querySelector('#modulePanel')?.dataset.surface==='today');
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
  console.log('Direct Home actions passed: six quick cards, four daily rows, AI/system status, Recent Activity See all, and Active Work View all.');
}finally{await browser.close();}
