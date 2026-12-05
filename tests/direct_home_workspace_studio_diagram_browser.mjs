import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const base=(process.env.PWA_PREVIEW_URL||'http://127.0.0.1:8771').replace(/\/$/,'');
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined});
try{
  const page=await browser.newPage({viewport:{width:1280,height:900}}),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(base+'/web/',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.querySelector('#devicePill')?.textContent==='Trusted device');
  const project=await page.evaluate(async name=>{
    const response=await fetch('/iphone/api/projects',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({name,goal:'Validate canonical diagram editing in a live Workspace.'})});
    const data=await response.json();if(!response.ok)throw new Error(data.detail?.message||data.detail||`Project setup failed (${response.status})`);return data.project;
  },'Diagram workspace '+Date.now());
  const workspace=await page.evaluate(async name=>{
    const response=await fetch('/iphone/api/os/workspaces',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({name,description:'Focused Studio diagram validation.',template_id:'blank',enabled_modules:['projects','work','files','knowledge','conversations','products','activity'],request_id:crypto.randomUUID()})});
    const data=await response.json();if(!response.ok)throw new Error(data.detail?.message||data.detail||`Workspace setup failed (${response.status})`);return data.workspace;
  },'Diagram Studio '+Date.now());
  const link=await page.evaluate(async ({workspaceId,projectId})=>{
    const response=await fetch('/iphone/api/os/workspaces/'+encodeURIComponent(workspaceId)+'/links',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({kind:'project',resource_id:projectId})});
    const data=await response.json();if(!response.ok)throw new Error(data.detail?.message||data.detail||`Project link failed (${response.status})`);return data;
  },{workspaceId:workspace.id,projectId:project.id});
  assert.ok(link,'the canonical Project should link to the Workspace');
  await page.evaluate(id=>window.vishnuOsWorkspaces.openWorkspace(id,'studio'),workspace.id);
  await page.locator('#vishnuOs1620 .vos-studio-toolbar').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="new-diagram"]').click();
  await page.locator('#vosDiagramEditorForm [name="project_id"]').selectOption(project.id);
  await page.locator('#vosDiagramEditorForm [name="title"]').fill('live.diagram.json');
  const graph={schema_version:1,title:'Live map',nodes:[{id:'source',label:'Source',x:180,y:180},{id:'target',label:'Target',x:520,y:180}],edges:[{from:'source',to:'target',label:'feeds'}]};
  await page.locator('#vosDiagramEditorForm [name="content"]').fill(JSON.stringify(graph,null,2));
  const saveResponse=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith('/deliverables'));
  await page.locator('#vosDiagramEditorForm button[type="submit"]').click();
  const saved=await saveResponse;
  assert.equal(saved.status(),201,'diagram should persist as a canonical Project deliverable');
  await page.waitForFunction(()=>!document.querySelector('#vosDiagramEditorForm'));
  const panel=page.locator('#vishnuOs1620 .vos-studio-panel').filter({has:page.locator('[data-vos^="edit-diagram:"]')});
  await panel.locator('.vos-diagram-preview svg').waitFor({timeout:10000});
  assert.match(await panel.innerText(),/Source[\s\S]*Target/,'saved diagram nodes should render in Studio');
  await panel.locator('[data-vos^="edit-diagram:"]').click();
  await page.locator('#vosDiagramEditorForm [name="content"]').waitFor();
  await page.locator('#vosDiagramEditorForm [data-vos-edge="0"]').evaluate(edge=>edge.dispatchEvent(new MouseEvent('click',{bubbles:true})));
  const edgeLabel=page.locator('#vosDiagramEditorForm [data-vos-input="diagram-edge-label"]');
  await edgeLabel.waitFor({state:'visible'});
  assert.equal(await edgeLabel.isEnabled(),true,'selecting a connection should enable its label editor');
  await edgeLabel.fill('verified feeds');
  await page.locator('#vosDiagramEditorForm [data-vos="diagram-apply-edge-label"]').click();
  assert.equal(JSON.parse(await page.locator('#vosDiagramEditorForm [name="content"]').inputValue()).edges[0].label,'verified feeds',
    'connection labels should update the structured diagram source');
  assert.deepEqual(errors,[],'live diagram editing should not produce browser errors');
  console.log('Live Workspace Studio diagram create, render, reopen and edge-label editing passed.');
}finally{await browser.close();}
