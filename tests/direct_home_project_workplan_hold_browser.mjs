import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const base=(process.env.PWA_PREVIEW_URL||'http://127.0.0.1:8789').replace(/\/$/,'');
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined});
try{
  const page=await browser.newPage({viewport:{width:1365,height:900},serviceWorkers:'block'});
  const errors=[];const externalRequests=[];const projectRequests=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',request=>{if(request.url().includes('/projects/'))projectRequests.push({method:request.method(),url:request.url()})});
  page.on('request',request=>{const url=new URL(request.url());if(url.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(url.hostname))return;if(url.protocol==='https:'&&url.hostname==='accounts.google.com'&&url.pathname==='/gsi/client')return;if(url.protocol!=='data:')externalRequests.push(url.origin+url.pathname)});
  await page.route('**/*',async route=>{const url=new URL(route.request().url());if(url.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(url.hostname))return route.continue();if(url.protocol==='https:'&&url.hostname==='accounts.google.com'&&url.pathname==='/gsi/client')return route.fulfill({status:200,contentType:'application/javascript',body:''});return route.abort()});
  await page.route(/\/web\/api\/projects\/[^/]+\/work\/plan$/,route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({created:false,goal_id:'test-goal',work_plan:{summary:'Dependency graph failed structural review.',work_orders:[]},review:{status:'hold',blockers:['The WorkOrder dependency graph contains a cycle.'],warnings:['No work was scheduled.'],score:0},authority:'planning_only'})}));
  await page.goto(`${base}/web/`,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
  await page.waitForFunction(()=>document.querySelector('#devicePill')?.textContent==='Trusted device');
  const name='Held WorkPlan review '+Date.now();
  const project=await page.evaluate(async name=>{const r=await fetch('/iphone/api/projects',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,goal:'Verify safe display of a held work plan.'})});const data=await r.json();if(!r.ok)throw Error(JSON.stringify(data));return data.project},name);
  await page.evaluate(async id=>{await window.openModule('projects');await window.openProject(id,'plan')},project.id);
  const generate=page.locator('#projectTabContent [data-cw-generate]');await generate.waitFor();
  const responsePromise=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith(`/web/api/projects/${project.id}/work/plan`),{timeout:10000});
  await generate.click();let response;try{response=await responsePromise}catch(error){console.error('Held-plan request diagnostic:',JSON.stringify({projectRequests,body:(await page.locator('#projectTabContent').innerText()).slice(0,1500)}));throw error}assert.equal(response.status(),200);
  await page.getByRole('heading',{name:'Work plan on hold'}).waitFor();
  await page.getByText('The WorkOrder dependency graph contains a cycle.',{exact:true}).waitFor();
  await page.getByText('No work was scheduled.',{exact:true}).waitFor();
  await page.locator('#projectTabContent [data-cw-generate]').getByText('Try plan again').waitFor();
  assert.equal(await page.locator('#projectTabContent [data-cw-execute]').count(),0,'a held plan must expose no execution control');
  const snapshot=await page.evaluate(async id=>{const r=await fetch(`/iphone/api/projects/${id}/work`,{credentials:'same-origin'});return r.json()},project.id);
  assert.equal(snapshot.state,'not_planned','a held candidate must not become authoritative P10 work');
  assert.equal(snapshot.p10_plan,null);
  assert.deepEqual(errors,[],'held-plan feedback should not raise browser errors');
  assert.deepEqual(externalRequests,[],'held-plan review should not call external browser services');
  console.log('Direct Home held Project WorkPlan passed: structural blockers are visible, retry is available, and no task or execution control is created.');
}finally{await browser.close()}
