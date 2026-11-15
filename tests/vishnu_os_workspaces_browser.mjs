/* Vishnu OS Workspace browser smoke at phone/tablet/desktop widths.
 * Isolated fake transport verifies UI wiring, not live owner/device authentication.
 */
import assert from 'node:assert/strict';
import {readFile,mkdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const root=new URL('../',import.meta.url);
const css=await readFile(new URL('pwa/vishnu-os-workspaces.css',root),'utf8');
const js=await readFile(new URL('pwa/vishnu-os-workspaces.js',root),'utf8');
const outputDir=process.env.VISHNU_OS_SCREENSHOT_DIR;
if(outputDir)await mkdir(outputDir,{recursive:true});
const browser=await chromium.launch({headless:true});
try{
 for(const viewport of [{width:390,height:844},{width:820,height:1024},{width:1440,height:900}]){
  const page=await browser.newPage({viewport});
  await page.setContent('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body></body></html>');
  await page.addStyleTag({content:css});
  await page.evaluate(()=>{
   const secondProject={id:'project-2',name:'Private Project',description:'Second linked Project',status:'active',task_count:1,done_count:0,
    tasks:[{id:'task-2',title:'Prepare release notes',status:'planned',priority:'medium',owner:'owner'}],milestones:[],files:[],activity:[]};
   window.osFixture={
    rows:[],views:{},calls:[],
    project:{id:'project-1',name:'Patient CRM',description:'Verified Project',status:'active',task_count:3,done_count:1,
     tasks:[{id:'task-1',title:'Review the implementation plan',status:'in_progress',priority:'high',owner:'vishnu',due_date:'2026-12-01'}],
     milestones:[{id:'milestone-1',title:'Core plan',status:'active',target_date:'2026-12-10'}],
     files:[{id:'file-1',title:'Implementation plan.md',kind:'text/markdown'}],activity:[
      {id:'event-1',project_id:'project-1',project_name:'Patient CRM',action:'created task',target_type:'task',detail:'Review the launch plan',actor:'owner',created_at:'2026-11-15T10:00:00Z'},
      {id:'event-unrelated',project_id:'project-2',project_name:'Private Project',action:'unrelated event',target_type:'task',detail:'Must not appear',actor:'owner',created_at:'2026-11-15T11:00:00Z'}]},
    projects:[],secondProject,
    knowledge:[{id:'knowledge-1',title:'Architecture Notes',filename:'architecture.md',media_type:'text/markdown',access_class:'owner'}]
   };
   window.openProject=(id,section)=>{window.osFixture.openedProject={id,section};};
   window.openKnowledgeDetail=async id=>{window.osFixture.openedKnowledge=id;};
   window.openKnowledgeNoteEditor=async (_note,options)=>{
    const saved={id:'workspace-note-1',title:'Created in Workspace',filename:'created-in-workspace.md',media_type:'text/markdown',access_class:'owner'};
    window.osFixture.knowledge.push(saved);await options.onSaved(saved);
   };
   window.vishnuHistoryBridge={navigate(name){window.osFixture.destination=name;}};
   window.vishnuChatBridge={
    openModule(name){window.osFixture.destination=name;},
    setDraft(value){window.osFixture.draft=value;},
    api:async function(path,options={}){
     const f=window.osFixture,method=options.method||'GET',body=options.body?JSON.parse(options.body):{};
     f.calls.push({path,method});
     if(path==='/work/summary')return {work_orders:[],authority:'read_only_projection'};
     if(path==='/work/attention')return {items:[],counts:{total:0},authority:'read_only_projection'};
     if(path==='/projects')return {projects:[f.project,f.secondProject]};
     if(path.startsWith('/agents/projects/')&&path.endsWith('/team')){const id=path.split('/')[3];return {project_id:id,members:id==='project-1'?[{project_id:id,instance_id:'instance-1',role:'coding',is_manager:false,state:'working',current_work_order_id:'work-1'}]:[]};}
     if(!path.startsWith('/os/workspaces'))throw Error('Unexpected API '+path);
     const suffix=path.slice('/os/workspaces'.length);
     if(suffix==='/commands/recent'&&method==='GET')return {commands:f.recents||[]};
     if(suffix==='/commands/recent'&&method==='POST'){
      f.recents||=[];
      const key=body.command_id+'|'+(body.target_id||'');
      f.recents=f.recents.filter(item=>item.command_id+'|'+(item.target_id||'')!==key);
      f.recents.unshift({...body,used_at:new Date().toISOString(),workspace_name:body.target_id?f.rows.find(row=>row.id===body.target_id)?.name:null});
      return {commands:f.recents};
     }
     if(suffix==='/resources/knowledge'&&method==='GET')return {documents:f.knowledge};
     const expanded=w=>({...w,linked_counts:{project:w.links.length,work:0,agent:0,file:0,knowledge:0,product:0,artifact:0,conversation:0}});
     if(suffix===''&&method==='GET')return {workspaces:f.rows.map(w=>({...expanded(w),searchable_projects:[f.project,f.secondProject].filter(p=>w.links.some(l=>l.resource_id===p.id)).map(p=>({id:p.id,name:p.name,description:p.description,goal:'Verified goal'}))})),templates:['blank','3d']};
     if(suffix===''&&method==='POST'){
      let w=f.rows.find(x=>x.request_id===body.request_id);
      if(!w){w={id:'space-'+(f.rows.length+1),name:body.name,description:body.description,template_id:body.template_id,
       enabled_modules:body.enabled_modules||[],request_id:body.request_id,status:'active',pinned:false,links:[]};f.rows.push(w);}
      return {workspace:expanded(w)};
     }
     const match=suffix.match(/^\/([^/]+)(.*)$/);
     if(!match)throw Error('Unknown Workspace route '+suffix);
     const w=f.rows.find(x=>x.id===match[1]);
     if(!w)throw Error('Workspace not found '+match[1]);
     const tail=match[2];
     const route=tail.split('?')[0];
     if(route==='/files'&&method==='GET')return {files:w.links.some(l=>l.kind==='project'&&l.resource_id==='project-1')?f.project.files.map(file=>({...file,project_id:'project-1',project_name:f.project.name,directly_linked:w.links.some(l=>l.kind==='file'&&l.resource_id===file.id)})):[]};
     if(tail==='/cover'&&method==='PUT'){w.cover=body.media_type==='image/png'?'.png':'.jpeg';return {workspace:expanded(w)};}
     if(tail==='/cover'&&method==='DELETE'){w.cover='';return {workspace:expanded(w)};}
     if(tail==='/summary'&&method==='GET')return {workspace:expanded(w),
      projects:[f.project,f.secondProject].filter(p=>w.links.some(l=>l.resource_id===p.id))};
     if(route==='/activity'&&method==='GET')return {activities:f.project.activity.filter(item=>w.links.some(l=>l.kind==='project'&&l.resource_id===item.project_id))};
     if(tail==='/knowledge'&&method==='GET')return {documents:f.knowledge.filter(d=>w.links.some(l=>l.kind==='knowledge'&&l.resource_id===d.id))};
     if(tail==='/links'&&method==='POST'){w.links.push(body);return {workspace:expanded(w)};}
     if(tail.startsWith('/links/file/')&&method==='DELETE'){const id=tail.slice('/links/file/'.length);w.links=w.links.filter(l=>l.kind!=='file'||l.resource_id!==id);return {workspace:expanded(w)};}
     if(tail.startsWith('/links/knowledge/')&&method==='DELETE'){const id=tail.slice('/links/knowledge/'.length);w.links=w.links.filter(l=>l.kind!=='knowledge'||l.resource_id!==id);return {workspace:expanded(w)};}
     if(tail==='/studio/views'&&method==='GET')return {views:f.views[w.id]||[]};
     if(tail==='/studio/views'&&method==='POST'){
      const view={id:'view-1',name:body.name,layout:body.layout};
      (f.views[w.id]||=[]).unshift(view);return {view};
     }
     if(tail.startsWith('/studio/views/')&&method==='PUT'){
      const view=f.views[w.id].find(v=>v.id===tail.split('/').pop());
      Object.assign(view,body);return {view};
     }
     if(tail===''&&method==='PATCH'){Object.assign(w,body);return {workspace:expanded(w)};}
     throw Error('Unexpected API '+path+' '+method);
    }
   };
  });
  await page.addScriptTag({content:js});
  await page.evaluate(()=>window.vishnuOsWorkspaces.open());
  await page.locator('#vishnuOs1620 h1').getByText('Workspaces').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="create"]').first().click();
  await page.locator('#vishnuOs1620 h1').getByText('Create a Workspace').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="template:3d"]').click();
  if(outputDir)await page.screenshot({path:outputDir+'/screen18-create-'+viewport.width+'.png',fullPage:false});
  await page.locator('#vosWorkspaceForm [name="name"]').fill('Vishnu Character');
  await page.locator('#vosWorkspaceForm [name="description"]').fill('Sources and revisions');
  await page.locator('#vosWorkspaceForm [data-vos-cover="pending"]').setInputFiles({
   name:'character.png',mimeType:'image/png',buffer:Buffer.from('test-cover-image')
  });
  await page.locator('#vosWorkspaceForm button[type="submit"]').click();
  await page.locator('#vishnuOs1620 h1').getByText('Vishnu Character').waitFor();
  const created=await page.evaluate(()=>window.osFixture.rows[0]);
  assert.equal(created.template_id,'3d');
  assert.equal(created.description,'Sources and revisions');
  assert.equal(created.cover,'.png');
  assert.deepEqual(created.enabled_modules,['studio','projects','files','knowledge','activity']);
  if(outputDir)await page.screenshot({path:outputDir+'/screen19-overview-'+viewport.width+'.png',fullPage:false});
  assert.equal(await page.locator('#vishnuOs1620 .vos-tabs [data-vos="agents"]').count(),0,'the 3D template initially hides its unselected Agents section');
  await page.locator('#vishnuOs1620 .vos-tabs [data-vos="settings"]').click();
  await page.locator('#vishnuOs1620 [data-vos-module-setting="agents"]').check();
  await page.locator('#vosWorkspaceModulesForm button[type="submit"]').click();
  await page.waitForFunction(()=>window.osFixture.rows[0].enabled_modules.includes('agents'));
  await page.locator('#vishnuOs1620 .vos-tabs [data-vos="agents"]').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="workspace-list"]').click();
  await page.locator('#vishnuOs1620 [data-vos="open:space-1"]').first().click();
  await page.locator('#vishnuOs1620 .vos-tabs [data-vos="agents"]').waitFor();
  await page.locator('#vishnuOs1620 .vos-tabs [data-vos="overview"]').click();
  await page.locator('#vishnuOs1620 [data-vos="link-project"]').click();
  await page.locator('#vosLinkProjectTitle').waitFor();
  assert.equal(await page.evaluate(()=>window.osFixture.rows[0].links.length),0,'Opening the chooser must not link a Project');
  await page.locator('#vishnuOs1620 [data-vos="link-project-id:project-1"]').click();
  await page.locator('#vishnuOs1620').getByText('Patient CRM').waitFor();
  await page.locator('#vishnuOs1620 .vos-tabs [data-vos="activity"]').click();
  await page.locator('#vishnuOs1620').getByText('Review the launch plan').waitFor();
  assert.equal(await page.locator('#vishnuOs1620').getByText('Must not appear').count(),0,'Workspace activity must exclude unlinked Project events');
  await page.locator('#vishnuOs1620 .vos-tabs [data-vos="knowledge"]').click();
  await page.locator('#vishnuOs1620').getByText('No Knowledge documents are linked to this Workspace yet.').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="new-knowledge-note"]').click();
  await page.locator('#vishnuOs1620 [data-vos="open-knowledge:workspace-note-1"]').waitFor();
  assert.equal(await page.evaluate(()=>window.osFixture.rows[0].links.some(link=>link.kind==='knowledge'&&link.resource_id==='workspace-note-1')),true,
   'saving a new canonical note from Workspace should link its returned resource ID');
  await page.locator('#vishnuOs1620 [data-vos="unlink-knowledge:workspace-note-1"]').click();
  await page.locator('#vishnuOs1620').getByText('No Knowledge documents are linked to this Workspace yet.').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="link-knowledge"]').click();
  await page.locator('#vosKnowledgeTitle').waitFor();
  await page.locator('#vishnuOs1620 [data-vos-input="knowledge-search"]').fill('architecture');
  await page.locator('#vishnuOs1620 [data-vos="link-knowledge-id:knowledge-1"]').click();
  await page.locator('#vishnuOs1620').getByText('Architecture Notes').waitFor();
  assert.equal(await page.evaluate(()=>window.osFixture.rows[0].links.some(link=>link.kind==='knowledge'&&link.resource_id==='knowledge-1')),true);
  await page.locator('#vishnuOs1620 [data-vos="open-knowledge:knowledge-1"]').click();
  assert.equal(await page.evaluate(()=>window.osFixture.destination),'knowledge','opening a linked item should enter the canonical Knowledge module');
  assert.equal(await page.evaluate(()=>window.osFixture.openedKnowledge),'knowledge-1','the canonical Knowledge detail/editor should open the linked record ID');
  await page.evaluate(()=>window.vishnuOsWorkspaces.openWorkspace('space-1','knowledge'));
  await page.locator('#vishnuOs1620').getByText('Architecture Notes').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="unlink-knowledge:knowledge-1"]').click();
  await page.locator('#vishnuOs1620').getByText('No Knowledge documents are linked to this Workspace yet.').waitFor();
  assert.equal(await page.evaluate(()=>window.osFixture.knowledge.length),2,'unlinking must preserve both canonical Knowledge records');
  assert.deepEqual(await page.evaluate(()=>window.osFixture.knowledge.map(item=>item.id)),['knowledge-1','workspace-note-1']);
  await page.locator('#vishnuOs1620 [data-vos="workspace-list"]').click();
  await page.locator('#vishnuOs1620 [data-vos-input="workspace-search"]').fill('Patient CRM');
  await page.locator('#vishnuOs1620 .vos-workspace-card').getByText('Vishnu Character').waitFor();
  await page.locator('#vishnuOs1620 [data-vos-cover="workspace:space-1"]').setInputFiles({
   name:'replacement.jpg',mimeType:'image/jpeg',buffer:Buffer.from('replacement-cover-image')
  });
  await page.waitForFunction(()=>window.osFixture.rows[0].cover==='.jpeg');
  await page.locator('#vishnuOs1620 [data-vos="clear-cover:space-1"]').first().click();
  await page.waitForFunction(()=>window.osFixture.rows[0].cover==='');
  await page.locator('#vishnuOs1620 [data-vos="open:space-1"]').first().click();
  await page.locator('#vishnuOs1620 .vos-tabs [data-vos="overview"]').click();
  await page.locator('#vishnuOs1620 [data-vos="link-project"]').click();
  await page.locator('#vosLinkProjectTitle').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="link-project-id:project-2"]').click();
  await page.locator('#vishnuOs1620 .vos-tabs [data-vos="knowledge"]').click();
  await page.locator('#vishnuOs1620 [data-vos="link-knowledge"]').click();
  await page.locator('#vosKnowledgeTitle').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="link-knowledge-id:knowledge-1"]').click();
  await page.locator('#vishnuOs1620 [data-vos="studio"]').first().click();
  await page.locator('#vishnuOs1620').getByText('Open panels (0)').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="add-panel"]').click();
  await page.locator('#vishnuOs1620 .vos-studio-panel').getByText('Patient CRM').waitFor();
  await page.locator('#vishnuOs1620 .vos-studio-panel').getByText('Review the implementation plan').waitFor();
  await page.locator('#vishnuOs1620 .vos-studio-panel').getByText('Implementation plan.md').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="add-panel"]').click();
  await page.locator('#vishnuOs1620 .vos-studio-panel').getByText('Prepare release notes').waitFor();
  await page.evaluate(()=>{
   const panels=document.querySelectorAll('#vishnuOs1620 .vos-studio-panel'),transfer=new DataTransfer();
   panels[0].dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:transfer}));
   panels[1].dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:transfer}));
   panels[1].dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer}));
   panels[0].dispatchEvent(new DragEvent('dragend',{bubbles:true,dataTransfer:transfer}));
  });
  assert.deepEqual(await page.locator('#vishnuOs1620 .vos-studio-panel header strong').allTextContents(),
   ['Private Project','Patient CRM'],'dragging one panel onto another should reorder the live Studio layout');
  await page.locator('#vishnuOs1620 [data-vos="add-knowledge-panel"]').click();
  const knowledgePanel=page.locator('#vishnuOs1620 .vos-studio-panel').filter({hasText:'Architecture Notes'});
  await knowledgePanel.getByRole('button',{name:'Open in Knowledge'}).waitFor();
  assert.equal(await knowledgePanel.getByText('Architecture Notes').count(),1);
  const studioGeometry=await page.evaluate(()=>({width:innerWidth,scrollWidth:document.documentElement.scrollWidth}));
  assert.ok(studioGeometry.scrollWidth<=studioGeometry.width+2,`Studio panels overflow at ${viewport.width}px: ${JSON.stringify(studioGeometry)}`);
  await page.locator('#vishnuOs1620 [data-vos="save-view"]').click();
  await page.waitForFunction(()=>window.osFixture.views['space-1']?.length===1);
  assert.deepEqual(await page.evaluate(()=>window.osFixture.views['space-1'][0].layout.panels.map(panel=>panel.resource_id)),
   ['project-2','project-1','knowledge-1'],'saving the Studio view should persist reordered Project and Knowledge references');
  await page.locator('#vishnuOs1620 [data-vos="project-plan:project-1"]').click();
  assert.deepEqual(await page.evaluate(()=>window.osFixture.openedProject),{id:'project-1',section:'plan'});
  await page.evaluate(()=>window.vishnuOsWorkspaces.openWorkspace('space-1','studio'));
  await page.locator('#vishnuOs1620 .vos-studio-panel').getByText('Review the implementation plan').waitFor();
  assert.deepEqual(await page.locator('#vishnuOs1620 .vos-studio-panel header strong').allTextContents(),
   ['Private Project','Patient CRM','Architecture Notes'],'reopening Studio should restore the saved Project and Knowledge panels');
  if(outputDir)await page.screenshot({path:outputDir+'/screen20-studio-'+viewport.width+'.png',fullPage:false});
  await page.locator('#vishnuOs1620 [data-vos="agents"]').click();
  await page.locator('#vishnuOs1620').getByText('coding', {exact:true}).waitFor();
  await page.locator('#vishnuOs1620').getByText('work-1').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="external:agents"]').click();
  assert.equal(await page.evaluate(()=>window.osFixture.destination),'agents');
  await page.evaluate(()=>window.vishnuOsWorkspaces.openWorkspace('space-1','overview'));
  await page.locator('#vishnuOs1620').getByText('Patient CRM').waitFor();
  await page.locator('#vishnuOs1620 .vos-tabs [data-vos="files"]').click();
  await page.locator('#vishnuOs1620').getByText('Implementation plan.md').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="link-file:file-1"]').click();
  await page.locator('#vishnuOs1620 [data-vos="unlink-file:file-1"]').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="unlink-file:file-1"]').click();
  await page.locator('#vishnuOs1620 [data-vos="link-file:file-1"]').waitFor();
  assert.deepEqual(await page.evaluate(()=>window.osFixture.project.files.map(file=>file.id)),['file-1']);
  await page.locator('#vishnuOs1620 [data-vos="file-project:project-1"]').click();
  assert.deepEqual(await page.evaluate(()=>window.osFixture.openedProject),{id:'project-1',section:'files'});
  await page.evaluate(()=>window.vishnuOsWorkspaces.open());
  await page.locator('#vishnuOs1620 h1').getByText('Workspaces').waitFor();
  await page.evaluate(()=>window.vishnuOsWorkspaces.command());
  await page.locator('#vosCommandTitle').waitFor();
  if(outputDir)await page.screenshot({path:outputDir+'/screen16-command-'+viewport.width+'.png',fullPage:false});
  await page.locator('#vishnuOs1620 [data-vos-input="command"]').fill('please take me to the projects area');
  await page.locator('#vishnuOs1620 .vos-command-panel').getByText('Suggested actions').waitFor();
  await page.locator('#vishnuOs1620 .vos-command-panel [data-vos="external:projects"]').first().click();
  await page.waitForFunction(()=>window.osFixture.destination==='projects');
  await page.evaluate(()=>window.vishnuOsWorkspaces.command());
  await page.locator('#vishnuOs1620 [data-vos-input="command"]').fill('Workspaces');
  assert.ok((await page.locator('#vishnuOs1620 .vos-command-panel .vos-list-row').count())>0);
  await page.locator('#vishnuOs1620 .vos-command-panel [data-vos="nav:workspaces"]').first().click();
  await page.waitForFunction(()=>window.osFixture.recents?.[0]?.command_id==='workspaces');
  await page.evaluate(()=>window.vishnuOsWorkspaces.open());
  await page.locator('#vishnuOs1620 h1').getByText('Workspaces').waitFor();
  await page.evaluate(()=>window.vishnuOsWorkspaces.command());
  await page.locator('#vishnuOs1620 .vos-command-panel').getByText('Recent commands').waitFor();
  await page.locator('#vishnuOs1620 .vos-command-panel').getByText('Open Workspaces').first().waitFor();
  await page.locator('#vishnuOs1620 .vos-command-panel [data-vos="close-command"]').click();
  if(outputDir)await page.screenshot({path:outputDir+'/screen17-library-'+viewport.width+'.png',fullPage:false});
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.getElementById('vishnuOs1620')?.classList.contains('vos-hidden'));
  await page.evaluate(()=>window.vishnuOsWorkspaces.command());
  await page.locator('#vishnuOs1620.vos-command-only #vosCommandTitle').waitFor();
  await page.locator('#vishnuOs1620 .vos-command-panel [data-vos="close-command"]').click();
  await page.waitForFunction(() => document.getElementById('vishnuOs1620')?.classList.contains('vos-hidden'));
  await page.evaluate(()=>window.vishnuOsWorkspaces.open());
  await page.locator('#vishnuOs1620 h1').getByText('Workspaces').waitFor();
  const rect=await page.evaluate(()=>({viewport:innerWidth,
   documentWidth:document.documentElement.scrollWidth,
   rootWidth:document.getElementById('vishnuOs1620').getBoundingClientRect().width}));
  assert.ok(rect.documentWidth<=rect.viewport+1,'No horizontal document overflow '+JSON.stringify(rect));
  assert.ok(rect.rootWidth<=rect.viewport+1,'Overlay fits viewport '+JSON.stringify(rect));
  await page.close();
 }
 console.log('Vishnu OS Workspace UI smoke passed for phone, tablet and desktop.');
}finally{await browser.close();}
