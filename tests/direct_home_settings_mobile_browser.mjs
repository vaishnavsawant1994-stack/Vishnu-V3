import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {writeFile} from 'node:fs/promises';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const base=(process.env.PWA_PREVIEW_URL||'http://127.0.0.1:8771').replace(/\/$/,'');
const sections={
appearance:'Appearance',accessibility:'Accessibility',notifications:'Notifications',chat:'Chat preferences',
 data:'Privacy & data',storage:'Data & Storage',about:'About Vishnu',personal:'Language & region',
approvals:'Approvals','computer-control':'Computer & Browser Control',
 advanced:'Advanced',apps:'Apps & Tools',devices:'Trusted Devices',memory:'Memory',models:'Models & Intelligence',
 system:'System Status',voice:'Voice',
};
const profileMutationOptIn=process.env.ALLOW_DIRECT_HOME_PROFILE_TEST_MUTATION==='1';
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined});
try{
 const page=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:1});
 const errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.goto(base+'/web/',{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
 await page.waitForFunction(()=>document.querySelector('#devicePill')?.textContent==='Trusted device',{timeout:20000});
  await page.waitForFunction(()=>document.body.classList.contains('direct-home-dev'),{timeout:20000});
  await page.evaluate(()=>window.openModule('settings'));
  await page.locator('#moduleBody .settings-hub').waitFor({state:'visible',timeout:20000});
  assert.equal(await page.locator('#moduleBody [data-settings-section=profile],#moduleBody [data-settings-section=security]').count(),0,'Direct Home must hide Profile and Security & Sign-in sections.');
  const results=[],providerActions={executed:false,credentialTested:false,connected:false,credentialCleared:false,providerNetworkStubbed:true};
 for(const [section,title] of Object.entries(sections)){
  await page.evaluate(()=>window.openModule('settings'));
  await page.locator('#moduleBody .settings-hub').waitFor({state:'visible',timeout:20000});
  const entry=page.locator(`#moduleBody [data-settings-section="${section}"]`).first();
  await entry.scrollIntoViewIfNeeded();
  await entry.click();
  await page.locator('#settingsBack').waitFor({state:'visible',timeout:20000});
  await page.locator('#moduleBody').getByText(title,{exact:false}).filter({visible:true}).first().waitFor({state:'visible',timeout:20000});
  if(section==='profile'&&profileMutationOptIn){
   const original=await page.evaluate(()=>window.vishnuChatBridge.api('/profile/metadata'));
   const canRestore=Boolean(original.first_name&&original.last_name&&original.display_name);
   try{
    await page.locator('#profileFirstName').fill('Direct');
    await page.locator('#profileLastName').fill('Home');
    await page.locator('#profileDisplayName').fill('Vishnu Settings Journey');
    const savedResponse=page.waitForResponse(response=>new URL(response.url()).pathname.endsWith('/profile')&&response.request().method()==='PUT');
    await page.locator('#profileSave').click();
    assert.equal((await savedResponse).status(),200,'Profile Save must persist through the canonical owner API');
    await page.waitForFunction(()=>document.querySelector('#profileDirty')?.textContent==='');
    const persisted=await page.evaluate(async()=>({profile:await window.vishnuChatBridge.api('/profile/metadata'),preferences:await window.vishnuChatBridge.api('/preferences')}));
    assert.equal(persisted.profile.display_name,'Vishnu Settings Journey','the profile display name is read back from owner storage');
    assert.equal(persisted.preferences.profile_display_name,'Vishnu Settings Journey','the cross-module preferred name is updated');
   }finally{
    if(canRestore){
     const restored=await page.evaluate(original=>window.vishnuChatBridge.api('/profile',{method:'PUT',body:JSON.stringify({first_name:original.first_name,last_name:original.last_name,display_name:original.display_name})}),original);
     assert.equal(restored.saved,true,'the profile is restored after the settings check');
    }
   }
   providerActions.profileSaveVerified=true;
  }
  if(section==='models'){
   const manager=page.locator('#modelProviderManager');
   await manager.waitFor({state:'visible',timeout:10000});
   await manager.locator('#modelProviderKey').fill('sk-test-provider-key-000000');
   let testedRequest=null,connectedRequest=null;
   await page.route('**/owner/ai-providers/test',async route=>{testedRequest=route.request().postDataJSON();await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({provider:'openai',models:['model-fixture-1','model-fixture-2'],credential_stored:false})})});
   await manager.locator('#modelProviderTest').click();
   try{await page.waitForFunction(()=>document.querySelector('#modelProviderSave')?.disabled===false,null,{timeout:10000})}catch{throw new Error('Provider test did not enable connect: status='+await manager.locator('#modelProviderStatus').textContent()+'; request='+JSON.stringify(testedRequest)+'; pageErrors='+JSON.stringify(errors))}
   assert.deepEqual(testedRequest,{provider_id:'openai',api_key:'sk-test-provider-key-000000'},'the test action sends the selected provider credential once');
   assert.equal(await manager.locator('#modelProviderModel').locator('option').count(),3,'tested models populate the chooser without being saved');
   await manager.locator('#modelProviderModel').selectOption('model-fixture-2');
   await page.route('**/owner/ai-providers',async route=>{connectedRequest=route.request().postDataJSON();await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,provider:'openai',model:'model-fixture-2',credential_stored:true})})});
   await manager.locator('#modelProviderSave').click();
   await page.waitForFunction(()=>document.querySelector('#modelProviderKey')?.value==='');
   assert.deepEqual(connectedRequest,{provider_id:'openai',api_key:'sk-test-provider-key-000000',model:'model-fixture-2'},'connect sends only the selected provider, credential and tested model');
   providerActions.executed=true;providerActions.credentialTested=Boolean(testedRequest);providerActions.connected=Boolean(connectedRequest);providerActions.credentialCleared=await page.locator('#modelProviderKey').inputValue()==='';
   assert.equal(errors.length,0,'provider management should not produce browser errors');
   await page.unroute('**/owner/ai-providers/test');
   await page.unroute('**/owner/ai-providers');
  }
  const overflow=await page.evaluate(()=>({viewport:innerWidth,document:document.documentElement.scrollWidth,body:document.body.scrollWidth}));
  assert.ok(overflow.document<=overflow.viewport,`${section} has horizontal page overflow: ${JSON.stringify(overflow)}`);
  results.push({section,title,horizontalOverflow:false});
  await page.locator('#settingsBack').click();
  await page.locator('#moduleBody .settings-hub').waitFor({state:'visible',timeout:20000});
 }
 assert.deepEqual(errors,[],'mobile Settings navigation should not create browser errors');
 const report={generated_at:new Date().toISOString(),application:'Main Vishnu PWA',mode:'loopback Direct Home development',viewport:{width:390,height:844},scope:'The 17 Settings subsections available in Direct Home were opened from the phone-width hub; Profile and Security & Sign-in remained hidden. Verifies Back navigation and horizontal overflow. Profile persistence runs only when ALLOW_DIRECT_HOME_PROFILE_TEST_MUTATION=1 and should be used with a disposable local data directory; if the original synthetic profile is blank, the temporary test profile remains in that disposable directory. Models also tests and connects using a dummy credential with provider API responses stubbed; no external provider request is made. Does not cover every action outcome, browser zoom, screen reader or native mobile surfaces.',provider_actions:providerActions,routes:results};
 if(process.env.SETTINGS_MOBILE_AUDIT_PATH)await writeFile(process.env.SETTINGS_MOBILE_AUDIT_PATH,JSON.stringify(report,null,2)+'\n','utf8');
 console.log('Direct Home mobile Settings journey passed: '+results.length+' subsections opened from the visible hub and returned through Back, with no horizontal overflow.');
}finally{await browser.close();}
