import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const base=(process.env.PWA_PREVIEW_URL||'http://127.0.0.1:8771').replace(/\/$/,'');
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined});
try{
  const context=await browser.newContext({viewport:{width:1365,height:900},serviceWorkers:'block'});
  const page=await context.newPage();
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(`${base}/web/`,{waitUntil:'domcontentloaded'});
  const status=await page.evaluate(async()=>{
    const response=await fetch('/iphone/api/status',{credentials:'same-origin',cache:'no-store'});
    return {code:response.status,body:await response.json().catch(()=>({}))};
  });
  assert.equal(status.code,401,'Normal mode must keep owner APIs behind the established authentication gate');
  assert.equal(await page.evaluate(()=>document.body.classList.contains('home-landing')),false,
    'Normal mode must not reach Vishnu Home without the ordinary owner session');
  assert.equal(await page.locator('#directHomeNotice').isVisible(),false,
    'Normal mode must not display the Direct Home development-only notice');
  const cookies=await context.cookies(base);
  assert.deepEqual(cookies.filter(cookie=>['pa_session','pa_token','pa_device'].includes(cookie.name)).map(cookie=>cookie.name),[],
    'Normal mode must not mint a Direct Home or trusted-device session');
  assert.deepEqual(errors,[],'Normal signed-out boot should not raise browser errors');
  console.log('Direct Home normal-mode lockout passed: owner API returned 401, Home stayed gated, no local notice appeared, and no trusted session cookie was minted.');
}finally{await browser.close();}
