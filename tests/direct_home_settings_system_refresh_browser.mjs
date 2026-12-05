import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const base=(process.env.PWA_PREVIEW_URL||'http://127.0.0.1:8797').replace(/\/$/,'');
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined});
try{
  const page=await browser.newPage({viewport:{width:1365,height:900}});
  const errors=[]; page.on('pageerror',error=>errors.push(error.message));
  await page.goto(base+'/web/',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
  await page.waitForFunction(()=>document.querySelector('#devicePill')?.textContent==='Trusted device',{timeout:20000});
  await page.evaluate(()=>window.openModule('settings'));
  await page.locator('#moduleBody').getByText('Settings',{exact:true}).first().waitFor();
  await page.locator('#moduleBody').locator('[data-settings-section="system"]').click();
  const button=page.locator('#systemStatusRefresh');
  await button.waitFor();
  let statusCalls=0;
  await page.route('**/web/api/system/status',async route=>{
    statusCalls++;
    if(statusCalls===1) await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'temporary status failure'})});
    else await route.continue();
  });
  const originalHeading=await page.locator('#moduleBody h2').first().innerText();
  const failedResponse=page.waitForResponse(r=>r.url().includes('/web/api/system/status'));
  await button.click();
  assert.equal((await failedResponse).status(),503);
  await page.waitForFunction(()=>{const b=document.querySelector('#systemStatusRefresh');return b&&!b.disabled&&b.textContent==='Refresh status'});
  assert.equal(await page.locator('#moduleBody h2').first().innerText(),originalHeading,'failure should preserve current Settings content');
  const successfulResponse=page.waitForResponse(r=>r.url().includes('/web/api/system/status'));
  await page.locator('#systemStatusRefresh').click();
  assert.equal((await successfulResponse).status(),200);
  await page.waitForFunction(()=>{const b=document.querySelector('#systemStatusRefresh');return b&&!b.disabled&&b.textContent==='Refresh status'});
  assert.ok(statusCalls>=2,'retry should make a second status request');
  assert.equal(await page.locator('#systemStatusRefresh').count(),1);
  assert.deepEqual(errors,[],'Settings refresh should not produce browser errors');
  console.log('Settings System Status refresh passed: error preserves the page and restores the button; retry succeeds and remains usable.');
}finally{await browser.close();}
