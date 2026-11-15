import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const base=(process.env.PWA_PREVIEW_URL||'http://127.0.0.1:8771').replace(/\/$/,'');
const modules=[
  ['conversations','Conversations'],['today','Your focus'],['labs','Workspaces'],
  ['labs-directory','Open Projects'],['projects','Projects'],['search','Global Search'],
  ['ai-intelligence','AI Intelligence & Models'],['memory','Ambient memory'],
  ['file-preview','My Files & AI Analysis'],['knowledge','Knowledge & Notes'],
  ['tools','Tools'],['devices','Trusted Devices'],['activities','Activity'],['work','Live work'],
  ['dashboard','Overview'],['settings','Settings'],['workflows','Workflows'],
  ['system','System Status']
];
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined});
try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(`${base}/web/`,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
  await page.waitForFunction(()=>document.querySelector('#devicePill')?.textContent==='Trusted device',{timeout:20000});
  for(const [module,label] of modules){
    await page.evaluate(async name=>window.openModule(name),module);
    await page.locator('#moduleBody').getByText(label,{exact:false}).first().waitFor({timeout:15000});
    assert.equal(await page.locator('#modulePanel').getAttribute('data-surface'),module,
      `${module} should be the active module after navigation`);
    const body=await page.locator('#moduleBody').innerText();
    assert.ok(body.trim().length>40,`${module} should render a useful local screen`);
    assert.ok(!/^Loading…?\s*$/.test(body.trim()),`${module} should not remain on its loading screen`);
    if(module==='devices')assert.match(body,/Local Direct Home \(development only\)/,
      'Direct Home should expose its revocable local device in the security UI');
  }
  await page.evaluate(async()=>window.openModule('home'));
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
  assert.deepEqual(errors,[],'Direct Home module navigation should not raise browser errors');
  console.log(`Direct Home main-module browser check passed (${modules.length} modules plus Home).`);
}finally{await browser.close();}
