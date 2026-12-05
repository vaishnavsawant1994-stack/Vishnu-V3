/* Vishnu OS Workspace browser smoke at phone/tablet/desktop widths.
 * Isolated fake transport verifies UI wiring, not live owner/device authentication.
 */
import assert from 'node:assert/strict';
import {readFile,mkdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const AxeBuilder=require('@axe-core/playwright').default;
const root=new URL('../',import.meta.url);
const css=await readFile(new URL('pwa/vishnu-os-workspaces.css',root),'utf8');
const js=await readFile(new URL('pwa/vishnu-os-workspaces.js',root),'utf8');
const outputDir=process.env.VISHNU_OS_SCREENSHOT_DIR;
if(outputDir)await mkdir(outputDir,{recursive:true});
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||undefined});
const auditAccessibility=async(page,label)=>{
 const {violations}=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
 assert.deepEqual(violations.map(item=>({id:item.id,impact:item.impact,targets:item.nodes.slice(0,4).map(node=>node.target)})),[],label+' has WCAG 2.1 A/AA violations');
};
try{
 for(const viewport of [{width:390,height:844},{width:820,height:1024},{width:1440,height:900}]){
  const context=await browser.newContext({viewport});
  const page=await context.newPage();
  await page.route('http://127.0.0.1:8797/test',route=>route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><html lang="en"><head><title>Vishnu Workspaces Test</title><meta name="viewport" content="width=device-width,initial-scale=1"></head><body></body></html>'}));
  await page.goto('http://127.0.0.1:8797/test');
  await page.addStyleTag({content:css});
  await page.evaluate(()=>{
   const secondProject={id:'project-2',name:'Private Project',description:'Second linked Project',status:'active',task_count:1,done_count:0,
    tasks:[{id:'task-2',title:'Prepare release notes',status:'planned',priority:'medium',owner:'owner'}],milestones:[],files:[],activity:[]};
   window.osFixture={
    rows:[],views:{},calls:[],legacyImported:false,legacyImportCount:0,workspacePatchFailures:0,workspacePatchConflicts:0,metadataActionFailures:0,workspaceSectionFailures:0,workspaceSectionConflicts:0,studioViewConflicts:0,studioViewFailures:0,
    project:{id:'project-1',name:'Patient CRM',description:'Verified Project',status:'active',task_count:3,done_count:1,
     tasks:[{id:'task-1',title:'Review the implementation plan',status:'in_progress',priority:'high',owner:'vishnu',due_date:'2026-12-01'}],
     milestones:[{id:'milestone-1',title:'Core plan',status:'active',target_date:'2026-12-10'}],
     files:[{id:'file-1',title:'Implementation plan.md',kind:'text/markdown'},
      {id:'artifact-1',title:'Launch deliverable.md',kind:'deliverable',deliverable_status:'ready_for_review',current_version:2,version_count:2,size_bytes:20,created_at:'2026-11-15T10:00:00Z'}],activity:[
      {id:'event-1',project_id:'project-1',project_name:'Patient CRM',action:'created task',target_type:'task',detail:'Review the launch plan',actor:'owner',created_at:'2026-11-15T10:00:00Z'},
      {id:'event-unrelated',project_id:'project-2',project_name:'Private Project',action:'unrelated event',target_type:'task',detail:'Must not appear',actor:'owner',created_at:'2026-11-15T11:00:00Z'}]},
    knowledgeActivity:{id:'knowledge-event-1',category:'knowledge',source_type:'knowledge',source_id:'knowledge-1',action:'updated Architecture Notes',target_type:'knowledge',detail:'Architecture Notes',actor:'owner',created_at:'2026-11-15T12:00:00Z'},
    projects:[],secondProject,
    knowledge:[{id:'knowledge-1',title:'Architecture Notes',filename:'architecture.md',media_type:'text/markdown',access_class:'owner'}],
    conversations:[{id:'thread-1',title:'Launch planning',updated_at:'2026-11-15T10:00:00Z'}],
    workSummaryFailures:0,attentionFailures:0,evidenceFailures:0,confirmCalls:0,agentActions:[],teamMembers:[
     {project_id:'project-1',instance_id:'instance-1',role:'coding',is_manager:false,state:'idle'},
     {project_id:'project-1',instance_id:'instance-manager',role:'project_manager',is_manager:true,state:'idle'},
     {project_id:'project-1',instance_id:'instance-working',role:'design',is_manager:false,state:'working',current_work_order_id:'work-1'}
    ],
    attentionItems:[{id:'approval-linked',project_id:'project-1',project_name:'Patient CRM',title:'Workspace review needed',severity:'attention',status:'pending',summary:'One canonical decision is waiting.'},{id:'approval-unlinked',project_id:'project-2',project_name:'Private Project',title:'Unlinked project review',severity:'attention',status:'pending'}],
    workOrders:[{id:'work-1',work_order_id:'work-1',project_id:'project-1',plan_id:'plan-1',task_id:'task-1',title:'Review release checklist',status:'WAITING',ready:true},
     {id:'work-private',project_id:'project-2',title:'Unlinked Project task',status:'IN_PROGRESS'}],
    workProjects:[{project_id:'project-1',project_name:'Patient CRM',plan_id:'plan-1',state:'RUNNING'}],
    products:[{id:'product-1',name:'Research Assistant',product_type:'ai_employee',status:'development',version:'1.2.0',client_name:'Internal',updated_at:'2026-11-15'}],
    agents:[{id:'agent-1',name:'Research Agent',role:'research',description:'Researches approved sources.',system_owned:false}]
   };
   window.openProject=(id,section,fileId)=>{window.osFixture.openedProject={id,section,...(fileId?{fileId}:{})};};
   window.openKnowledgeDetail=async id=>{window.osFixture.openedKnowledge=id;};
   window.openKnowledgeNoteEditor=async (_note,options)=>{
    const saved={id:'workspace-note-1',title:'Created in Workspace',filename:'created-in-workspace.md',media_type:'text/markdown',access_class:'owner'};
    window.osFixture.knowledge.push(saved);await options.onSaved(saved);
   };
   window.vishnuHistoryBridge={navigate(name){window.osFixture.destination=name;}};
   window.__vishnuGlobalWorkAwareness={openAttention:async item=>{window.osFixture.openedAttention=item;return true;}};
   window.vishnuChatBridge={
    openModule(name){window.osFixture.destination=name;},
    openConversation:async id=>{window.osFixture.openedConversation=id;},
    openProduct:async id=>{window.osFixture.openedProduct=id;},
    openAgent:async id=>{window.osFixture.openedAgent=id;},
    requestConfirmation:async message=>{window.osFixture.confirmCalls++;window.osFixture.confirmation=message;return true;},
    setDraft(value){window.osFixture.draft=value;},
    api:async function(path,options={}){
     const f=window.osFixture,method=options.method||'GET',body=options.body?JSON.parse(options.body):{};
     const call={path,method,body};f.calls.push(call);
     if(path==='/status')return {workspace_draft_scope:'test-owner-installation-scope'};
     if(path==='/work/summary'){if(f.workSummaryFailures>0){f.workSummaryFailures--;throw Error('Work temporarily unavailable');}return {work_orders:f.workOrders,projects:f.workProjects,authority:'read_only_projection'};}
     if(path==='/projects/project-1/work/plan-1/tasks/task-1/evidence'){
      if(f.evidenceFailures>0){f.evidenceFailures--;throw Error('Evidence temporarily unavailable');}
      return {project_id:'project-1',plan_id:'plan-1',task_id:'task-1',evidence:[{id:'evidence-1',kind:'completion',summary:'Verified result'}]};
     }
     if(path==='/work/attention'){if(f.attentionFailures>0){f.attentionFailures--;throw Error('Review temporarily unavailable');}return {items:f.attentionItems,counts:{total:f.attentionItems.length},authority:'read_only_projection'};}
     const executeAction=path.match(/^\/projects\/project-1\/work\/plan-1\/tasks\/task-1\/execute$/);
     if(executeAction&&method==='POST'){
      f.workOrders[0].status='RUNNING';f.workOrders[0].ready=false;
      return {project_id:'project-1',plan_id:'plan-1',task_id:'task-1',state:'RUNNING'};
     }
     const planAction=path.match(/^\/projects\/project-1\/work\/plan-1\/(pause|resume|cancel)$/);
     if(planAction&&method==='POST'){
      if(planAction[1]==='pause')f.workProjects[0].state='PAUSED';
      if(planAction[1]==='resume')f.workProjects[0].state='RUNNING';
      if(planAction[1]==='cancel'){f.cancelReason=body.reason;f.workProjects[0].state='CANCELLED';}
      return {project_id:'project-1',state:f.workProjects[0].state};
     }
     if(path==='/projects')return {projects:[f.project,f.secondProject]};
     if(path.startsWith('/agents/projects/')&&path.endsWith('/team')){const id=path.split('/')[3];return {project_id:id,members:id==='project-1'?f.teamMembers:[]};}
     const agentAction=path.match(/^\/agents\/instances\/([^/]+)\/(pause|resume|stop)$/);
     if(agentAction&&method==='POST'){
      const member=f.teamMembers.find(item=>item.instance_id===agentAction[1]);if(!member)throw Error('Agent instance not found');
      member.state=agentAction[2]==='pause'?'paused':agentAction[2]==='resume'?'idle':'stopped';if(agentAction[2]==='stop')delete member.current_work_order_id;
      f.agentActions.push({instance_id:member.instance_id,operation:agentAction[2]});return {instance_id:member.instance_id,state:member.state};
     }
     if(!path.startsWith('/os/workspaces'))throw Error('Unexpected API '+path);
     const suffix=path.slice('/os/workspaces'.length);
     if(suffix==='/imports/legacy'&&method==='GET')return {workspaces:[{id:'legacy-space-1',name:'Existing default Workspace',workspace_type:'development',status:'active',imported:f.legacyImported}]};
     if(suffix==='/imports/legacy/legacy-space-1'&&method==='POST'){
      f.legacyImportCount+=1;
      f.legacyImported=true;
      const imported={id:'legacy-copy-1',name:'Existing default Workspace',description:'Preserved source copy',template_id:'software',status:'active',pinned:false,enabled_modules:['studio','projects','work','agents','files','conversations','products','activity'],links:[]};
      f.rows.push(imported);return {workspace:imported,imported:f.legacyImportCount===1,source_preserved:true,linked_resources_imported:2,linked_resources_added:f.legacyImportCount===1?2:0,
       linked_resources_removed:f.legacyImportCount===1?0:1,link_conflicts:f.legacyImportCount===1?[]:[{kind:'agent',resource_id:'agent-1'}],
       profile_updated_fields:f.legacyImportCount===1?[]:['description'],profile_conflicts:f.legacyImportCount===1?[]:['name'],profile_baseline_missing:false,
       studio_views_updated:f.legacyImportCount===1?0:1,studio_views_removed:f.legacyImportCount===1?0:1,
       studio_view_conflicts:f.legacyImportCount===1?[]:[{source_view_id:'view-1',name:'Planning',reason:'both_edited'}],
       agent_links_skipped:f.legacyImportCount===1?1:0,studio_views_imported:f.legacyImportCount===1?1:0,studio_views_compatible:2,
       studio_panels_skipped:f.legacyImportCount===1?1:0,studio_views_skipped:f.legacyImportCount===1?1:0};
     }
     if(suffix==='/resources/conversations'&&method==='GET')return {conversations:f.conversations};
     if(suffix==='/resources/products'&&method==='GET')return {products:f.products};
     if(suffix==='/resources/agents'&&method==='GET')return {agents:f.agents};
     if(suffix==='/commands/recent'&&method==='GET')return {commands:f.recents||[]};
     if(suffix==='/commands/recent'&&method==='POST'){
      f.recents||=[];
      const key=body.command_id+'|'+(body.target_id||'');
      f.recents=f.recents.filter(item=>item.command_id+'|'+(item.target_id||'')!==key);
      f.recents.unshift({...body,used_at:new Date().toISOString(),workspace_name:body.target_id?f.rows.find(row=>row.id===body.target_id)?.name:null});
      return {commands:f.recents};
     }
     if(suffix==='/resources/knowledge'&&method==='GET')return {documents:f.knowledge};
     const expanded=w=>({...w,linked_counts:{project:w.links.filter(l=>l.kind==='project').length,work:w.links.filter(l=>l.kind==='work').length,agent:w.links.filter(l=>l.kind==='agent').length,file:w.links.filter(l=>l.kind==='file').length,knowledge:w.links.filter(l=>l.kind==='knowledge').length,product:w.links.filter(l=>l.kind==='product').length,artifact:w.links.filter(l=>l.kind==='artifact').length,conversation:w.links.filter(l=>l.kind==='conversation').length}});
      if(suffix===''&&method==='GET')return {workspaces:f.rows.map(w=>({...expanded(w),searchable_projects:[f.project,f.secondProject].filter(p=>w.links.some(l=>l.kind==='project'&&l.resource_id===p.id)).map(p=>({id:p.id,name:p.name,description:p.description,goal:'Verified goal'})),searchable_knowledge:f.knowledge.filter(document=>w.links.some(l=>l.kind==='knowledge'&&l.resource_id===document.id)).map(document=>({title:document.title,filename:document.filename})),searchable_conversations:f.conversations.filter(item=>w.links.some(l=>l.kind==='conversation'&&l.resource_id===item.id)).map(({id,title,created_at,updated_at})=>({id,title,created_at,updated_at})),searchable_products:f.products.filter(item=>w.links.some(l=>l.kind==='product'&&l.resource_id===item.id)).map(({id,name,product_type,status,version,client_name,updated_at})=>({id,name,product_type,status,version,client_name,updated_at})),searchable_agents:f.agents.filter(item=>w.links.some(l=>l.kind==='agent'&&l.resource_id===item.id)).map(({id,name,role,description})=>({id,name,role,description})),searchable_files:f.project.files.filter(item=>w.links.some(l=>l.kind==='project'&&l.resource_id==='project-1')).map(({id,title,kind})=>({id,title,kind,project_name:f.project.name})),searchable_artifacts:f.project.files.filter(item=>item.kind==='deliverable'&&w.links.some(l=>l.kind==='project'&&l.resource_id==='project-1')).map(({id,title,deliverable_status,project_name})=>({id,title,deliverable_status,project_name:f.project.name})),searchable_work:f.workOrders.filter(item=>w.links.some(l=>l.kind==='project'&&l.resource_id===item.project_id||l.kind==='work'&&(l.resource_id===item.work_order_id||l.resource_id===item.id))).map(({work_order_id,id,title,status,project_name})=>({work_order_id:work_order_id||id,title,status,project_name}))})),templates:['blank','3d']};
     if(suffix===''&&method==='POST'){
      let w=f.rows.find(x=>x.request_id===body.request_id);
      if(!w){w={id:'space-'+(f.rows.length+1),name:body.name,description:body.description,template_id:body.template_id,
       enabled_modules:body.enabled_modules||[],request_id:body.request_id,status:'active',pinned:false,updated_at:'2026-11-28T10:00:00+00:00',links:[]};f.rows.push(w);}
      return {workspace:expanded(w)};
     }
     const match=suffix.match(/^\/([^/]+)(.*)$/);
     if(!match)throw Error('Unknown Workspace route '+suffix);
     const w=f.rows.find(x=>x.id===match[1]);
     if(!w)throw Error('Workspace not found '+match[1]);
     const tail=match[2];
     if(tail===''&&method==='GET')return {workspace:expanded(w)};
     const route=tail.split('?')[0];
     if(route==='/files'&&method==='GET')return {files:w.links.some(l=>l.kind==='project'&&l.resource_id==='project-1')?f.project.files.map(file=>({...file,project_id:'project-1',project_name:f.project.name,directly_linked:w.links.some(l=>l.kind==='file'&&l.resource_id===file.id)})):[]};
     if(route==='/artifacts'&&method==='GET')return {artifacts:f.project.files.filter(file=>file.kind==='deliverable'&&w.links.some(link=>link.kind==='artifact'&&link.resource_id===file.id)).map(file=>({...file,project_id:'project-1',project_name:f.project.name,directly_linked:true,link_id:file.id}))};
     if(route==='/resources/artifacts'&&method==='GET')return {artifacts:f.project.files.filter(file=>file.kind==='deliverable'&&w.links.some(link=>link.kind==='project'&&link.resource_id==='project-1')&&!w.links.some(link=>link.kind==='artifact'&&link.resource_id===file.id)).map(file=>({...file,project_id:'project-1',project_name:f.project.name,directly_linked:false,link_id:file.id}))};
     if(tail==='/cover'&&method==='PUT'){w.cover=body.media_type==='image/png'?'.png':'.jpeg';return {workspace:expanded(w)};}
     if(tail==='/cover'&&method==='DELETE'){w.cover='';return {workspace:expanded(w)};}
     if(tail==='/summary'&&method==='GET')return {workspace:expanded(w),
      projects:[f.project,f.secondProject].filter(p=>w.links.some(l=>l.resource_id===p.id))};
     if(tail==='/agents'&&method==='GET')return {agents:f.agents.filter(a=>w.links.some(l=>l.kind==='agent'&&l.resource_id===a.id)).map(a=>({...a,link_id:a.id}))};
     if(route==='/activity'&&method==='GET')return {activities:[...f.project.activity.filter(item=>w.links.some(l=>l.kind==='project'&&l.resource_id===item.project_id)),...(w.links.some(l=>l.kind==='knowledge'&&l.resource_id===f.knowledgeActivity.source_id)?[f.knowledgeActivity]:[])]};
     if(route==='/resources/work'&&method==='GET')return {work_orders:f.workOrders.filter(item=>w.links.some(link=>link.kind==='project'&&link.resource_id===item.project_id)).map(item=>({...item,work_order_id:item.id,project_name:item.project_id==='project-1'?f.project.name:f.secondProject.name,ready:true}))};
     if(tail==='/knowledge'&&method==='GET')return {documents:f.knowledge.filter(d=>w.links.some(l=>l.kind==='knowledge'&&l.resource_id===d.id))};
     if(tail==='/conversations'&&method==='GET')return {conversations:f.conversations.filter(c=>w.links.some(l=>l.kind==='conversation'&&l.resource_id===c.id))};
     if(tail==='/products'&&method==='GET')return {products:f.products.filter(p=>w.links.some(l=>l.kind==='product'&&l.resource_id===p.id)).map(p=>({...p,link_id:p.id}))};
     if(tail==='/links'&&method==='POST'){w.links.push(body);return {workspace:expanded(w)};}
     if(tail.startsWith('/links/conversation/')&&method==='DELETE'){const id=tail.slice('/links/conversation/'.length);w.links=w.links.filter(l=>l.kind!=='conversation'||l.resource_id!==id);return {workspace:expanded(w)};}
     if(tail.startsWith('/links/product/')&&method==='DELETE'){const id=tail.slice('/links/product/'.length);w.links=w.links.filter(l=>l.kind!=='product'||l.resource_id!==id);return {workspace:expanded(w)};}
     if(tail.startsWith('/links/agent/')&&method==='DELETE'){const id=tail.slice('/links/agent/'.length);w.links=w.links.filter(l=>l.kind!=='agent'||l.resource_id!==id);return {workspace:expanded(w)};}
     if(tail.startsWith('/links/work/')&&method==='DELETE'){const id=tail.slice('/links/work/'.length);w.links=w.links.filter(l=>l.kind!=='work'||l.resource_id!==id);return {workspace:expanded(w)};}
     if(tail.startsWith('/links/file/')&&method==='DELETE'){const id=tail.slice('/links/file/'.length);w.links=w.links.filter(l=>l.kind!=='file'||l.resource_id!==id);return {workspace:expanded(w)};}
     if(tail.startsWith('/links/knowledge/')&&method==='DELETE'){const id=tail.slice('/links/knowledge/'.length);w.links=w.links.filter(l=>l.kind!=='knowledge'||l.resource_id!==id);return {workspace:expanded(w)};}
     if(tail.startsWith('/links/artifact/')&&method==='DELETE'){const id=tail.slice('/links/artifact/'.length);w.links=w.links.filter(l=>l.kind!=='artifact'||l.resource_id!==id);return {workspace:expanded(w)};}
     if(tail==='/studio/views'&&method==='GET')return {views:f.views[w.id]||[]};
     if(tail==='/studio/views'&&method==='POST'){
      const view={id:'view-1',name:body.name,layout:body.layout,updated_at:'2026-11-28T10:00:00+00:00'};
      (f.views[w.id]||=[]).unshift(view);return {view};
     }
     if(tail.startsWith('/studio/views/')&&method==='PUT'){
      const view=f.views[w.id].find(v=>v.id===tail.split('/').pop());
      if(f.studioViewFailures>0){f.studioViewFailures--;call.failure='network unavailable';throw new TypeError('Failed to fetch');}
      if(f.studioViewConflicts>0){f.studioViewConflicts--;view.updated_at='2026-11-28T11:00:00+00:00';view.layout={...view.layout,mode:'split'};call.completed=true;throw Object.assign(Error('Studio view changed since it was loaded'),{status:409});}
      call.versionSeen=view.updated_at;
      if(body.expected_updated_at!==view.updated_at){call.failure='expected '+body.expected_updated_at+' but route had '+view.updated_at;throw Error(call.failure);}
      Object.assign(view,body);view.updated_at='2026-11-28T12:00:00+00:00';call.completed=true;return {view};
     }
     if(tail===''&&method==='PATCH'){
      if(('pinned' in body||'status' in body)&&f.metadataActionFailures>0){f.metadataActionFailures--;throw new TypeError('Failed to fetch');}
      if('enabled_modules' in body&&f.workspaceSectionConflicts>0){f.workspaceSectionConflicts--;w.updated_at='2026-11-28T11:00:00+00:00';w.description='Changed in another settings session';const conflict=Error('Workspace changed since it was loaded');conflict.status=409;throw conflict;}
      if(f.workspacePatchConflicts>0){f.workspacePatchConflicts--;const conflict=Error('Workspace changed since it was loaded');conflict.status=409;throw conflict;}
      if('enabled_modules' in body&&f.workspaceSectionFailures>0){f.workspaceSectionFailures--;throw new TypeError('Failed to fetch');}
      if(f.workspacePatchFailures>0){f.workspacePatchFailures--;throw Error('Workspace profile save unavailable');}
      Object.assign(w,body);return {workspace:expanded(w)};
     }
     throw Error('Unexpected API '+path+' '+method);
    }
   };
  });
  await page.addScriptTag({content:js});
  await page.evaluate(()=>window.vishnuOsWorkspaces.open());
  await page.locator('#vishnuOs1620 h1').getByText('Workspaces').waitFor();
  await auditAccessibility(page,'Workspace library at '+viewport.width+'px');
  await page.locator('#vishnuOs1620 [data-vos="create"]').first().click();
  await page.locator('#vishnuOs1620 h1').getByText('Create a Workspace').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="template:3d"]').click();
  await auditAccessibility(page,'Workspace creation at '+viewport.width+'px');
  if(outputDir)await page.screenshot({path:outputDir+'/screen18-create-'+viewport.width+'.png',fullPage:false});
  await page.locator('#vosWorkspaceForm [name="name"]').fill('Vishnu Character');
  await page.locator('#vosWorkspaceForm [name="description"]').fill('Sources and revisions');
  await page.locator('#vosWorkspaceForm [data-vos-cover="pending"]').setInputFiles({
   name:'character.png',mimeType:'image/png',buffer:Buffer.from('test-cover-image')
  });
  await page.locator('#vosWorkspaceForm button[type="submit"]').click();
  await page.locator('#vishnuOs1620 h1').getByText('Vishnu Character').waitFor();
  const created=await page.evaluate(()=>window.osFixture.rows[0]);
  await auditAccessibility(page,'Workspace overview at '+viewport.width+'px');
  assert.equal(created.template_id,'3d');
  assert.equal(created.description,'Sources and revisions');
  assert.equal(created.cover,'.png');
  assert.deepEqual(created.enabled_modules,['studio','projects','files','knowledge','conversations','products','activity']);
  if(outputDir)await page.screenshot({path:outputDir+'/screen19-overview-'+viewport.width+'.png',fullPage:false});
  assert.equal(await page.locator('#vishnuOs1620 .vos-tabs [data-vos="agents"]').count(),0,'the 3D template initially hides its unselected Agents section');
  await page.locator('#vishnuOs1620 .vos-tabs [data-vos="settings"]').click();
  await auditAccessibility(page,'Workspace settings at '+viewport.width+'px');
  await page.locator('#vishnuOs1620 [data-vos-module-setting="agents"]').check();
  await page.locator('#vishnuOs1620 [data-vos-module-setting="work"]').check();
  await page.locator('#vosWorkspaceModulesForm button[type="submit"]').click();
  await page.waitForFunction(()=>window.osFixture.rows[0].enabled_modules.includes('agents'));
  await page.locator('#vishnuOs1620 .vos-tabs [data-vos="agents"]').waitFor();
  await page.evaluate(()=>{window.osFixture.workspaceSectionConflicts=1;});
  await page.locator('#vosWorkspaceModulesForm [data-vos-module-setting="work"]').uncheck();
  await page.locator('#vosWorkspaceModulesForm button[type="submit"]').click();
  await page.locator('#vosWorkspaceModulesForm [role="status"]').getByText('section choices are saved locally for review').waitFor();
  await auditAccessibility(page,'conflicted Workspace section draft at '+viewport.width+'px');
  assert.equal(await page.evaluate(()=>window.osFixture.rows[0].enabled_modules.includes('work')),true,
    'a stale section update must not hide the latest canonical Workspace section');
  assert.equal(await page.locator('#vosWorkspaceModulesForm [data-vos-module-setting="work"]').isChecked(),true,
    'after a section conflict the UI reloads the canonical selection');
  assert.equal(await page.evaluate(()=>window.osFixture.calls.filter(call=>call.path==='/os/workspaces/space-1'&&call.method==='PATCH').at(-1).body.expected_updated_at),'2026-11-28T10:00:00+00:00',
    'section updates include the exact loaded Workspace version');
  await page.locator('#vosWorkspaceModulesForm [data-vos="apply-sections-draft"]').click();
  await page.locator('#vosWorkspaceModulesForm [role="status"]').getByText('Review the selected sections, then save to apply them to the latest Workspace version.').waitFor();
  assert.equal(await page.locator('#vosWorkspaceModulesForm [data-vos-module-setting="work"]').isChecked(),false,'reviewing the conflicting section draft restores the owner’s requested choices');
  await page.locator('#vosWorkspaceModulesForm button[type="submit"]').click();
  await page.waitForFunction(()=>!window.osFixture.rows[0].enabled_modules.includes('work'));
  assert.equal(await page.evaluate(()=>window.osFixture.calls.filter(call=>call.path==='/os/workspaces/space-1'&&call.method==='PATCH').at(-1).body.expected_updated_at),'2026-11-28T11:00:00+00:00','review rebases the draft onto the latest Workspace version');
  const restoreWork=page.locator('#vosWorkspaceModulesForm [data-vos-module-setting="work"]');
  await restoreWork.check();
  await page.locator('#vosWorkspaceModulesForm button[type="submit"]').click();
  await page.waitForFunction(()=>window.osFixture.rows[0].enabled_modules.includes('work'));
  await page.evaluate(()=>{window.osFixture.rows[0].updated_at='2026-11-28T10:00:00+00:00';window.vishnuOsWorkspaces.openWorkspace('space-1','settings');});
  await page.waitForFunction(()=>document.querySelector('#vosWorkspaceName')?.value==='Vishnu Character');
  await page.evaluate(()=>{window.osFixture.workspacePatchFailures=1;});
  await page.locator('#vosWorkspaceName').fill('Unsaved Workspace name');
  await page.locator('#vosWorkspaceDescription').fill('Unsaved description');
  await page.locator('#vosWorkspaceProfileForm [name="pinned"]').check();
  await page.locator('#vosWorkspaceProfileForm button[type="submit"]').click();
  await page.locator('#vishnuOs1620 [role="alert"]').getByText('Workspace profile save unavailable').waitFor();
  assert.equal(await page.locator('#vosWorkspaceName').inputValue(),'Vishnu Character','a failed update rolls the form back to the saved Workspace profile');
  assert.equal(await page.evaluate(()=>window.osFixture.rows[0].name),'Vishnu Character','a failed update does not change canonical Workspace data');
  await page.evaluate(()=>{window.osFixture.workspacePatchConflicts=1;});
  await page.locator('#vosWorkspaceName').fill('Stale Workspace edit');
  await page.locator('#vosWorkspaceProfileForm button[type="submit"]').click();
  await page.locator('#vishnuOs1620 [role="alert"]').getByText('This Workspace changed elsewhere.').waitFor();
  assert.equal(await page.evaluate(()=>window.osFixture.rows[0].name),'Vishnu Character','a stale profile edit does not mutate canonical Workspace data');
  assert.equal(await page.evaluate(()=>window.osFixture.calls.filter(call=>call.path==='/os/workspaces/space-1'&&call.method==='PATCH').at(-1).body.expected_updated_at),'2026-11-28T10:00:00+00:00',
   'Workspace profile updates include the exact canonical version last loaded');
  await page.locator('#vosWorkspaceName').fill('Vishnu Product Workspace');
  await page.locator('#vosWorkspaceDescription').fill('Saved through Workspace Settings');
  await page.locator('#vosWorkspaceProfileForm [name="pinned"]').check();
  await page.locator('#vosWorkspaceProfileForm button[type="submit"]').click();
  await page.getByRole('status').getByText('Workspace profile saved.').waitFor();
  await page.waitForFunction(()=>window.osFixture.rows[0].name==='Vishnu Product Workspace'&&window.osFixture.rows[0].pinned===true);
  assert.equal(await page.evaluate(()=>window.osFixture.rows[0].description),'Saved through Workspace Settings');
  assert.equal(await page.evaluate(()=>window.osFixture.calls.some(call=>call.path==='/os/workspaces/space-1'&&call.method==='PATCH'&&call.body.pinned===true)),true,
   'Workspace profile saves through its owner-scoped canonical PATCH route');
  await page.locator('#vishnuOs1620 [data-vos="workspace-list"]').click();
  await page.locator('#vishnuOs1620 [data-vos="open:space-1"]').first().click();
  await page.locator('#vishnuOs1620 .vos-tabs [data-vos="agents"]').waitFor();
  await page.locator('#vishnuOs1620 .vos-tabs [data-vos="settings"]').click();
  assert.equal(await page.locator('#vosWorkspaceName').inputValue(),'Vishnu Product Workspace','reopening reloads the saved Workspace name');
  assert.equal(await page.locator('#vosWorkspaceDescription').inputValue(),'Saved through Workspace Settings','reopening reloads the saved Workspace description');
  assert.equal(await page.locator('#vosWorkspaceProfileForm [name="pinned"]').isChecked(),true,'reopening reloads the saved pin state');
  await page.evaluate(()=>{window.osFixture.workspaceSectionFailures=1;});
  await page.locator('#vosWorkspaceModulesForm [data-vos-module-setting="work"]').uncheck();
  await page.locator('#vosWorkspaceModulesForm button[type="submit"]').click();
  await page.locator('#vosWorkspaceModulesForm [role="status"]').getByText('Offline Workspace sections saved on this device.').waitFor();
  await auditAccessibility(page,'offline Workspace section draft at '+viewport.width+'px');
  assert.equal(await page.evaluate(()=>window.osFixture.rows[0].enabled_modules.includes('work')),true,'failed offline section save must not change canonical Workspace settings');
  await page.evaluate(()=>window.vishnuOsWorkspaces.openWorkspace('space-1','settings'));
  await page.locator('#vosWorkspaceModulesForm [role="status"]').getByText('Offline Workspace sections saved on this device.').waitFor();
  assert.equal(await page.locator('#vosWorkspaceModulesForm [data-vos-module-setting="work"]').isChecked(),true,'reopening keeps canonical choices selected until the local draft is reviewed');
  await page.locator('#vosWorkspaceModulesForm [data-vos="apply-sections-draft"]').click();
  await page.locator('#vosWorkspaceModulesForm [role="status"]').getByText('Review the selected sections, then save to apply them to the latest Workspace version.').waitFor();
  assert.equal(await page.locator('#vosWorkspaceModulesForm [data-vos-module-setting="work"]').isChecked(),false,'reviewing the section draft loads the saved local choices into the form');
  await page.locator('#vosWorkspaceModulesForm button[type="submit"]').click();
  await page.waitForFunction(()=>!window.osFixture.rows[0].enabled_modules.includes('work'));
  await page.locator('#vosWorkspaceModulesForm [data-vos="apply-sections-draft"]').waitFor({state:'detached'});
  assert.equal(await page.locator('#vosWorkspaceModulesForm [data-vos="apply-sections-draft"]').count(),0,'successfully saving reviewed section choices removes the local draft');
  await page.evaluate(()=>window.vishnuOsWorkspaces.openWorkspace('space-1','settings'));
  const workSection=page.locator('#vosWorkspaceModulesForm [data-vos-module-setting="work"]');
  assert.equal(await workSection.isChecked(),false,'reopening reloads the canonical section settings after apply');
  await workSection.check();
  await page.locator('#vosWorkspaceModulesForm button[type="submit"]').click();
  await page.waitForFunction(()=>window.osFixture.rows[0].enabled_modules.includes('work'));
  await page.locator('#vishnuOs1620 [data-vos="workspace-list"]').click();
  await page.locator('#vishnuOs1620 [data-vos="open:space-1"]').first().click();
  await page.locator('#vishnuOs1620 .vos-tabs [data-vos="agents"]').waitFor();
  await page.locator('#vishnuOs1620 .vos-tabs [data-vos="overview"]').click();
  await page.locator('#vishnuOs1620 [data-vos="workspace-list"]').click();
  await page.evaluate(()=>{window.osFixture.workspacePatchConflicts=1;});
  await page.locator('#vishnuOs1620 [data-vos="pin:space-1"]').first().click();
  await page.locator('#vishnuOs1620 [role="alert"]').getByText('latest status is shown').waitFor();
  assert.equal(await page.evaluate(()=>window.osFixture.rows[0].pinned),true,'a stale Pin attempt cannot change canonical Workspace state');
  assert.equal(await page.evaluate(()=>window.osFixture.calls.filter(call=>call.path==='/os/workspaces/space-1'&&call.method==='PATCH').at(-1).body.expected_updated_at),'2026-11-28T10:00:00+00:00',
    'Pin attempts include the exact loaded Workspace version');
  await page.locator('#vishnuOs1620 [data-vos="pin:space-1"]').first().click();
  await page.waitForFunction(()=>window.osFixture.rows[0].pinned===false);
  if(viewport.width===1440){
    await page.locator('#vishnuOs1620 [data-vos="select:space-1"]').first().click();
    await page.evaluate(()=>{window.osFixture.workspacePatchConflicts=1;});
    await page.locator('#vishnuOs1620 [data-vos="archive:space-1"]').first().click();
    await page.locator('#vishnuOs1620 [role="alert"]').getByText('latest status is shown').waitFor();
    assert.equal(await page.evaluate(()=>window.osFixture.rows[0].status),'active','a stale Archive attempt cannot change canonical Workspace status');
    assert.equal(await page.evaluate(()=>window.osFixture.calls.filter(call=>call.path==='/os/workspaces/space-1'&&call.method==='PATCH').at(-1).body.expected_updated_at),'2026-11-28T10:00:00+00:00',
      'Archive attempts include the exact loaded Workspace version');
    await page.locator('#vishnuOs1620 [data-vos="archive:space-1"]').first().click();
    await page.waitForFunction(()=>window.osFixture.rows[0].status==='archived');
    await page.locator('#vishnuOs1620 [data-vos="archive:space-1"]').first().click();
    await page.waitForFunction(()=>window.osFixture.rows[0].status==='active');
  }
  await page.locator('#vishnuOs1620 [data-vos="open:space-1"]').first().click();
  await page.locator('#vishnuOs1620 .vos-tabs [data-vos="overview"]').click();
  await page.locator('#vishnuOs1620 [data-vos="link-project"]').click();
  await page.locator('#vosLinkProjectTitle').waitFor();
  assert.equal(await page.evaluate(()=>window.osFixture.rows[0].links.length),0,'Opening the chooser must not link a Project');
  await page.locator('#vishnuOs1620 [data-vos="link-project-id:project-1"]').click();
  await page.locator('#vishnuOs1620').getByText('Patient CRM').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="workspace-list"]').click();
  const workspaceSearch=page.locator('#vishnuOs1620 [data-vos-input="workspace-search"]');
  await workspaceSearch.fill('Implementation plan.md');
  await page.locator('#vishnuOs1620 .vos-workspace-card').getByText('Vishnu Product Workspace').first().waitFor();
  await workspaceSearch.fill('Launch deliverable.md');
  await page.locator('#vishnuOs1620 .vos-workspace-card').getByText('Vishnu Product Workspace').first().waitFor();
  await workspaceSearch.fill('Review release checklist');
  await page.locator('#vishnuOs1620 .vos-workspace-card').getByText('Vishnu Product Workspace').first().waitFor();
  await workspaceSearch.fill('');
  await page.locator('#vishnuOs1620 [data-vos="open:space-1"]').first().click();
  await page.locator('#vishnuOs1620 .vos-ws-heading h1').getByText('Vishnu Product Workspace',{exact:true}).waitFor();
  await page.evaluate(()=>{window.osFixture.workSummaryFailures=1;});
  await page.locator('#vishnuOs1620 .vos-tabs [data-vos="work"]').click();
  try{await page.locator('#vishnuOs1620').getByText('Live Work is currently unavailable.').waitFor();}
  catch(error){console.error('Workspace Live Work failure diagnostic:',await page.evaluate(()=>({page:window.vishnuOsWorkspaces?document.querySelector('#vishnuOs1620')?.innerText.slice(-900):'Workspace UI missing',calls:window.osFixture.calls.slice(-10),failures:window.osFixture.workSummaryFailures})),error.message);throw error;}
  await page.locator('#vishnuOs1620').getByRole('button',{name:'Retry Work'}).click();
  await page.locator('#vishnuOs1620 [data-vos="work-execute|project-1|plan-1|task-1"]').click();
  await page.waitForFunction(()=>window.osFixture.workOrders[0].status==='RUNNING');
  assert.equal(await page.evaluate(()=>window.osFixture.calls.some(call=>call.path==='/projects/project-1/work/plan-1/tasks/task-1/execute'&&call.method==='POST')),true,
   'ready WorkOrder starts through the canonical Project Work endpoint');
  assert.equal(await page.locator('#vishnuOs1620 [data-vos="work-execute|project-1|plan-1|task-1"]').count(),0,
   'the Start action disappears when canonical summary reports the task is no longer ready');
  await page.locator('#vishnuOs1620 [data-vos="work-plan|pause|project-1|plan-1"]').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="work-plan|pause|project-1|plan-1"]').click();
  await page.locator('#vishnuOs1620 [data-vos="work-plan|resume|project-1|plan-1"]').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="work-plan|resume|project-1|plan-1"]').click();
  await page.locator('#vishnuOs1620 [data-vos="work-plan|pause|project-1|plan-1"]').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="work-plan|cancel|project-1|plan-1"]').click();
  await page.waitForFunction(()=>window.osFixture.workProjects[0].state==='CANCELLED');
  assert.equal(await page.evaluate(()=>window.osFixture.cancelReason),'owner cancelled project work from Workspace');
  assert.equal(await page.evaluate(()=>window.osFixture.confirmCalls),1,'cancelling canonical Work plan requires an explicit confirmation');
  await page.locator('#vishnuOs1620 [data-vos="work-plan|cancel|project-1|plan-1"]').waitFor({state:'detached'});
  assert.equal(await page.locator('#vishnuOs1620 [data-vos="work-plan|cancel|project-1|plan-1"]').count(),0,'a cancelled plan must no longer show lifecycle actions');
  await page.locator('#vishnuOs1620').getByText('Review release checklist').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="work-evidence|project-1|plan-1|task-1"]').click();
  await page.locator('#vosWorkEvidenceTitle').waitFor();
  await page.locator('#vishnuOs1620').getByText('Verified result').waitFor();
  assert.equal(await page.evaluate(()=>window.osFixture.calls.some(call=>call.path==='/projects/project-1/work/plan-1/tasks/task-1/evidence'&&call.method==='GET')),true,'Workspace evidence viewer reads canonical Project Work evidence');
  await page.locator('#vishnuOs1620 button[data-vos="close-work-evidence"]').click();
  await page.evaluate(()=>{window.osFixture.evidenceFailures=1;});
  await page.locator('#vishnuOs1620 [data-vos="work-evidence|project-1|plan-1|task-1"]').click();
  await page.locator('#vishnuOs1620 [role="alert"]').getByText('Evidence temporarily unavailable').waitFor();
  assert.equal(await page.evaluate(()=>window.osFixture.evidenceFailures),0,'the evidence dialog should request canonical data when opened');
  await auditAccessibility(page,'Workspace Work evidence error at '+viewport.width+'px');
  await page.locator('#vishnuOs1620 button[data-vos="close-work-evidence"]').click();
  await page.locator('#vishnuOs1620 [data-vos="work-evidence|project-1|plan-1|task-1"]').click();
  await page.locator('#vishnuOs1620').getByText('Verified result').waitFor();
  await page.locator('#vishnuOs1620 button[data-vos="close-work-evidence"]').click();
  await page.locator('#vishnuOs1620').getByText('Workspace review needed').waitFor();
  await auditAccessibility(page,'Workspace Work at '+viewport.width+'px');
  assert.equal(await page.locator('#vishnuOs1620').getByText('Unlinked project review').count(),0,'Workspace review must exclude attention from unlinked Projects');
  await page.locator('#vishnuOs1620 [data-vos="attention-item:0"]').click();
  assert.equal(await page.evaluate(()=>window.osFixture.openedAttention.id),'approval-linked','Workspace review opens the existing canonical attention handler');
  await page.evaluate(()=>{window.osFixture.attentionFailures=1;window.vishnuOsWorkspaces.openWorkspace('space-1','work');});
  await page.locator('#vishnuOs1620').getByText('Canonical review and recovery status is temporarily unavailable.').waitFor();
  await page.locator('#vishnuOs1620').getByRole('button',{name:'Retry review'}).click();
  await page.locator('#vishnuOs1620').getByText('Workspace review needed').waitFor();
  assert.equal(await page.locator('#vishnuOs1620').getByText('Unlinked Project task').count(),0,'Workspace Work must exclude items from unlinked Projects');
  await page.locator('#vishnuOs1620 [data-vos="link-work"]').click();
  await page.locator('#vosWorkTitle').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="choose-work-id:work-1"]').click();
  await page.locator('#vishnuOs1620 [data-vos="unlink-work:work-1"]').waitFor();
  assert.equal(await page.evaluate(()=>window.osFixture.rows[0].links.some(link=>link.kind==='work'&&link.resource_id==='work-1')),true);
  await page.locator('#vishnuOs1620 [data-vos="work-project:project-1"]').click();
  assert.deepEqual(await page.evaluate(()=>window.osFixture.openedProject),{id:'project-1',section:'live'},'Workspace Work opens its canonical Project Work view');
  await page.waitForFunction(()=>document.querySelector('#vishnuOs1620').classList.contains('vos-hidden'));
  await page.evaluate(()=>{window.osFixture.workOrders[0].status='COMPLETED';});
  await page.evaluate(()=>window.vishnuOsWorkspaces.openWorkspace('space-1','work'));
  await page.locator('#vishnuOs1620 [data-vos="unlink-work:work-1"]').waitFor();
  assert.equal(await page.locator('#vishnuOs1620').getByText('COMPLETED',{exact:true}).count(),1,'a directly linked completed WorkOrder remains visible for cleanup');
  await page.locator('#vishnuOs1620 [data-vos="unlink-work:work-1"]').click();
  await page.locator('#vishnuOs1620').getByText('No canonical Work items are available from this Workspace’s linked Projects.').waitFor();
  assert.equal(await page.evaluate(()=>window.osFixture.workOrders.length),2,'unlinking preserves canonical Work records');
  await page.evaluate(()=>window.vishnuOsWorkspaces.openWorkspace('space-1','overview'));
  await page.locator('#vishnuOs1620 .vos-tabs [data-vos="activity"]').click();
  await page.locator('#vishnuOs1620').getByText('Review the launch plan').waitFor();
  await auditAccessibility(page,'Workspace Activity at '+viewport.width+'px');
  assert.equal(await page.locator('#vishnuOs1620').getByText('Must not appear').count(),0,'Workspace activity must exclude unlinked Project events');
  await page.locator('#vishnuOs1620 .vos-tabs [data-vos="knowledge"]').click();
  await page.locator('#vishnuOs1620').getByText('No Knowledge documents are linked to this Workspace yet.').waitFor();
  await auditAccessibility(page,'Workspace Knowledge empty state at '+viewport.width+'px');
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
  await auditAccessibility(page,'Workspace Knowledge populated state at '+viewport.width+'px');
  assert.equal(await page.evaluate(()=>window.osFixture.rows[0].links.some(link=>link.kind==='knowledge'&&link.resource_id==='knowledge-1')),true);
  await page.locator('#vishnuOs1620 [data-vos="open-knowledge:knowledge-1"]').click();
  assert.equal(await page.evaluate(()=>window.osFixture.destination),'knowledge','opening a linked item should enter the canonical Knowledge module');
  assert.equal(await page.evaluate(()=>window.osFixture.openedKnowledge),'knowledge-1','the canonical Knowledge detail/editor should open the linked record ID');
  await page.evaluate(()=>window.vishnuOsWorkspaces.openWorkspace('space-1','knowledge'));
  await page.locator('#vishnuOs1620').getByText('Architecture Notes').waitFor();
  await page.locator('#vishnuOs1620 .vos-tabs [data-vos="activity"]').click();
  await page.locator('#vishnuOs1620').getByText('updated Architecture Notes').waitFor();
  await page.locator('#vishnuOs1620 .vos-tabs [data-vos="knowledge"]').click();
  await page.locator('#vishnuOs1620 [data-vos="workspace-list"]').click();
  await page.locator('#vishnuOs1620 [data-vos="open:space-1"]').first().click();
  await page.locator('#vishnuOs1620 .vos-tabs [data-vos="overview"]').waitFor();
  await page.locator('#vishnuOs1620 .vos-tabs [data-vos="conversations"]').click();
  await page.locator('#vishnuOs1620 [data-vos="link-conversation"]').click();
  await page.locator('#vosConversationsTitle').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="link-conversation-id:thread-1"]').click();
  await page.locator('#vishnuOs1620').getByText('Launch planning').waitFor();
  await auditAccessibility(page,'Workspace Conversations at '+viewport.width+'px');
  await page.locator('#vishnuOs1620 [data-vos="workspace-list"]').click();
  await page.locator('#vishnuOs1620 [data-vos-input="workspace-search"]').fill('Launch planning');
  await page.locator('#vishnuOs1620 .vos-workspace-card').getByText('Vishnu Product Workspace').first().waitFor();
  await page.locator('#vishnuOs1620 [data-vos-input="workspace-search"]').fill('');
  await page.locator('#vishnuOs1620 [data-vos="open:space-1"]').first().click();
  await page.locator('#vishnuOs1620 .vos-tabs [data-vos="conversations"]').click();
  await page.locator('#vishnuOs1620 [data-vos="open-conversation:thread-1"]').click();
  assert.equal(await page.evaluate(()=>window.osFixture.openedConversation),'thread-1');
  await page.waitForFunction(()=>document.querySelector('#vishnuOs1620').classList.contains('vos-hidden'));
  await page.evaluate(()=>{window.osFixture.conversations[0].closed_at='2026-11-16T12:00:00Z';});
  await page.evaluate(()=>window.vishnuOsWorkspaces.openWorkspace('space-1','conversations'));
  await page.locator('#vishnuOs1620 .vos-tabs [data-vos="conversations"]').waitFor();
  await page.locator('#vishnuOs1620').getByText('Closed',{exact:true}).waitFor();
  assert.equal(await page.locator('#vishnuOs1620 [data-vos="open-conversation:thread-1"]').count(),0,'closed linked Conversations cannot be reopened from the Workspace');
  await page.locator('#vishnuOs1620 [data-vos="unlink-conversation:thread-1"]').click();
  await page.locator('#vishnuOs1620').getByText('No Conversations are linked to this Workspace yet.').waitFor();
  assert.equal(await page.evaluate(()=>window.osFixture.conversations.length),1,'unlinking must preserve the canonical conversation');
  await page.locator('#vishnuOs1620 .vos-tabs [data-vos="products"]').click();
  await page.locator('#vishnuOs1620 [data-vos="link-product"]').click();
  await page.locator('#vosProductsTitle').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="choose-product-id:product-1"]').click();
  await page.locator('#vishnuOs1620').getByText('Research Assistant').waitFor();
  await auditAccessibility(page,'Workspace Products at '+viewport.width+'px');
  assert.equal(await page.evaluate(()=>window.osFixture.rows[0].links.some(link=>link.kind==='product'&&link.resource_id==='product-1')),true);
  await page.locator('#vishnuOs1620 [data-vos="workspace-list"]').click();
  await page.locator('#vishnuOs1620 [data-vos-input="workspace-search"]').fill('Research Assistant');
  await page.locator('#vishnuOs1620 .vos-workspace-card').getByText('Vishnu Product Workspace').first().waitFor();
  await page.locator('#vishnuOs1620 [data-vos-input="workspace-search"]').fill('');
  await page.locator('#vishnuOs1620 [data-vos="open:space-1"]').first().click();
  await page.locator('#vishnuOs1620 .vos-tabs [data-vos="products"]').click();
  await page.locator('#vishnuOs1620 [data-vos="workspace-list"]').click();
  await page.locator('#vishnuOs1620 .vos-workspace-card .vos-metrics').getByText(/1 Products/).first().waitFor();
  await page.evaluate(()=>window.vishnuOsWorkspaces.openWorkspace('space-1','products'));
  await page.locator('#vishnuOs1620 [data-vos="open-product:product-1"]').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="open-product:product-1"]').click();
  assert.equal(await page.evaluate(()=>window.osFixture.openedProduct),'product-1','Workspace Products opens canonical Product detail by ID');
  await page.waitForFunction(()=>document.querySelector('#vishnuOs1620').classList.contains('vos-hidden'));
  await page.evaluate(()=>window.vishnuOsWorkspaces.openWorkspace('space-1','products'));
  await page.locator('#vishnuOs1620 [data-vos="unlink-product:product-1"]').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="unlink-product:product-1"]').click();
  await page.locator('#vishnuOs1620').getByText('No Products are linked to this Workspace yet.').waitFor();
  assert.equal(await page.evaluate(()=>window.osFixture.products.length),1,'unlinking preserves the canonical Product');
  await page.locator('#vishnuOs1620 [data-vos="workspace-list"]').click();
  await page.locator('#vishnuOs1620 [data-vos-input="workspace-search"]').fill('Architecture Notes');
  await page.locator('#vishnuOs1620 .vos-workspace-card').getByText('Vishnu Product Workspace').first().waitFor();
  await page.locator('#vishnuOs1620 [data-vos="open:space-1"]').first().click();
  await page.locator('#vishnuOs1620 .vos-tabs [data-vos="knowledge"]').click();
  await page.locator('#vishnuOs1620 [data-vos="unlink-knowledge:knowledge-1"]').click();
  await page.locator('#vishnuOs1620').getByText('No Knowledge documents are linked to this Workspace yet.').waitFor();
  assert.equal(await page.evaluate(()=>window.osFixture.knowledge.length),2,'unlinking must preserve both canonical Knowledge records');
  assert.deepEqual(await page.evaluate(()=>window.osFixture.knowledge.map(item=>item.id)),['knowledge-1','workspace-note-1']);
  await page.locator('#vishnuOs1620 [data-vos="workspace-list"]').click();
  await page.locator('#vishnuOs1620 [data-vos-input="workspace-search"]').fill('Patient CRM');
  await page.locator('#vishnuOs1620 .vos-workspace-card').getByText('Vishnu Product Workspace').first().waitFor();
  await page.locator('#vishnuOs1620 [data-vos-cover="workspace:space-1"]').first().setInputFiles({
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
  await page.evaluate(()=>window.osFixture.project.files.push({id:'image-1',title:'Product mockup.png',kind:'asset',media_type:'image/png',size_bytes:32}));
  await page.evaluate(()=>window.osFixture.rows[0].links.push(
   {kind:'agent',resource_id:'agent-1'},{kind:'file',resource_id:'file-1'},
   {kind:'artifact',resource_id:'artifact-1'},{kind:'conversation',resource_id:'thread-1'},
   {kind:'product',resource_id:'product-1'}));
  await page.locator('#vishnuOs1620 [data-vos="studio"]').first().click();
  await page.locator('#vishnuOs1620').getByText('Open panels (0)').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="add-panel"]').click();
  await page.locator('#vishnuOs1620 .vos-studio-panel').getByText('Patient CRM').waitFor();
  await page.locator('#vishnuOs1620 .vos-studio-panel').getByText('Review the implementation plan').waitFor();
  await auditAccessibility(page,'Workspace Studio at '+viewport.width+'px');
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
  await page.locator('#vishnuOs1620 [data-vos="add-work-panel"]').click();
  const workPanel=page.locator('#vishnuOs1620 .vos-studio-panel').filter({hasText:'Unlinked Project task'});
  await page.locator('#vishnuOs1620 .vos-studio-panel').last().waitFor();
  await workPanel.locator('[data-vos="work-project:project-2"]').waitFor();
  assert.match(await workPanel.innerText(),/Canonical Work item[\s\S]*IN_PROGRESS/,
   'Studio should render a linked canonical Work item and its current status');
  const extraStudioPanels=[
   ['add-agent-panel','Research Agent','open-agent:agent-1'],
   ['add-file-panel','Implementation plan.md','file-project:project-1'],
   ['add-image-panel','Product mockup.png','file-project:project-1'],
   ['add-artifact-panel','Launch deliverable.md','open-artifact|project-1|artifact-1'],
   ['add-conversation-panel','Launch planning',null],
   ['add-product-panel','Research Assistant','open-product:product-1'],
   ['add-note-panel','Architecture Notes','open-knowledge:knowledge-1']
  ];
  for(const [addAction,title,openAction] of extraStudioPanels){
   await page.locator('#vishnuOs1620 [data-vos="'+addAction+'"]').click();
   const panel=page.locator('#vishnuOs1620 .vos-studio-panel').last();
   await panel.locator('header strong').getByText(title,{exact:true}).waitFor();
   if(openAction)await panel.locator('[data-vos="'+openAction+'"]').waitFor();
   else assert.match(await panel.innerText(),/Closed/,'closed Conversation panels should remain visible without reopening controls');
   if(addAction==='add-image-panel')assert.match(await panel.innerText(),/image\/png/,'Image panels should use the canonical file MIME metadata');
  }
  const studioGeometry=await page.evaluate(()=>({width:innerWidth,scrollWidth:document.documentElement.scrollWidth}));
  assert.ok(studioGeometry.scrollWidth<=studioGeometry.width+2,`Studio panels overflow at ${viewport.width}px: ${JSON.stringify(studioGeometry)}`);
  await page.locator('#vishnuOs1620 [data-vos="save-view"]').click();
  await page.waitForFunction(()=>window.osFixture.views['space-1']?.length===1);
  assert.deepEqual(await page.evaluate(()=>window.osFixture.views['space-1'][0].layout.panels.map(panel=>panel.resource_id)),
   ['project-2','project-1','knowledge-1','work-private','agent-1','file-1','image-1','artifact-1','thread-1','product-1','knowledge-1'],'saving the Studio view should persist each linked canonical resource reference');
  const savedPanels=await page.evaluate(()=>window.osFixture.views['space-1'][0].layout.panels);
  assert.equal(savedPanels.find(panel=>panel.kind==='file')?.project_id,'project-1','a file panel should retain its owning Project reference');
  assert.equal(savedPanels.find(panel=>panel.kind==='artifact')?.project_id,'project-1','a deliverable panel should retain its owning Project reference');
  await page.evaluate(()=>{window.osFixture.studioViewConflicts=1;});
  await page.locator('#vishnuOs1620 [data-vos="layout"]').click();
  await page.locator('#vishnuOs1620 [data-vos="save-view"]').click();
  await page.locator('#vishnuOs1620').getByText('This saved Studio view changed in another session.',{exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.osFixture.views['space-1'][0].layout.mode),'split','a concurrent Studio edit must remain canonical after rejecting the stale save');
  await page.locator('#vishnuOs1620 [data-vos="view-conflict-rebase"]').click();
  await page.locator('#vishnuOs1620 [data-vos="save-view"]').click();
  await page.waitForFunction(()=>{const last=window.osFixture.calls.filter(call=>call.method==='PUT'&&call.path.includes('/studio/views/')).at(-1);return last?.completed===true||Boolean(last?.failure);});
  const studioSave=await page.evaluate(()=>window.osFixture.calls.filter(call=>call.method==='PUT'&&call.path.includes('/studio/views/')).at(-1));
  assert.equal(studioSave.completed,true,'rebased save failed: '+JSON.stringify(studioSave));
  assert.equal(await page.evaluate(()=>window.osFixture.views['space-1'][0].updated_at),'2026-11-28T12:00:00+00:00',
   'the rebased save should use the latest version; calls='+JSON.stringify(await page.evaluate(()=>window.osFixture.calls.filter(call=>call.method==='PUT'&&call.path.includes('/studio/views/')))));
  assert.equal(await page.evaluate(()=>window.osFixture.views['space-1'][0].layout.mode),'list','explicitly rebased local Studio edits should save after the owner reviews the conflict');
  await page.evaluate(()=>{window.osFixture.studioViewFailures=1;});
  await page.locator('#vishnuOs1620 [data-vos="layout"]').click();
  await page.locator('#vishnuOs1620 [data-vos="save-view"]').click();
  try{await page.locator('#vishnuOs1620 [role="status"]').getByText('Offline Studio layout draft saved on this device.').waitFor({timeout:8000});}
  catch(error){console.error('Offline Studio draft diagnostic:',await page.evaluate(()=>({workspace:document.querySelector('#vishnuOs1620')?.innerText.slice(-700),alerts:[...document.querySelectorAll('#vishnuOs1620 [role=alert],#vishnuOs1620 [role=status]')].map(node=>node.innerText),calls:window.osFixture.calls.slice(-4),view:window.osFixture.views['space-1']?.[0],indexedDB:typeof indexedDB})));throw error;}
  assert.equal(await page.evaluate(()=>window.osFixture.views['space-1'][0].layout.mode),'list','offline Save View must not report or mutate the canonical saved view');
  await page.evaluate(()=>window.vishnuOsWorkspaces.openWorkspace('space-1','studio'));
  await page.locator('#vishnuOs1620 [role="status"]').getByText('Offline Studio layout draft saved on this device.').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="apply-studio-draft"]').click();
  await page.locator('#vishnuOs1620 [role="status"]').getByText('Local Studio draft loaded for review.').waitFor();
  assert.equal(await page.locator('#vishnuOs1620 [data-vos="layout"]').innerText(),'Layout: split','reviewing a saved local draft should restore the chosen layout');
  await page.locator('#vishnuOs1620 [data-vos="save-view"]').click();
  await page.waitForFunction(()=>window.osFixture.views['space-1'][0].layout.mode==='split');
  await page.waitForFunction(()=>document.querySelectorAll('#vishnuOs1620 [data-vos="apply-studio-draft"]').length===0);
  assert.equal(await page.locator('#vishnuOs1620 [data-vos="apply-studio-draft"]').count(),0,'a successfully applied draft should be removed from local recovery state');
  await page.evaluate(()=>window.vishnuOsWorkspaces.openWorkspace('space-1','studio'));
  await page.locator('#vishnuOs1620 [data-vos="layout"]').waitFor();
  assert.equal(await page.locator('#vishnuOs1620 [data-vos="layout"]').innerText(),'Layout: split','reopening Studio should show the canonical view after applying the local draft');
  await page.locator('#vishnuOs1620 [data-vos="project-plan:project-1"]').click();
  assert.deepEqual(await page.evaluate(()=>window.osFixture.openedProject),{id:'project-1',section:'plan'});
  await page.evaluate(()=>window.vishnuOsWorkspaces.openWorkspace('space-1','studio'));
  await page.locator('#vishnuOs1620 .vos-studio-panel').getByText('Review the implementation plan').waitFor();
  assert.deepEqual(await page.locator('#vishnuOs1620 .vos-studio-panel header strong').allTextContents(),
   ['Private Project','Patient CRM','Architecture Notes','Unlinked Project task','Research Agent','Implementation plan.md','Product mockup.png','Launch deliverable.md','Launch planning','Research Assistant','Architecture Notes'],'reopening Studio should restore all linked canonical resource panels');
  if(outputDir)await page.screenshot({path:outputDir+'/screen20-studio-'+viewport.width+'.png',fullPage:false});
  await page.evaluate(()=>{window.osFixture.rows[0].links=window.osFixture.rows[0].links.filter(link=>!['agent','file','artifact','conversation','product'].includes(link.kind));});
  await page.evaluate(()=>window.vishnuOsWorkspaces.openWorkspace('space-1','agents'));
  await page.locator('#vishnuOs1620').getByText('coding', {exact:true}).waitFor();
  await page.locator('#vishnuOs1620').getByText('work-1').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="agent-instance|pause|instance-1"]').waitFor();
  assert.equal(await page.locator('#vishnuOs1620 [data-vos="agent-instance|pause|instance-manager"]').count(),0,'Project Manager anchors cannot be paused from Workspace');
  assert.equal(await page.locator('#vishnuOs1620 [data-vos="agent-instance|stop|instance-working"]').count(),0,'workers with assigned canonical Work cannot be stopped from Workspace');
  await page.locator('#vishnuOs1620 [data-vos="agent-instance|pause|instance-1"]').click();
  await page.locator('#vishnuOs1620 [data-vos="agent-instance|resume|instance-1"]').waitFor();
  assert.equal(await page.evaluate(()=>window.osFixture.agentActions.at(-1)?.operation),'pause','Workspace pause calls canonical Agent Workforce');
  await page.locator('#vishnuOs1620 [data-vos="agent-instance|resume|instance-1"]').click();
  await page.locator('#vishnuOs1620 [data-vos="agent-instance|pause|instance-1"]').waitFor();
  const confirmationsBeforeWorkerStop=await page.evaluate(()=>window.osFixture.confirmCalls);
  await page.locator('#vishnuOs1620 [data-vos="agent-instance|stop|instance-1"]').click();
  await page.locator('#vishnuOs1620').getByText('Stopped · Project binding and history retained').waitFor();
  assert.equal(await page.evaluate(()=>window.osFixture.agentActions.at(-1)?.operation),'stop','Workspace stop calls canonical Agent Workforce');
  assert.equal(await page.evaluate(()=>window.osFixture.confirmCalls),confirmationsBeforeWorkerStop+1,'stopping a worker requires explicit owner confirmation');
  await auditAccessibility(page,'Workspace Agents at '+viewport.width+'px');
  await page.locator('#vishnuOs1620 [data-vos="link-agent"]').click();
  await page.locator('#vosAgentsTitle').waitFor();
  await auditAccessibility(page,'Agent chooser at '+viewport.width+'px');
  await page.locator('#vishnuOs1620 [data-vos="choose-agent-id:agent-1"]').click();
  await page.locator('#vishnuOs1620').getByText('Research Agent').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="workspace-list"]').click();
  await page.locator('#vishnuOs1620 [data-vos-input="workspace-search"]').fill('Research Agent');
  await page.locator('#vishnuOs1620 .vos-workspace-card').getByText('Vishnu Product Workspace').first().waitFor();
  await page.locator('#vishnuOs1620 [data-vos-input="workspace-search"]').fill('');
  await page.locator('#vishnuOs1620 [data-vos="open:space-1"]').first().click();
  await page.locator('#vishnuOs1620 .vos-tabs [data-vos="agents"]').click();
  await page.locator('#vishnuOs1620 [data-vos="open-agent:agent-1"]').click();
  assert.equal(await page.evaluate(()=>window.osFixture.openedAgent),'agent-1','Workspace Agent opens canonical Agent detail by ID');
  await page.waitForFunction(()=>document.querySelector('#vishnuOs1620').classList.contains('vos-hidden'));
  await page.evaluate(()=>window.vishnuOsWorkspaces.openWorkspace('space-1','agents'));
  await page.locator('#vishnuOs1620 [data-vos="unlink-agent:agent-1"]').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="unlink-agent:agent-1"]').click();
  await page.locator('#vishnuOs1620').getByText('No direct Agent references yet.').waitFor();
  assert.equal(await page.evaluate(()=>window.osFixture.agents.length),1,'unlinking preserves the canonical Agent');
  await page.locator('#vishnuOs1620 [data-vos="external:agents"]').click();
  assert.equal(await page.evaluate(()=>window.osFixture.destination),'agents');
  await page.evaluate(()=>window.vishnuOsWorkspaces.openWorkspace('space-1','overview'));
  await page.locator('#vishnuOs1620').getByText('Patient CRM').waitFor();
  await page.locator('#vishnuOs1620 .vos-tabs [data-vos="files"]').click();
  await page.locator('#vishnuOs1620').getByText('Implementation plan.md').waitFor();
  await auditAccessibility(page,'Workspace Files & Assets at '+viewport.width+'px');
  await page.locator('#vishnuOs1620 [data-vos="link-artifact"]').click();
  await page.locator('#vosArtifactsTitle').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="choose-artifact:artifact-1"]').click();
  await page.locator('#vishnuOs1620 [data-vos="unlink-artifact:artifact-1"]').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="open-artifact|project-1|artifact-1"]').click();
  assert.deepEqual(await page.evaluate(()=>window.osFixture.openedProject),{id:'project-1',section:'files',fileId:'artifact-1'});
  await page.evaluate(()=>window.vishnuOsWorkspaces.openWorkspace('space-1','files'));
  await page.locator('#vishnuOs1620 [data-vos="unlink-artifact:artifact-1"]').click();
  await page.locator('#vishnuOs1620 [data-vos="link-artifact"]').waitFor();
  assert.ok(await page.evaluate(()=>window.osFixture.project.files.some(file=>file.id==='artifact-1')),'unlinking a Workspace reference preserves the canonical Project deliverable');
  await page.locator('#vishnuOs1620 [data-vos="link-file:file-1"]').click();
  await page.locator('#vishnuOs1620 [data-vos="unlink-file:file-1"]').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="unlink-file:file-1"]').click();
  await page.locator('#vishnuOs1620 [data-vos="link-file:file-1"]').waitFor();
  assert.deepEqual(await page.evaluate(()=>window.osFixture.project.files.map(file=>file.id)),['file-1','artifact-1','image-1']);
  await page.locator('#vishnuOs1620 [data-vos="file-project:project-1"]').first().click();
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
  await page.locator('#vishnuOs1620 [data-vos="import-legacy-list"]').click();
  await page.locator('#vishnuOs1620').getByText('Refresh updates unchanged profile fields and reconciles imported links and saved views',{exact:false}).waitFor();
  await page.locator('#vishnuOs1620').getByText('Existing default Workspace',{exact:true}).waitFor();
  await page.locator('#vishnuOs1620 [data-vos="import-legacy:legacy-space-1"]').click();
  await page.waitForFunction(()=>window.osFixture.calls.some(call=>call.path==='/os/workspaces/imports/legacy/legacy-space-1'&&call.method==='POST'));
  await page.locator('#vishnuOs1620').getByText('Workspace imported; original preserved. 2 new authorized links added; 1 new saved Studio views added (2 compatible). 1 unsupported panel and 1 view remain in the original library. 1 stale Agent reference skipped; the original is preserved.',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.osFixture.legacyImported),true,'the library should expose and import a default Workspace');
  await page.locator('#vishnuOs1620 [data-vos="import-legacy:legacy-space-1"]').getByText('Refresh from source').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="import-legacy:legacy-space-1"]').click();
  await page.locator('#vishnuOs1620').getByText('Workspace refresh checked the source. 0 new authorized links added; 0 new saved Studio views added (2 compatible). 1 source-removed link removed from this copy. 1 local link removal was preserved because the source still contains it. 1 saved Studio view updated. 1 source-removed saved Studio view removed. 1 conflicting saved Studio view was preserved for review (Planning). Profile refreshed: description. Conflicting edits in name were preserved; review them in both libraries.',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.osFixture.legacyImportCount),2,'Refresh from source should perform a second explicit import request');
  await page.evaluate(()=>window.vishnuOsWorkspaces.open());
  await page.evaluate(()=>{window.osFixture.metadataActionFailures=1;});
  await page.locator('#vishnuOs1620 [data-vos="pin:space-1"]').first().click();
  await page.locator('#vishnuOs1620').getByText('Workspace change saved on this device',{exact:true}).first().waitFor();
  assert.equal(await page.evaluate(()=>window.osFixture.rows[0].pinned),false,'an unavailable Pin request must leave canonical state unchanged');
  const draftPresent=await page.evaluate(async()=>{
   const scope=sessionStorage.getItem('vishnu-os-workspace-draft-scope');
   const db=await new Promise((resolve,reject)=>{const request=indexedDB.open('vishnu-os-workspace-drafts-v1',1);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)});
   const draft=await new Promise((resolve,reject)=>{const request=db.transaction('profileDrafts','readonly').objectStore('profileDrafts').get(scope+':metadata:space-1');request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)});db.close();return draft;
  });
  assert.equal(draftPresent?.operation?.type,'pin','the pending Pin action must be saved under the current owner installation scope');
  await page.evaluate(()=>{window.osFixture.rows[0].updated_at='2026-11-28T13:00:00+00:00';window.osFixture.rows[0].description='Concurrent change remains intact';});
  await page.evaluate(()=>window.vishnuOsWorkspaces.open());
  await page.locator('#vishnuOs1620').getByText('This Workspace changed after the local action was saved.',{exact:false}).first().waitFor();
  await auditAccessibility(page,'Pending Workspace metadata action at '+viewport.width+'px');
  assert.equal(await page.evaluate(()=>window.osFixture.rows[0].pinned),false,'reopening a stale pending action must not change canonical state');
  await page.locator('#vishnuOs1620 [data-vos="apply-metadata-draft:space-1"]').first().click();
  await page.waitForFunction(()=>window.osFixture.rows[0].pinned===true);
  assert.equal(await page.evaluate(()=>window.osFixture.rows[0].description),'Concurrent change remains intact','applying a reviewed pin action must preserve concurrent profile edits');
  assert.equal(await page.evaluate(()=>window.osFixture.calls.filter(call=>call.path==='/os/workspaces/space-1'&&call.method==='PATCH'&&'pinned' in call.body).at(-1).body.expected_updated_at),'2026-11-28T13:00:00+00:00','the reviewed action must use the latest version after an explicit stale-draft review');
  const clearedDraft=await page.evaluate(async()=>{
   const scope=sessionStorage.getItem('vishnu-os-workspace-draft-scope'),db=await new Promise((resolve,reject)=>{const request=indexedDB.open('vishnu-os-workspace-drafts-v1',1);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)});
   const draft=await new Promise((resolve,reject)=>{const request=db.transaction('profileDrafts','readonly').objectStore('profileDrafts').get(scope+':metadata:space-1');request.onsuccess=()=>resolve(request.result||null);request.onerror=()=>reject(request.error)});db.close();return draft;
  });
  assert.equal(clearedDraft,null,'successful canonical application must clear the local metadata draft');
  if(viewport.width===1440){
   await page.evaluate(()=>{window.osFixture.metadataActionFailures=1;});
   await page.locator('#vishnuOs1620 [data-vos="archive:space-1"]').first().click();
   await page.locator('#vishnuOs1620').getByText('Workspace change saved on this device',{exact:true}).first().waitFor();
   assert.equal(await page.evaluate(()=>window.osFixture.rows[0].status),'active','an unavailable Archive request must leave canonical state unchanged');
   await page.locator('#vishnuOs1620 [data-vos="discard-metadata-draft:space-1"]').first().click();
   await page.waitForFunction(async()=>{
    const scope=sessionStorage.getItem('vishnu-os-workspace-draft-scope'),db=await new Promise((resolve,reject)=>{const request=indexedDB.open('vishnu-os-workspace-drafts-v1',1);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)});
    const draft=await new Promise((resolve,reject)=>{const request=db.transaction('profileDrafts','readonly').objectStore('profileDrafts').get(scope+':metadata:space-1');request.onsuccess=()=>resolve(request.result||null);request.onerror=()=>reject(request.error)});db.close();return draft===null;
   });
   assert.equal(await page.evaluate(()=>window.osFixture.rows[0].status),'active','discarding an offline Archive action must leave canonical status unchanged');
  }
  const rect=await page.evaluate(()=>({viewport:innerWidth,
   documentWidth:document.documentElement.scrollWidth,
   rootWidth:document.getElementById('vishnuOs1620').getBoundingClientRect().width}));
  assert.ok(rect.documentWidth<=rect.viewport+1,'No horizontal document overflow '+JSON.stringify(rect));
  assert.ok(rect.rootWidth<=rect.viewport+1,'Overlay fits viewport '+JSON.stringify(rect));
  await context.close();
 }
 console.log('Vishnu OS Workspace UI smoke and 42 WCAG 2.1 A/AA surface checks passed for phone, tablet and desktop.');
}finally{await browser.close();}
