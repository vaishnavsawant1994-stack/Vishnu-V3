import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const base=(process.env.PWA_PREVIEW_URL||'http://127.0.0.1:8771').replace(/\/$/,'');
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined});
try{
  const page=await browser.newPage({viewport:{width:390,height:844}});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(base+'/web/',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
  await page.waitForFunction(()=>document.querySelector('#vishnuForgeLauncher'));
  assert.equal(await page.locator('#vishnuForgeLauncher').evaluate(node=>getComputedStyle(node).display),'none');
  await page.locator('#historyButton').click();
  const forge=page.locator('[data-reference-forge]');
  await forge.waitFor({state:'visible'});
  await forge.click();
  await page.waitForFunction(()=>document.querySelector('#vishnuForgeConsole')?.classList.contains('open'));
  assert.equal(await page.locator('#appDrawer').evaluate(node=>node.classList.contains('hidden')),true);
  assert.deepEqual(errors,[]);
}finally{
  await browser.close();
}
