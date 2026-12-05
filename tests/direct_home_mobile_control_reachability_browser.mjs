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
async function scanControls(scope){
  return scope.evaluate(async root=>{
    const visible=node=>{const style=getComputedStyle(node),rect=node.getBoundingClientRect(),closedSidebar=node.closest('.aw-sidebar')&&!document.body.classList.contains('sidebar-open'),closedDisclosure=node.closest('details:not([open])');return !closedSidebar&&!closedDisclosure&&style.display!=='none'&&style.visibility!=='hidden'&&rect.width>0&&rect.height>0};
    const nodes=[...root.querySelectorAll('button,[role="button"],a[href]')].filter(visible),blocked=[];let tested=0,enabledControls=0,disabledControls=0;
    for(const node of nodes){
      if(!node.isConnected)continue;
      node.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      let rect=node.getBoundingClientRect();
      if(rect.bottom<=0||rect.top>=innerHeight||rect.right<=0||rect.left>=innerWidth){node.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));rect=node.getBoundingClientRect()}
      if(rect.top<0||rect.bottom>innerHeight){let ancestor=node.parentElement;while(ancestor&&ancestor!==document.body){const style=getComputedStyle(ancestor);if(/auto|scroll/.test(style.overflowY)&&ancestor.scrollHeight>ancestor.clientHeight)break;ancestor=ancestor.parentElement}const scroller=ancestor&&ancestor!==document.body?ancestor:document.scrollingElement;scroller.scrollTop+=rect.top<0?rect.top-8:rect.bottom-innerHeight+8;await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));rect=node.getBoundingClientRect()}
      if(!node.isConnected||rect.width<=0||rect.height<=0)continue;tested++;
      if(node.matches(':disabled')||node.getAttribute('aria-disabled')==='true')disabledControls++;else enabledControls++;
      const x=rect.left+rect.width/2,y=rect.top+rect.height/2;
      const top=x>=0&&y>=0&&x<innerWidth&&y<innerHeight?document.elementFromPoint(x,y):null;
      if(!top||!(top===node||node.contains(top)))blocked.push({name:(node.getAttribute('aria-label')||node.innerText||node.getAttribute('title')||'Unnamed control').trim().replace(/\s+/g,' ').slice(0,100),target:node.outerHTML.slice(0,160),rect:{top:rect.top,bottom:rect.bottom,left:rect.left,right:rect.right},coveredBy:top?.outerHTML.slice(0,160)||'outside viewport'});
    }
    return {testedControls:tested,enabledControls,disabledControls,skippedControls:nodes.length-tested,blocked};
  });
}
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined});
try{
  const page=await browser.newPage({viewport:{width:390,height:844}}),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(`${base}/web/`,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
  await page.waitForFunction(()=>document.querySelector('#devicePill')?.textContent==='Trusted device',{timeout:20000});
  const report=[];
  for(const [module,label] of modules){
    await page.evaluate(async name=>window.openModule(name),module);
    await page.waitForFunction(name=>document.querySelector('#modulePanel')?.dataset.surface===name,module,{timeout:15000});
    await page.waitForFunction(()=>{const text=document.querySelector('#moduleBody')?.innerText?.trim()||'';return text.length>40&&!/^Loading…?\s*$/.test(text)},{timeout:15000});
    const scope=page.locator(module==='labs'?'#vishnuOs1620':'#moduleBody');
    const result=await scanControls(scope);
    report.push({module,...result});
  }
  await page.goto(`${base}/iphone/agents.html`,{waitUntil:'domcontentloaded'});
  await page.locator('#agentsApp').getByText('Agents',{exact:false}).first().waitFor({timeout:20000});
  await page.locator('#agentList .aw-agent-card').first().waitFor({state:'visible',timeout:20000});
  await page.waitForFunction(()=>{const count=document.querySelector('#allAgentCount')?.textContent?.trim(),list=document.querySelector('#agentList');return !!count&&count!=='—'&&!!list&&!list.querySelector('.aw-loading')},{timeout:20000});
  report.push({module:'standalone-agents',...await scanControls(page.locator('#agentsApp'))});
  await page.locator('#menuButton').click();
  await page.locator('body.sidebar-open').waitFor();
  await page.waitForFunction(() => document.querySelector('.aw-sidebar')?.getBoundingClientRect().left >= -1,
    null, { timeout: 2000 });
  report.push({module:'standalone-agents-navigation',...await scanControls(page.locator('.aw-sidebar'))});
  await page.locator('#closeMenuButton').click();
  assert.equal(await page.locator('body').evaluate(node=>node.classList.contains('sidebar-open')),false,'The visible drawer close control should close Agent navigation.');
  assert.equal(await page.locator('#menuButton').getAttribute('aria-expanded'),'false','The mobile menu state should be announced after closing.');
  await page.locator('#menuButton').click();
  assert.equal(await page.locator('body').evaluate(node=>node.classList.contains('sidebar-open')),true,'The mobile menu toggle should reopen Agent navigation.');
  assert.equal(await page.locator('#menuButton').getAttribute('aria-expanded'),'true','The mobile menu state should be announced after opening.');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('body').evaluate(node=>node.classList.contains('sidebar-open')),false,'Escape should dismiss Agent navigation.');
  await page.goto(`${base}/iphone/our-products.html`,{waitUntil:'domcontentloaded'});
  await page.locator('.main').getByText('Our Products',{exact:false}).first().waitFor({timeout:20000});
  report.push({module:'standalone-products',...await scanControls(page.locator('.main'))});
  await page.goto(`${base}/web/`,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
  await page.waitForFunction(()=>document.querySelector('#devicePill')?.textContent==='Trusted device',{timeout:20000});
  await page.evaluate(()=>window.vishnuOpenSkillsLab());
  await page.getByRole('heading',{name:'Skills Lab',exact:true}).waitFor();
  await page.locator('#moduleBody [data-sl-manual-draft]').waitFor({state:'visible',timeout:20000});
  report.push({module:'skills-lab',...await scanControls(page.locator('#moduleBody'))});
  console.log('Mobile primary and standalone module reachability:',JSON.stringify(report));
  assert.deepEqual(errors,[],'Mobile control scan navigation should not raise browser errors');
  assert.ok(report.every(item=>item.testedControls>0),`A primary module rendered no scannable controls: ${JSON.stringify(report.filter(item=>item.testedControls===0))}`);
  assert.ok(report.every(item=>item.enabledControls+item.disabledControls===item.testedControls),`Each reachability count must refer only to controls actually inspected: ${JSON.stringify(report)}`);
  const skillsLab=report.find(item=>item.module==='skills-lab');
  assert.ok(skillsLab?.testedControls>=3,'Loaded Skills Lab must render refresh, model draft and manual draft controls, including disabled controls in the visual reachability count.');
  assert.ok(skillsLab?.disabledControls>=1,'Skills Lab must show model synthesis as unavailable when no local model is configured, rather than presenting a working-looking dead control.');
  assert.ok(report.every(item=>item.blocked.length===0),`Some visible controls are blocked on phone width: ${JSON.stringify(report.filter(item=>item.blocked.length))}`);
  const total=report.reduce((sum,item)=>sum+item.testedControls,0);
  console.log(`Mobile control tap reachability passed (${total} controls across ${report.length} surfaces).`);
}finally{await browser.close();}
