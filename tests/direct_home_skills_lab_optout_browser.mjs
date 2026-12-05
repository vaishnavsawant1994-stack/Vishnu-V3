import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const base=(process.env.PWA_PREVIEW_URL||'http://127.0.0.1:8771').replace(/\/$/,'');
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||undefined});
try{
  const page=await browser.newPage({viewport:{width:390,height:844}});
  await page.goto(base+'/web/',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
  const status=await page.evaluate(async()=>{
    const response=await fetch('/iphone/api/owner/intelligence-lab/skills',{credentials:'same-origin'});
    return response.status;
  });
  assert.equal(status,404,'the Skills API must remain absent when the local Lab opt-out is active');
  await page.evaluate(()=>window.openModule('labs-directory'));
  await page.locator('[data-skills-lab-entry]').getByRole('button',{name:'Open Skills Lab'}).click();
  await page.getByText(/disabled for this runtime.*local Direct Home SIMULATE/i).waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),
    'The Skills Lab opt-out state should remain within the phone viewport.');
  console.log('Direct Home Skills Lab opt-out passed: the API remains unavailable and the page states its local SIMULATE boundary.');
}finally{
  await browser.close();
}
