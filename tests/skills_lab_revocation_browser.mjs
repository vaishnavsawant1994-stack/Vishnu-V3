import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const script=await readFile(new URL('../pwa/skills-lab.js',import.meta.url),'utf8');
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||undefined});
try{
 const page=await browser.newPage({viewport:{width:900,height:760}});
 await page.setContent('<!doctype html><html lang="en"><head><title>Skills Lab revocation</title></head><body><main id="moduleBody"></main></body></html>');
 await page.evaluate(()=>{
  window.escapeHtml=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[char]));
  window.confirm=()=>window.confirmResult;
  window.confirmResult=false;
  window.fixture={level:'SIMULATE',actions:[],blueprints:[],can_synthesize:false,execution:'simulation_only',can_execute:false,
   packages:[{id:'pkg-1',status:'verified',package_hash:'sha256-example',evidence:['case:0:simulation:evidence-1'],blueprint:{name:'Read status',description:'Read a safe status.',input_schema:{}}}]};
  window.calls=[];
  window.api=async(path,options={})=>{
   window.calls.push({path,method:options.method||'GET'});
   if(path==='/owner/intelligence-lab/skills')return structuredClone(window.fixture);
   if(path==='/owner/intelligence-lab/skills/pkg-1?confirm=true'&&options.method==='DELETE'){
    window.fixture.packages[0].status='revoked';window.fixture.packages[0].revoked_at=1;return {ok:true,status:'revoked'};
   }
   throw Error('Unexpected Skills Lab request '+path);
  };
 });
 await page.addScriptTag({content:script});
 await page.evaluate(()=>window.vishnuSkillsLab.load());
 const card=page.locator('.sl-card').filter({has:page.getByRole('heading',{name:'Read status',exact:true})});
 await card.locator('details summary').click();
 await card.getByText('case:0:simulation:evidence-1',{exact:true}).waitFor();
 const revoke=card.locator('[data-sl-revoke="pkg-1"]');
 await revoke.waitFor();
 await revoke.click();
 assert.equal(await page.evaluate(()=>window.calls.filter(item=>item.method==='DELETE').length),0,'cancelled confirmation must not revoke the package');
 await card.getByRole('button',{name:'Revoke package'}).waitFor();
 await page.evaluate(()=>window.confirmResult=true);
 await card.getByRole('button',{name:'Revoke package'}).click();
 await page.getByText('revoked · unavailable for execution',{exact:true}).waitFor();
 assert.equal(await page.locator('[data-sl-run="pkg-1"]').count(),0,'revoked packages must not expose simulation controls');
 assert.equal(await page.locator('[data-sl-execute="pkg-1"]').count(),0,'revoked packages must not expose governed execution controls');
 const revokedCard=page.locator('.sl-card').filter({has:page.getByRole('heading',{name:'Read status',exact:true})});
 await revokedCard.locator('details summary').click();
 assert.equal(await revokedCard.getByText('case:0:simulation:evidence-1',{exact:true}).count(),1,'revocation must preserve reviewable evidence');
 assert.equal(await page.evaluate(()=>window.fixture.packages[0].status),'revoked');
 assert.deepEqual(await page.evaluate(()=>window.calls.filter(item=>item.method==='DELETE')),[{path:'/owner/intelligence-lab/skills/pkg-1?confirm=true',method:'DELETE'}]);
 console.log('Skills Lab package revocation UI passed: evidence is visible, cancel is write-free, confirmed revoke removes run controls, and evidence remains.');
}finally{await browser.close();}
