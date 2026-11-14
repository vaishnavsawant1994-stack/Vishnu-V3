import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const script=await readFile(new URL('../pwa/global-work-ui.js',import.meta.url),'utf8');
const styles=await readFile(new URL('../pwa/global-work-ui.css',import.meta.url),'utf8');
const browser=await chromium.launch({headless:true});
try{
 for(const viewport of [{width:390,height:844},{width:1440,height:1000}]){
  const page=await browser.newPage({viewport});
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.setContent('<!doctype html><html><head></head><body><div id="moduleBody"></div></body></html>');
  await page.addStyleTag({content:styles});
  await page.addScriptTag({content:`
   window.requests=[];window.failWork=false;window.opened=[];
   window.vishnuChatBridge={api:async(path)=>{window.requests.push(path);if(window.failWork)throw Error('Work service unavailable');return {authority:'read_only_projection',counts:{active:1,waiting_approval:1,blocked:0,ready:1,completed:2},living:{detail:'One WorkOrder is waiting for your approval.'},projects:[{project_id:'p-1',project_name:'Vishnu Core'}],work_orders:[{project_id:'p-1',project_name:'Vishnu Core',title:'Review <script>bad()</script> output',objective:'Inspect governed output',worker_type:'reviewer',status:'WAITING_APPROVAL',ready:false}]}}};
   window.openModule=async name=>window.opened.push(['module',name]);
   window.openProject=async (id,tab)=>window.opened.push(['project',id,tab]);
  `});
  await page.addScriptTag({content:script});
  await page.evaluate(()=>window.vishnuGlobalWork.load());
  await page.getByRole('heading',{name:'Live work'}).waitFor();
  assert.equal(await page.locator('.global-work-order').count(),1);
  assert.equal(await page.locator('.global-work-stat').nth(0).locator('strong').innerText(),'1');
  assert.equal(await page.locator('.global-work-order h2 script').count(),0,'untrusted WorkOrder titles render as text');
  assert.match(await page.locator('.global-work-order h2').innerText(),/<script>bad\(\)<\/script>/);
  await page.getByRole('button',{name:'Open project work'}).click();
  assert.deepEqual(await page.evaluate(()=>window.opened),[['module','projects'],['project','p-1','live']]);
  const layout=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));
  assert.ok(layout.scroll<=layout.width+2,`Live Work overflows at ${viewport.width}px: ${JSON.stringify(layout)}`);
  await page.evaluate(()=>{window.failWork=true;return window.vishnuGlobalWork.load()});
  await page.getByRole('alert').waitFor();
  assert.match(await page.getByRole('alert').innerText(),/Work service unavailable/);
  await page.close();
 }
}finally{await browser.close()}
console.log('Live Work overview renders canonical data safely, opens governed Project work, handles errors, and fits phone/desktop layouts.');
