import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const base=(process.env.PWA_PREVIEW_URL||'http://127.0.0.1:8788').replace(/\/$/,'');
const browser=await chromium.launch({headless:true});
try{
  const page=await browser.newPage({viewport:{width:1280,height:900}});
  const errors=[],reauthCalls=[];
  let reauthenticated=false;
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/api/owner/intelligence-lab/skills',async route=>{
    if(route.request().method()!=='GET')return route.continue();
    return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({
      level:'GOVERNED_EXECUTION',actions:['system_info'],blueprints:[],can_synthesize:false,
      execution:'core_governed',can_execute:reauthenticated,
      reauthentication:{password:true,passkey:true},
      packages:[{id:'package-reauth-test',status:'verified',package_hash:'sha256-test',evidence:[],
        blueprint:{id:'blueprint-reauth-test',name:'Review system status',description:'Read-only check.',input_schema:{}}}],
    })});
  });
  await page.route('**/api/access/reauth/password',async route=>{
    const body=route.request().postDataJSON();
    reauthCalls.push({method:route.request().method(),passwordLength:String(body?.password||'').length});
    if(body?.password!=='test-owner-password')return route.fulfill({status:401,contentType:'application/json',body:JSON.stringify({detail:'Owner verification failed.'})});
    reauthenticated=true;
    return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true})});
  });
  await page.goto(`${base}/web/`,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
  await page.locator('[data-app-module="labs-directory"]').first().click();
  await page.locator('[data-skills-lab-entry] [data-open-skills-lab]').click();
  await page.getByRole('heading',{name:'Reauthenticate owner'}).waitFor();
  await page.locator('[data-sl-reauth-passkey]').waitFor();
  assert.equal(await page.locator('[data-sl-execute]').count(),0,'Core run remains hidden until the session is reauthenticated');

  let password=page.locator('[data-sl-reauth-password-value]');
  await password.fill('wrong-password');
  await page.locator('[data-sl-reauth-password] button[type="submit"]').click();
  await page.locator('[data-sl-reauth-status][role="alert"]').getByText('Owner verification failed.',{exact:true}).waitFor();
  assert.equal(await page.locator('[data-sl-execute]').count(),0,'failed owner verification must not reveal the Core-run control');
  password=page.locator('[data-sl-reauth-password-value]');
  await password.fill('test-owner-password');
  await page.locator('[data-sl-reauth-password] button[type="submit"]').click();
  await page.locator('[data-sl-execute="package-reauth-test"]').waitFor();
  assert.equal(await password.count(),0,'a successful reauthentication rerenders and clears the password field');
  assert.deepEqual(reauthCalls,[{method:'POST',passwordLength:14},{method:'POST',passwordLength:19}], 'the UI should send passwords only to the canonical reauthentication route');
  assert.deepEqual(errors,[],'reauthentication should not cause browser errors');
  console.log('Direct Home Skills Lab reauthentication passed: stale governed session shows password/passkey options, password reauth reaches the canonical endpoint, and Core-run access appears only after refreshed session state.');
}finally{await browser.close()}
