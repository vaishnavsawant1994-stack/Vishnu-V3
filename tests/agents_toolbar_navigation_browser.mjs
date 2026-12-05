import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const base=(process.env.PWA_PREVIEW_URL||'http://127.0.0.1:8797').replace(/\/$/,'');
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined});
try{
  const page=await browser.newPage({viewport:{width:1440,height:960}});
  const errors=[]; page.on('pageerror',error=>errors.push(error.message));
  await page.goto(base+'/web/',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
  await page.waitForFunction(()=>document.querySelector('#devicePill')?.textContent==='Trusted device',{timeout:20000});
  await page.goto(base+'/iphone/agents.html',{waitUntil:'domcontentloaded'});
  await page.getByRole('button',{name:'Notifications'}).click();
  await page.waitForURL(/#notifications(?:\/.*)?$/);
  await page.locator('#modulePanel[data-surface="notifications"]').waitFor({timeout:20000});
  await page.locator('#moduleBody').getByText('Notifications & Alerts',{exact:false}).first().waitFor();
  await page.goto(base+'/iphone/agents.html',{waitUntil:'domcontentloaded'});
  await page.getByRole('button',{name:'Open Settings'}).click();
  await page.waitForURL(/#settings$/);
  await page.locator('#modulePanel[data-surface="settings"]').waitFor({timeout:20000});
  await page.locator('#moduleBody').getByText('Settings',{exact:true}).first().waitFor();
  assert.deepEqual(errors,[],'Agents toolbar navigation should not produce browser errors');
  console.log('Agents toolbar navigation passed: Notifications opens the Notifications module; owner button opens Settings.');
}finally{await browser.close();}
