import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const script=await readFile(new URL('../pwa/workspaces-ui.js',import.meta.url),'utf8');
const styles=await readFile(new URL('../pwa/workspaces-ui.css',import.meta.url),'utf8');
const browser=await chromium.launch({headless:true});
try{
 const page=await browser.newPage({viewport:{width:1440,height:1000}});
 await page.setContent('<!doctype html><html><head></head><body><h1 id="moduleTitle"></h1><p id="moduleText"></p><div id="moduleBody"></div></body></html>');
 await page.addStyleTag({content:styles});
 await page.addScriptTag({content:`
  const workspace={id:'ws-1',name:'Main Vishnu',description:'Local product work',workspace_type:'development',status:'active'};
  const projects=[{project:{id:'project-1',name:'Vishnu Core',description:'Core product',status:'active',files:[{id:'file-1',name:'architecture.md',media_type:'text/markdown'}]}},{project:{id:'project-2',name:'Vishnu Labs',goal:'Experiments',status:'paused',files:[]}}];
  window.calls=[];
  window.openModule=async name=>window.calls.push(['module',name]);
  window.openProject=async (id,tab)=>window.calls.push(['project',id,tab]);
  window.vishnuChatBridge={showToast:message=>window.calls.push(['toast',message]),api:async(path,options={})=>{
   if(path.startsWith('/workspaces?'))return {workspaces:[workspace],counts:{all:1,active:1,pinned:0,archived:0,types:{development:1}}};
   if(path==='/workspaces/ws-1/open')return {workspace,projects};
   if(path==='/workspaces/ws-1/studio/views')return {views:[]};
   if(path==='/activities?category=project&limit=200')return {activities:[{id:'a1',action:'Project updated',created_at:'now',payload:{project_id:'project-1',project_name:'Vishnu Core'}},{id:'a2',action:'Other project',created_at:'now',payload:{project_id:'unlinked',project_name:'Other'}}]};
   if(path==='/projects/project-1')return {project:projects[0].project};
   if(path==='/projects/project-2')return {project:projects[1].project};
   throw Error('Unexpected API request '+path);
  }};`});
 await page.addScriptTag({content:script});
 await page.evaluate(()=>window.vishnuRenderWorkspaces());
 await page.locator('[data-workspace-open="ws-1"]').click();
 await page.getByRole('heading',{name:'Main Vishnu'}).waitFor();
 assert.equal(await page.locator('[data-workspace-ask] input').isEnabled(),true,'Overview question input is enabled');
 await page.locator('[data-workspace-3d]').click();
 assert.equal(await page.locator('.ws-spatial-project').count(),2,'spatial view renders actual linked Projects');
 await page.locator('[data-spatial-rotate]').click();
 assert.equal(await page.locator('[data-spatial-world]').evaluate(el=>el.dataset.rotation),'-30','spatial rotation control changes view');
 await page.locator('[data-spatial-open-project="project-1"]').click();
 assert.deepEqual(await page.evaluate(()=>window.calls.slice(-2)),[['module','projects'],['project','project-1','overview']]);
 await page.locator('[data-workspace-assets]').click();
 await page.getByText('architecture.md').waitFor({timeout:3000}).catch(async error=>{console.error(await page.locator('#moduleBody').innerText(),await page.evaluate(()=>window.calls));throw error});
 await page.locator('[data-workspace-open-files="project-1"]').click();
 assert.deepEqual(await page.evaluate(()=>window.calls.slice(-2)),[['module','projects'],['project','project-1','files']]);
 await page.locator('[data-workspace-activity]').click();
 await page.getByText('Project updated').waitFor();
 assert.equal(await page.getByText('Other project').count(),0,'Workspace activity excludes unlinked Project events');
 await page.close();
}finally{await browser.close()}
console.log('Workspace Overview, spatial navigation, linked Project files and scoped audited activity passed.');
