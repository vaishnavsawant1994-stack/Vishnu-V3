import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const AxeBuilder=require('@axe-core/playwright').default;
const base=(process.env.PWA_PREVIEW_URL||'http://127.0.0.1:8771').replace(/\/$/,'');
const sections={
 appearance:'Appearance',accessibility:'Accessibility',notifications:'Notifications',chat:'Chat preferences',
 data:'Privacy & data',storage:'Data & Storage',about:'About Vishnu',personal:'Language & region',
 approvals:'Approvals','computer-control':'Computer & Browser Control',
 advanced:'Advanced',apps:'Apps & Tools',devices:'Trusted Devices',memory:'Memory',models:'Models & Intelligence',
 system:'System Status',voice:'Voice',
};
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined});
try{
 for(const viewport of [{width:1440,height:1000},{width:390,height:844}]){
  const context=await browser.newContext({viewport,isMobile:viewport.width<500,hasTouch:viewport.width<500});
  const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto(base+'/web/',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
  await page.waitForFunction(()=>document.querySelector('#devicePill')?.textContent==='Trusted device',{timeout:20000});
  await page.evaluate(()=>window.openModule('settings'));
  await page.locator('#moduleBody .settings-hub').waitFor({state:'visible',timeout:20000});
  assert.equal(await page.locator('#moduleBody [data-settings-section="security"]').count(),0,'Direct Home must hide Security settings');
  assert.equal(await page.locator('#moduleBody [data-settings-section="profile"]').count(),0,'Direct Home must hide account Profile settings');
  assert.equal(await page.locator('#moduleBody [data-open-owner]').count(),0,'Direct Home must hide account setup');
  assert.equal(await page.locator('[data-app-module="owner"]').count(),0,'Direct Home must hide Owner Controls navigation');
  await page.evaluate(()=>window.renderSettings?.('security'));
  await page.locator('#moduleBody .settings-hub').waitFor({state:'visible',timeout:20000});
  assert.equal(await page.locator('#moduleBody [data-settings-section="security"]').count(),0,'security deep route must return to settings hub');
  assert.equal(await page.getByText(/recovery codes|set up.*passkey|owner password/i).filter({visible:true}).count(),0,'Direct Home must not expose auth setup controls');
  for(const [section,title] of Object.entries(sections)){
   await page.evaluate(()=>window.openModule('settings'));
   await page.locator('#moduleBody .settings-hub').waitFor({state:'visible',timeout:20000});
   const entry=page.locator(`#moduleBody [data-settings-section="${section}"]`).first();
   await entry.scrollIntoViewIfNeeded();
   await entry.click();
   if(viewport.width<500)await page.locator('#settingsBack').waitFor({state:'visible',timeout:20000});
   await page.locator('#moduleBody').getByText(title,{exact:false}).filter({visible:true}).first().waitFor({state:'visible',timeout:20000});
   if(section==='chat'){
    await page.getByText('New chats start with general context. In Chat, select a Project when you want to use its authorized context.',{exact:true}).waitFor({state:'visible'});
    assert.equal(await page.getByText('Project context is not available in this installation.',{exact:true}).count(),0,'Chat preferences must not deny the implemented Project context feature');
   }
   if(section==='data'){
    assert.equal(await page.locator('#deleteMyAccount').count(),0,'Direct Home must not present account deletion when it has no owner account');
    assert.equal(await page.locator('#downloadPrivacyData').count(),1,'Direct Home keeps the usable data export control');
    assert.equal(await page.locator('#clearChatHistory').count(),1,'Direct Home keeps the scoped chat history control');
   }
   const result=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
   const violations=result.violations.map(item=>({id:item.id,impact:item.impact,help:item.help,targets:item.nodes.slice(0,4).map(node=>node.target)}));
   assert.deepEqual(violations,[],`${viewport.width}px Settings → ${section} accessibility violations`);
   const geometry=await page.evaluate(()=>({width:innerWidth,scrollWidth:document.documentElement.scrollWidth}));
   assert.ok(geometry.scrollWidth<=geometry.width+2,`${viewport.width}px Settings → ${section} horizontal overflow: ${JSON.stringify(geometry)}`);
  }
  await page.evaluate(()=>window.openModule('settings'));
  await page.locator('#moduleBody .settings-hub').waitFor({state:'visible',timeout:20000});
  await page.locator('#moduleBody [data-settings-section="accessibility"]').first().click();
  await page.getByRole('heading',{name:'Accessibility'}).waitFor({state:'visible'});
  const original=await page.evaluate(async()=>{
   const result=await window.vishnuChatBridge.api('/preferences');
   return Object.fromEntries(['appearance_high_contrast','appearance_motion','appearance_text_size'].map(key=>[key,result[key]]));
  });
  try{
   // Keep the interaction deterministic when this browser check shares a
   // disposable profile with other journeys that may have changed these prefs.
   await page.evaluate(async()=>{
    for(const [key,value] of Object.entries({appearance_high_contrast:false,appearance_motion:'standard',appearance_text_size:'default'}))await window.setPreference(key,value);
    await window.renderSettings('accessibility');
   });
   await page.getByRole('switch',{name:'High contrast'}).click();
   await page.waitForFunction(async()=>{
    const value=await window.vishnuChatBridge.api('/preferences');
    return value.appearance_high_contrast===true&&document.documentElement.dataset.contrast==='high';
   });
   await page.getByRole('button',{name:'Reduced',exact:true}).click();
   await page.waitForFunction(async()=>{
    const value=await window.vishnuChatBridge.api('/preferences');
    return value.appearance_motion==='reduced'&&document.documentElement.dataset.motion==='reduced';
   });
   await page.getByRole('button',{name:'Large',exact:true}).click();
   await page.waitForFunction(async()=>{
    const value=await window.vishnuChatBridge.api('/preferences');
    return value.appearance_text_size==='large'&&document.documentElement.dataset.textSize==='large';
   });
   await page.reload({waitUntil:'domcontentloaded'});
   await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
   await page.waitForFunction(()=>document.querySelector('#devicePill')?.textContent==='Trusted device',{timeout:20000});
   await page.evaluate(()=>window.openModule('settings'));
   await page.locator('#moduleBody .settings-hub').waitFor({state:'visible',timeout:20000});
   await page.locator('#moduleBody [data-settings-section="accessibility"]').first().click();
   await page.getByRole('heading',{name:'Accessibility'}).waitFor({state:'visible'});
   await page.waitForFunction(()=>document.documentElement.dataset.textSize==='large');
   assert.equal(await page.getByRole('switch',{name:'High contrast'}).getAttribute('aria-checked'),'true');
   assert.equal(await page.evaluate(()=>document.documentElement.dataset.motion),'reduced');
   assert.equal(await page.evaluate(()=>document.documentElement.dataset.textSize),'large');
  }finally{
   await page.evaluate(async originalValues=>{
    const current=await window.vishnuChatBridge.api('/preferences');
    await window.vishnuChatBridge.api('/preferences',{method:'PUT',body:JSON.stringify({...current,...originalValues})});
   },original);
   await page.waitForFunction(async originalValues=>{
    const current=await window.vishnuChatBridge.api('/preferences');
    return Object.entries(originalValues).every(([key,value])=>current[key]===value);
   },original);
  }
  assert.deepEqual(errors,[],`${viewport.width}px Settings browser errors`);
  await context.close();
 }
 console.log('Direct Home Settings accessibility passed: 17 hub-reachable subsections at desktop and phone widths meet WCAG 2.1 A/AA axe checks with no horizontal overflow.');
}finally{await browser.close();}
