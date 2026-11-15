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
  ['dashboard','Overview'],['settings','Settings'],['workflows','Workflows'],['system','System Status']
];
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined});
try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(base+'/web/',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
  await page.waitForFunction(()=>document.querySelector('#devicePill')?.textContent==='Trusted device',{timeout:20000});
  const inventory=[];
  for(const [module,label] of modules){
    await page.evaluate(async name=>window.openModule(name),module);
    await page.locator('#moduleBody').getByText(label,{exact:false}).first().waitFor({timeout:15000});
    assert.equal(await page.locator('#modulePanel').getAttribute('data-surface'),module);
    const surface=page.locator('#moduleBody');
    const controls=await surface.locator('button,[role="button"],a[href],input:not([type="hidden"]),textarea,select').evaluateAll(nodes=>nodes.filter(node=>{
      const style=getComputedStyle(node),rect=node.getBoundingClientRect();
      return style.display!=='none'&&style.visibility!=='hidden'&&rect.width>0&&rect.height>0;
    }).map(node=>{
      const labels=[...(node.labels||[])].map(label=>label.innerText).join(' ');
      const labelledby=(node.getAttribute('aria-labelledby')||'').split(/\s+/).map(id=>document.getElementById(id)?.innerText||'').join(' ');
      const name=node.getAttribute('aria-label')||labelledby||node.innerText||node.textContent||node.getAttribute('title')||labels||node.getAttribute('placeholder')||node.getAttribute('name')||'';
      return {tag:node.tagName.toLowerCase(),role:node.getAttribute('role')||'',type:node.getAttribute('type')||'',name:name.trim().replace(/\s+/g,' '),disabled:Boolean(node.disabled),target:node.getAttribute('data-project-action')||node.getAttribute('data-vos')||node.getAttribute('href')||''};
    }));
    const unlabeled=controls.filter(control=>!control.name);
    const unique=[...new Map(controls.map(control=>[`${control.tag}|${control.role}|${control.name}|${control.target}`,control])).values()];
    inventory.push({module,visibleControls:unique.length,buttons:unique.filter(control=>control.tag==='button'||control.role==='button').length,unlabeled:unlabeled.length,disabled:unique.filter(control=>control.disabled).length});
    assert.equal(unlabeled.length,0,`${module} has visible controls without a discoverable accessible name: ${JSON.stringify(unlabeled.slice(0,12))}`);
  }
  assert.deepEqual(errors,[],'control inventory navigation should not produce browser errors');
  console.log('Direct Home visible control inventory (default route states): '+JSON.stringify(inventory));
}finally{await browser.close();}
