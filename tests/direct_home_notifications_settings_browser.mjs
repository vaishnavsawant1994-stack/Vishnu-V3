import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const base=(process.env.PWA_PREVIEW_URL||'http://127.0.0.1:8771').replace(/\/$/,'');
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined});
try{
 const page=await browser.newPage({viewport:{width:1440,height:1000}});
 const errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 await page.goto(base+'/web/',{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
 await page.waitForFunction(()=>document.querySelector('#devicePill')?.textContent==='Trusted device',{timeout:20000});
 await page.locator('[data-p207-entry]').first().click();
 await page.getByRole('heading',{name:'Notifications & Alerts'}).waitFor();
 await page.locator('[data-p207-action="settings"]').first().click();
 await page.getByRole('heading',{name:'Notifications',exact:true}).waitFor();
 await page.getByText('Event preferences',{exact:true}).waitFor();
 const securityAlerts=page.locator('[data-notify-master][data-notify-event="security_alerts"]');
 await securityAlerts.waitFor();
 assert.equal(await securityAlerts.isDisabled(),false,'security alerts must be offered when the notification service supports them');
 const securitySettings=await page.evaluate(async()=>window.vishnuChatBridge.api('/notifications/preferences'));
 assert.equal(securitySettings.preferences.events.security_alerts.enabled,true,'security alerts should default to enabled in app');
 assert.ok(securitySettings.availability.supported_events.includes('security_alerts'));
 const productUpdates=page.locator('[data-notify-master][data-notify-event="product_updates"]');
 await productUpdates.waitFor();
 assert.equal(await productUpdates.isDisabled(),false,'release promotions should enable the opt-in Product updates preference');
 assert.ok(securitySettings.availability.supported_events.includes('product_updates'),'release promotion should be a supported notification source');
 const originalProductUpdates=await page.evaluate(async()=>{const result=await window.vishnuChatBridge.api('/notifications/preferences');return result.preferences.events.product_updates});
 await productUpdates.click();
 await page.waitForFunction(async()=>{const result=await window.vishnuChatBridge.api('/notifications/preferences');return result.preferences.events.product_updates.enabled===true});
 const productUpdatePrefs=await page.evaluate(async()=>window.vishnuChatBridge.api('/notifications/preferences'));
 assert.ok(productUpdatePrefs.preferences.events.product_updates.channels.includes('in_app'));
 await page.evaluate(async original=>{const result=await window.vishnuChatBridge.api('/notifications/preferences');result.preferences.events.product_updates=original;await window.vishnuChatBridge.api('/notifications/preferences',{method:'PUT',body:JSON.stringify(result.preferences)})},originalProductUpdates);
 const previewAction=page.locator('.notification-preview-action');
 await previewAction.waitFor();
 assert.equal(await previewAction.innerText(),'Review result');
 assert.equal(await previewAction.evaluate(element=>element.closest('button,[role="button"]')) ,null,
  'the illustrative notification action must not look like an available but disabled control');

 const toggle=page.locator('[data-notify-master]:not([disabled])').first();
 await toggle.waitFor();
 const event=await toggle.getAttribute('data-notify-event');
 const originalEventRule=await page.evaluate(async name=>{
  const result=await window.vishnuChatBridge.api('/notifications/preferences');
  return result.preferences.events[name];
 },event);
 const before=await toggle.getAttribute('aria-checked');
 const expected=before!=='true';
 await toggle.click();
 await page.waitForFunction(({name,value})=>
  document.querySelector(`[data-notify-master][data-notify-event="${name}"]`)?.getAttribute('aria-checked')===String(value),
  {name:event,value:expected});
 await page.waitForFunction(()=>{
  const status=document.querySelector('#notificationsSaveStatus');
  return status?.textContent.includes('Changes save automatically.')||status?.getAttribute('role')==='alert';
 });
 const saveMessage=await page.locator('#notificationsSaveStatus').innerText();
 assert.match(saveMessage,/Changes save automatically\./,`preference save failed: ${saveMessage}`);
 const stored=await page.evaluate(async()=>window.vishnuChatBridge.api('/notifications/preferences'));
 assert.equal(stored.preferences.events[event].enabled,expected,'notification preference should persist in the local trusted-device store');

 await page.locator('#referenceDesktopSidebar [data-app-module="settings"]').click();
 await page.locator('#moduleBody .settings-hub').waitFor();
 await page.locator('#moduleBody [data-settings-section="notifications"]').click();
 await page.getByText('Event preferences',{exact:true}).waitFor();
 assert.equal(await page.locator(`[data-notify-master][data-notify-event="${event}"]`).getAttribute('aria-checked'),String(expected),
  'reopening Notification Settings should show the persisted preference');
 await page.locator(`[data-notify-master][data-notify-event="${event}"]`).click();
 await page.waitForFunction(({name,value})=>
  document.querySelector(`[data-notify-master][data-notify-event="${name}"]`)?.getAttribute('aria-checked')===String(value),
  {name:event,value:before==='true'});
 await page.waitForFunction(()=>document.querySelector('#notificationsSaveStatus')?.textContent.includes('Changes save automatically.'));
 const restored=await page.evaluate(async()=>window.vishnuChatBridge.api('/notifications/preferences'));
 assert.equal(restored.preferences.events[event].enabled,before==='true','test should restore the original preference after proving the write');
 await page.evaluate(async({name,rule})=>{
  const result=await window.vishnuChatBridge.api('/notifications/preferences');
  result.preferences.events[name]=rule;
  await window.vishnuChatBridge.api('/notifications/preferences',{method:'PUT',body:JSON.stringify(result.preferences)});
 },{name:event,rule:originalEventRule});

 const originalTaskReminder=await page.evaluate(async()=>{
  const result=await window.vishnuChatBridge.api('/notifications/preferences');
  return result.preferences.events.task_reminders;
 });
 try{
  const taskReminder=page.locator('[data-notify-master][data-notify-event="task_reminders"]');
  await taskReminder.waitFor();
  assert.equal(await taskReminder.isDisabled(),false,'Task reminders should be enabled when the local task provider is connected');
  await taskReminder.click();
  await page.waitForFunction(async()=>{
   const result=await window.vishnuChatBridge.api('/notifications/preferences');
   return result.preferences.events.task_reminders.enabled===true;
  });
  const enabledTaskReminder=await page.evaluate(async()=>{
   const result=await window.vishnuChatBridge.api('/notifications/preferences');
   return result.preferences.events.task_reminders;
  });
  assert.ok(enabledTaskReminder.channels.includes('in_app'),'enabling reminders should select an available delivery channel');
 }finally{
  await page.evaluate(async original=>{
   const result=await window.vishnuChatBridge.api('/notifications/preferences');
   result.preferences.events.task_reminders=original;
   await window.vishnuChatBridge.api('/notifications/preferences',{method:'PUT',body:JSON.stringify(result.preferences)});
  },originalTaskReminder);
 }
 assert.deepEqual(errors,[],errors.join('\n'));
 console.log('Direct Home Notifications settings passed: trusted Home entry, inbox navigation, preference save and reload persistence.');
}finally{await browser.close()}
