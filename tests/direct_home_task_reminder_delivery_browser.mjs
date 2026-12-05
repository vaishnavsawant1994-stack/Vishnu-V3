import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
if(!process.env.PWA_PREVIEW_URL)throw new Error('Set PWA_PREVIEW_URL to an isolated loopback Direct Home runtime.');
const base=process.env.PWA_PREVIEW_URL.replace(/\/$/,'');
const hour=Number(new Intl.DateTimeFormat('en',{timeZone:'Asia/Kolkata',hour:'2-digit',hourCycle:'h23'}).formatToParts(new Date()).find(part=>part.type==='hour').value);
if(hour<8){
 console.log('Skipped Direct Home scheduled reminder delivery: task reminders are scheduled from 08:00 Asia/Kolkata.');
}else{
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined});
try{
 const page=await browser.newPage({viewport:{width:1365,height:900},serviceWorkers:'block'});
 const errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.goto(base+'/web/',{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
 await page.waitForFunction(()=>document.querySelector('#devicePill')?.textContent==='Trusted device');

 const original=await page.evaluate(async()=>window.vishnuChatBridge.api('/notifications/preferences'));
 const day=await page.evaluate(()=>{
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(part=>[part.type,part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
 });
 const suffix=Date.now();
 const title=`Reminder delivery ${suffix}`;
 try{
  const created=await page.evaluate(async({title,day})=>{
   const projectResponse=await fetch('/iphone/api/projects',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({name:title,goal:'Verify scheduled task reminder delivery.'})});
   const projectData=await projectResponse.json();
   if(!projectResponse.ok)throw new Error(`Project create failed (${projectResponse.status}): ${JSON.stringify(projectData)}`);
   const project=projectData.project;
   const taskResponse=await fetch(`/iphone/api/projects/${encodeURIComponent(project.id)}/tasks`,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({title,due_date:day,status:'planned'})});
   const taskData=await taskResponse.json();
   if(!taskResponse.ok)throw new Error(`Task create failed (${taskResponse.status}): ${JSON.stringify(taskData)}`);
   return {project,task:taskData.project?.tasks?.find(item=>item.title===title)||taskData.task};
  },{title,day});
  assert.ok(created.project.id,'Project must be created through the canonical Projects API');
  assert.ok(created.task,'Task must be created through the canonical Project task API');

  const enabled={...original.preferences,
   events:{...original.preferences.events,task_reminders:{enabled:true,channels:['in_app']}},
   quiet_hours:{...original.preferences.quiet_hours,enabled:false},
   daily_summary:{...original.preferences.daily_summary,enabled:false},
   weekly_summary:{...original.preferences.weekly_summary,enabled:false},
  };
  const saved=await page.evaluate(async preferences=>window.vishnuChatBridge.api('/notifications/preferences',{method:'PUT',body:JSON.stringify(preferences)}),enabled);
  assert.ok(saved.availability?.supported_events?.includes('task_reminders'),'task reminder provider should be reported available');

  await page.evaluate(()=>window.openModule('settings'));
  await page.locator('#moduleBody .settings-hub').waitFor();
  await page.locator('#moduleBody [data-settings-section="notifications"]').click();
  const reminder=page.locator('.notification-inbox-item').filter({hasText:title});
  await reminder.waitFor({state:'visible',timeout:65000});
  assert.match(await reminder.innerText(),/Task due today/,'due task should arrive in the in-app notification list');
  assert.deepEqual(errors,[],'scheduled task reminder should not raise browser errors');
  console.log('Direct Home task reminder delivery passed: a due canonical Project task appeared in the trusted in-app notification list.');
 }finally{
  await page.evaluate(async preferences=>window.vishnuChatBridge.api('/notifications/preferences',{method:'PUT',body:JSON.stringify(preferences)}),original.preferences);
 }
}finally{await browser.close();}
}
