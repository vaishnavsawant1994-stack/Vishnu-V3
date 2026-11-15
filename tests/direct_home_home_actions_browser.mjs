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
  assert.deepEqual(errors,[],'Home card actions should not produce browser errors');
  console.log('Direct Home cards passed: six rendered; Today open/close, My Work, Workspaces, My Files, Create draft, and Continue Chat.');
}finally{await browser.close();}
