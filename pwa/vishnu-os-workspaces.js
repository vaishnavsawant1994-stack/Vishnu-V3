/* Vishnu OS screens 16–20: progressive UI on top of the existing PWA.
 * No copy of the canonical Project/Work/Agent authorities.
 * All mutations use owner-authorized /iphone/api/os/workspaces endpoints.
 */
(() => {
  'use strict';
  const bridge = () => window.vishnuChatBridge;
  const api = (path, options) => {
    if (!bridge()?.api) return Promise.reject(new Error('Vishnu session is not ready'));
    return bridge().api('/os/workspaces' + path, options);
  };
  async function uploadCover(workspaceId,file){
    if(!['image/png','image/jpeg','image/webp'].includes(file.type))throw new Error('Choose a PNG, JPEG or WebP cover image.');
    if(!file.size||file.size>2*1024*1024)throw new Error('Workspace covers must be between 1 byte and 2 MB.');
    const dataUrl=await new Promise((resolve,reject)=>{
      const reader=new FileReader();reader.onload=()=>resolve(String(reader.result||''));
      reader.onerror=()=>reject(new Error('The selected cover image could not be read.'));
      reader.readAsDataURL(file);
    });
    const dataBase64=dataUrl.slice(dataUrl.indexOf(',')+1);
    await api('/'+encodeURIComponent(workspaceId)+'/cover',{method:'PUT',body:JSON.stringify({media_type:file.type,data_base64:dataBase64})});
  }
  const newRequestId = () => {
    if(globalThis.crypto?.randomUUID)return globalThis.crypto.randomUUID();
    const random = new Uint8Array(16);
    if(!globalThis.crypto?.getRandomValues)throw new Error('Secure randomness is required for Workspace creation');
    globalThis.crypto.getRandomValues(random);
    return Array.from(random, byte=>byte.toString(16).padStart(2,'0')).join('');
  };
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c =>
    ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
  const templates = [
    ['blank','Blank Workspace','Start with a clean workspace and set it up your way.','◇'],
    ['software','Software Development','Code, repositories, testing and releases.','</>'],
    ['product','Product Development','Plan, design, build and launch products.','⬡'],
    ['business','Business','Operations, customers, workflows and documents.','▥'],
    ['research','Research','Sources, papers, evidence and notes.','▣'],
    ['creative','Creative','Design, media, content and assets.','✧'],
    ['3d','3D / Character','3D models, references, renders and animation.','⬢'],
    ['personal','Personal','Your notes, planning and personal projects.','♙'],
    ['learning','Learning','Courses, notes, exercises and progress.','▤']
  ];
  const workspaceModules=[['studio','Studio'],['projects','Projects'],['work','Work'],['agents','Agents'],['files','Files & Assets'],['knowledge','Knowledge'],['activity','Activity']];
  const templateModules={
    blank:['projects','work','files','knowledge','activity'],
    software:['studio','projects','work','agents','files','activity'],
    product:['studio','projects','work','agents','files','knowledge','activity'],
    business:['projects','work','agents','files','knowledge','activity'],
    research:['projects','work','files','knowledge','activity'],
    creative:['studio','projects','work','files','knowledge','activity'],
    '3d':['studio','projects','files','knowledge','activity'],
    personal:['projects','work','files','knowledge','activity'],
    learning:['projects','work','files','knowledge','activity']
  };
  const state = {
    page:'workspaces', previous:'workspaces', workspaces:[], selected:null,
    workspace:null, summary:null, views:[], view:null, template:'blank',
    query:'', filter:'all', draft:{name:'',description:''}, createRequestId:null, loading:false, error:'', command:false,
    commandText:'', commandFilter:'all', focusPanel:null,
    layoutMode:'grid', splitRatio:50, splitDrag:null, createBusy:false, pendingCover:null, codeEditor:null, diagramEditor:null, diagramDrag:null, diagramSelectedNodes:[], diagramSelectedEdge:null, diagramSources:{}, threeDPreviews:{}, threeDChooser:false, threeDProjectId:'', codeBusy:false, enabledModules:[...templateModules.blank], settingsModules:null, commandRecents:[], knowledgeDocuments:[], knowledgeChoices:null, knowledgeQuery:'', workspaceFiles:[], fileQuery:'', fileError:'', activityEvents:[], activityError:'', workOrders:[], attentionItems:[], attentionCount:0, attentionOpen:false, workError:'', knowledgeError:'', projectChoices:null, agentTeams:[], agentTeamsError:''
  };
  const root=document.createElement('div');
  root.id='vishnuOs1620';
  root.className='vos-hidden';
  root.setAttribute('aria-label','Vishnu OS workspace interface');
  document.body.appendChild(root);
  const shellTitle=()=>state.page==='workspaces'?'Workspaces':state.page==='create'?'Create a Workspace':state.page==='overview'?'Workspace Overview':state.page==='agents'?'Workspace Agents':state.page==='files'?'Workspace Files & Assets':'Workspace Studio';
  const btn=(act,label,cls='',extra='')=>'<button type="button" class="vos-btn '+cls+'" data-vos="'+esc(act)+'" '+extra+'>'+label+'</button>';
  const count=(num)=>Number.isFinite(+num)?Number(num):0;
  const tpl=(id)=>templates.find(t=>t[0]===id)||templates[0];
  const formattedDate=(x)=>x?new Date(x).toLocaleDateString(undefined,{month:'short',day:'numeric'}):'';
  const initials=(s)=>String(s||'').trim().slice(0,1).toUpperCase()||'◇';
  function attention(){
    return state.attentionCount ? String(state.attentionCount)+' need attention' : 'Attention';
  }
  function icon(symbol){return '<span class="vos-object-icon" aria-hidden="true">'+symbol+'</span>';}
  function nav(){
    const links=[['home','⌂','Home'],['workspaces','▦','Workspaces'],['work','▷','Work'],['projects','▱','Projects'],['agents','♧','Agents'],['create','✧','Create'],['memory','◫','Memory & Knowledge'],['tools','☷','Apps & Capabilities'],['devices','▣','Devices'],['activities','⌁','Activity']];
    return '<aside class="vos-sidebar"><div class="vos-wordmark">V I S H N U</div><nav aria-label="Main navigation">'+links.map(([id,i,name])=>btn('nav:'+id,'<span aria-hidden="true">'+i+'</span> '+name,id===state.page||['create','overview','studio'].includes(state.page)&&id==='workspaces'?'is-active':'')).join('')+'</nav><div class="vos-secondary">'+btn('nav:settings','⚙ Settings')+'</div></aside>';
  }
  function header(){
    return '<header class="vos-globalbar">'+btn('back','←','vos-icon-btn')+
      '<button class="vos-context" type="button" data-vos="workspaces">'+esc(state.workspace?.name||'Personal')+' ▾</button>'+
      btn('command','⌕ &nbsp;Search or command <kbd>Ctrl K</kbd>','vos-global-search')+
      btn('attention','♢ &nbsp; '+esc(attention()),'vos-icon-btn')+
      '</header>';
  }
  function mobileNav(){
    return '<nav class="vos-mobile-nav" aria-label="Mobile navigation">'+
      [['home','⌂','Home'],['workspaces','▦','Spaces'],['create','✧','Create'],['work','▷','Work'],['more','•••','More']]
      .map(([id,i,label])=>btn('nav:'+id,'<span aria-hidden="true">'+i+'</span><small>'+label+'</small>',
        state.page===id||['overview','studio','create'].includes(state.page)&&id==='workspaces'?'is-active':'')).join('')+'</nav>';
  }
  function loading(){return state.loading?'<p class="vos-muted" role="status">Loading Workspace information…</p>':''}
  function error(){return state.error?'<div class="vos-error" role="alert">'+esc(state.error)+' '+btn('reload','Retry')+'</div>':''}
  function section(label,inner,action=''){
    return '<section class="vos-section"><div class="vos-section-head"><h2>'+esc(label)+'</h2>'+action+'</div>'+inner+'</section>';
  }
  function badge(status){return '<span class="vos-badge" data-status="'+esc(status||'')+'">'+esc(status||'Active')+'</span>'}
  function metrics(ws){
    return '<div class="vos-metrics"><span>◫ '+count(ws.linked_counts?.project)+' Projects</span><span>◎ '+count(ws.linked_counts?.work)+' Work</span><span>♧ '+count(ws.linked_counts?.agent)+' Agents</span><span>▤ '+count(ws.linked_counts?.file)+' Files</span></div>';
  }
  function workspaceCard(ws){
    const selected=state.selected===ws.id;
    return '<article class="vos-workspace-card '+(selected?'selected':'')+'">'+
      (ws.cover?'<img class="vos-workspace-cover" src="/iphone/api/os/workspaces/'+encodeURIComponent(ws.id)+'/cover" alt="" loading="lazy">':'')+
      '<button type="button" data-vos="select:'+esc(ws.id)+'" class="vos-card-select" aria-pressed="'+selected+'">'+
      icon(esc(ws.icon||initials(ws.name)))+badge(ws.status)+
      '<strong>'+esc(ws.name)+'</strong><span class="vos-muted">'+esc(tpl(ws.template_id)[1])+'</span>'+
      '<p>'+esc(ws.description||'Your workspace for everything you are building.')+'</p>'+metrics(ws)+
      '</button><div class="vos-card-actions">'+btn('open:'+ws.id,'Open Workspace →','vos-link')+
      btn('pin:'+ws.id,ws.pinned?'Unpin':'Pin','vos-link')+
      btn('choose-cover:'+ws.id,'Change cover','vos-link')+
      (ws.cover?btn('clear-cover:'+ws.id,'Remove cover','vos-link'):'')+
      '<input type="file" data-vos-cover="workspace:'+esc(ws.id)+'" accept="image/png,image/jpeg,image/webp" hidden></div></article>';
  }
  function inspector(){
    const ws=state.workspaces.find(w=>w.id===state.selected);
    if(!ws)return '<aside class="vos-inspector">'+section('Workspace Details','<p class="vos-muted">Select a Workspace to inspect it.</p>')+'</aside>';
    return '<aside class="vos-inspector"><h2>Workspace Details</h2>'+
      '<div class="vos-detail-heading">'+icon(esc(ws.icon||initials(ws.name)))+'<div><h3>'+esc(ws.name)+'</h3>'+badge(ws.status)+'</div></div>'+
      (ws.cover?'<img class="vos-inspector-cover" src="/iphone/api/os/workspaces/'+encodeURIComponent(ws.id)+'/cover" alt="Cover for '+esc(ws.name)+'">':'')+
      '<p class="vos-muted">'+esc(ws.description||tpl(ws.template_id)[2])+'</p>'+
      '<div class="vos-detail-rows">'+Object.entries(ws.linked_counts||{}).filter(([k,v])=>v).map(([k,v])=>
        '<div><span>'+esc(k)+'</span><strong>'+count(v)+'</strong></div>').join('')+'</div>'+
      btn('open:'+ws.id,'Open Workspace →','vos-primary vos-full')+
      '<div class="vos-divider"></div>'+
      btn('pin:'+ws.id,ws.pinned?'Unpin workspace':'Pin workspace','vos-full')+
      btn('archive:'+ws.id,ws.status==='archived'?'Restore Workspace':'Archive Workspace','vos-full')+
      btn('choose-cover:'+ws.id,'Change cover image','vos-full')+
      (ws.cover?btn('clear-cover:'+ws.id,'Remove cover image','vos-full'):'')+
      '<input type="file" data-vos-cover="selected:'+esc(ws.id)+'" accept="image/png,image/jpeg,image/webp" hidden><p data-vos-cover-status class="vos-muted"></p></aside>';
  }
  function workspacesPage(){
    const query=state.query.toLowerCase().trim();
    const rows=state.workspaces.filter(w=>(state.filter==='all'||state.filter==='pinned'&&w.pinned||
      state.filter==='active'&&w.status==='active'||state.filter==='archived'&&w.status==='archived'||
      state.filter===w.template_id)&&(!query||[w.name,w.description,tpl(w.template_id)[1],
      ...(w.searchable_projects||[]).flatMap(p=>[p.name,p.description,p.goal])].join(' ').toLowerCase().includes(query)));
    const visibleFilters=[['all','All'],['pinned','Pinned'],['active','Active'],['business','Business'],['software','Development'],['research','Research'],['archived','Archived']];
    const filters='<div class="vos-filters">'+visibleFilters.map(([k,l])=>btn('filter:'+k,
      esc(l),state.filter===k?'is-active':'')).join('')+'</div>';
    const cards=rows.length?'<div class="vos-workspace-grid">'+rows.map(workspaceCard).join('')+'</div>':
      '<div class="vos-empty">No matching Workspaces. '+btn('create','Create Workspace')+'</div>';
    return '<div class="vos-header"><div>'+icon('⬡')+'<h1>Workspaces</h1><p>Your organized worlds for everything you’re building.</p></div>'+
      btn('create','＋ New Workspace','vos-primary')+'</div>'+
      '<div class="vos-library"><div class="vos-library-main">'+
      '<label class="vos-search">⌕ <input aria-label="Search workspaces" data-vos-input="workspace-search" placeholder="Search workspaces…" value="'+esc(state.query)+'"></label>'+
      filters+section('Pinned', state.workspaces.filter(w=>w.pinned&&w.status!=='archived').length?'<div class="vos-pinned">'+state.workspaces.filter(w=>w.pinned&&w.status!=='archived').map(workspaceCard).join('')+'</div>':'<p class="vos-muted">No pinned Workspaces.</p>')+
      section('All Workspaces',cards)+
      '</div>'+inspector()+'</div>';
  }
  function createPage(){
    const moduleChoices=workspaceModules.map(([id,label])=>'<label class="vos-module-choice"><input type="checkbox" data-vos-module-create="'+id+'" '+(state.enabledModules.includes(id)?'checked':'')+'><span><strong>'+esc(label)+'</strong><small>Show this section in Workspace navigation</small></span></label>').join('');
    return '<div class="vos-header"><div>'+icon('◇')+'<h1>Create a Workspace</h1><p>Give your work a dedicated place for conversations, projects, agents, files, knowledge and execution.</p></div></div>'+
      '<div class="vos-create-grid"><div><h2>1. Choose a template</h2><p class="vos-muted">Start with a template or a blank Workspace. Customize everything later.</p>'+
      '<div class="vos-template-grid">'+templates.map(([id,name,description,symbol])=>
      '<button class="vos-template '+(state.template===id?'selected':'')+'" data-vos="template:'+id+'" type="button" aria-pressed="'+(state.template===id)+'">'+
      icon(symbol)+'<strong>'+esc(name)+'</strong><small>'+esc(description)+'</small></button>').join('')+'</div>'+
      '<div class="vos-describe"><h2>Or describe what you’re building</h2>'+
      '<p>Ask Vishnu to help propose a Workspace structure.</p><textarea data-vos-input="description-ai" placeholder="Describe your Workspace…"></textarea>'+
      btn('ask-template','Ask Vishnu to suggest a template →')+'</div>'+
      '<form id="vosWorkspaceForm" class="vos-create-form"><h2>2. Review Workspace setup</h2>'+
      '<p class="vos-muted">The selected template recommends these sections. Review them before accepting; no Projects, Agents, or other records are fabricated.</p>'+
      '<div class="vos-module-choices">'+moduleChoices+'</div>'+
      '<h3>3. Workspace details</h3>'+
      '<label>Workspace name *<input name="name" value="'+esc(state.draft?.name||'')+'" maxlength="120" required placeholder="My new Workspace"></label>'+
      '<label>Description (optional)<textarea name="description" maxlength="2000" placeholder="What will you build here?">'+esc(state.draft?.description||'')+'</textarea></label>'+
      '<label>Cover image (optional)<input type="file" data-vos-cover="pending" accept="image/png,image/jpeg,image/webp"><small data-vos-cover-status>PNG, JPEG or WebP · maximum 2 MB</small></label>'+
      '<p class="vos-muted">Template: '+esc(tpl(state.template)[1])+'</p>'+
      '<button class="vos-btn vos-primary" type="submit" '+(state.createBusy?'disabled':'')+'>'+
      (state.createBusy?'Creating…':'Accept setup & create Workspace →')+'</button></form></div>'+
      '<aside class="vos-inspector"><h2>Template Preview</h2>'+icon(tpl(state.template)[3])+
      '<h3>'+esc(tpl(state.template)[1])+'</h3><p>'+esc(tpl(state.template)[2])+'</p>'+
      '<div class="vos-divider"></div><h3>You can always add</h3>'+
      '<p>Projects<br>Work items<br>Agents<br>Files & Assets<br>Knowledge<br>Conversations<br>Studio panels</p>'+
      '<p class="vos-muted">Templates suggest organization; they never create fabricated Projects or Agents.</p></aside></div>';
  }
  function workspaceTabs(){
    const enabled=state.workspace?.enabled_modules||workspaceModules.map(([id])=>id);
    return '<div class="vos-tabs">'+[['overview','Overview'],...workspaceModules,['settings','Settings']].filter(([id])=>id==='overview'||id==='settings'||enabled.includes(id)).map(([id,label])=>
      btn(['overview','studio','files','agents','knowledge','activity','settings'].includes(id)?id:'external:'+id,esc(label),state.page===id?'is-active':'')).join('')+'</div>';
  }
  function workspaceHeader(){
    const ws=state.workspace;
    if(!ws)return '';
    return '<div class="vos-ws-heading">'+icon(esc(ws.icon||initials(ws.name)))+
      '<div><h1>'+esc(ws.name)+'</h1><p>'+esc(tpl(ws.template_id)[1])+' · '+esc(ws.status)+'</p>'+
      '<p>'+esc(ws.description)+'</p></div>'+
      btn('workspace-list','All Workspaces','vos-link')+'</div>'+workspaceTabs()+
      '<div class="vos-context-composer"><span aria-hidden="true">›_</span><input data-vos-input="ask" aria-label="Ask Vishnu in this workspace" placeholder="Ask Vishnu anything in this workspace…">'+
      btn('ask','➤','vos-primary')+'</div>';
  }
  function summaryPage(){
    const list=(state.summary?.projects||[]);
    const counts=state.workspace?.linked_counts||{};
    return workspaceHeader()+'<div class="vos-quick">'+
      btn('studio','◈ Open Workspace Studio')+btn('external:projects','＋ Create Project')+
      btn('link-project','↗ Link Existing Project')+'</div>'+
      '<div class="vos-overview-top">'+section('Workspace resources','<div class="vos-metrics">'+
      '<span>'+count(counts.project)+' Projects</span><span>'+count(counts.work)+' Work links</span><span>'+count(counts.agent)+' Agents linked</span>'+
      '<span>'+count(counts.file)+' Files linked</span></div>')+'</div>'+
      '<div class="vos-overview-grid">'+section('Projects',list.length?list.map(p=>
      '<button class="vos-list-row" data-vos="project:'+esc(p.id)+'" type="button"><strong>'+esc(p.name)+'</strong>'+
      '<span>'+esc(p.description||p.status)+'</span>'+badge(p.status)+'</button>').join(''):
      '<p class="vos-muted">No Projects linked yet. Add an existing Project to this Workspace.</p>')+
      section('Current Work',state.workOrders.length ? state.workOrders.slice(0,5).map(w=>
      '<button class="vos-list-row" type="button" data-vos="work-project:'+esc(w.project_id)+'"><strong>'+
      esc(w.title||'Work item')+'</strong><span>'+esc(w.status||'Unknown')+'</span></button>').join(''):
      '<p class="vos-muted">'+esc(state.workError||'No canonical Work orders for linked Projects.')+'</p>'+

      btn('external:work','Open Work'))+
      section('Agents working','<p class="vos-muted">Agent work details are available from the canonical Agents view. This Workspace does not create simulated agent identities.</p>'+btn('external:agents','Open Agents'))+
      section('Files & Knowledge','<p class="vos-muted">Files and Knowledge remain with their canonical authorities.</p>'+
      btn('files','Open Workspace Files')+btn('knowledge','Open Workspace Knowledge'))+
      section('Activity','<p class="vos-muted">View verified system activity in the Activity section.</p>'+
      btn('activity','Open Workspace Activity'))+'</div>';
  }
  function filesPage(){
    const query=state.fileQuery.trim().toLowerCase();
    const files=state.workspaceFiles.filter(file=>!query||[file.title,file.kind,file.project_name].join(' ').toLowerCase().includes(query));
    const rows=files.map(file=>'<article class="vos-list-row"><strong>'+esc(file.title)+'</strong>'+badge(file.kind)+'<span>'+esc(file.project_name)+'</span>'+btn('file-project:'+file.project_id,'Open Project Files','vos-link')+
      (file.directly_linked?btn('unlink-file:'+file.id,'Unlink','vos-link'):btn('link-file:'+file.id,'Link to Workspace','vos-link'))+'</article>').join('');
    const content=state.fileError?'<p class="vos-error" role="alert">'+esc(state.fileError)+'</p>':rows||'<p class="vos-muted">No matching files are available from this Workspace’s linked Projects.</p>';
    return workspaceHeader()+
      '<label class="vos-search">⌕ <input data-vos-input="files-search" aria-label="Search Workspace files" placeholder="Search files and linked Projects" value="'+esc(state.fileQuery)+'"></label>'+
      section('Files & Assets',content)+
      '<p class="vos-muted">File links point to canonical Project records. The Workspace does not copy or own file contents.</p>';
  }
  function knowledgePage(){
    const rows=state.knowledgeDocuments.map(document=>'<article class="vos-list-row"><strong>'+esc(document.title||document.filename||'Knowledge document')+'</strong>'+badge(document.access_class||'owner')+'<span>'+esc(document.filename||document.media_type||'Canonical Knowledge')+'</span>'+btn('open-knowledge:'+document.id,'Open','vos-link','aria-label="Open '+esc(document.title||document.filename||'Knowledge document')+' in Knowledge"')+btn('unlink-knowledge:'+(document.link_id||document.id),'Unlink','vos-link')+'</article>').join('');
    return workspaceHeader()+section('Canonical Knowledge',state.knowledgeError?'<p class="vos-error" role="alert">'+esc(state.knowledgeError)+'</p>':rows||'<p class="vos-muted">No Knowledge documents are linked to this Workspace yet.</p>',btn('new-knowledge-note','＋ New note','vos-primary')+btn('link-knowledge','＋ Link existing','vos-link'))+
      '<p class="vos-muted">Links reference existing Knowledge records. Content and access rules remain in the canonical Knowledge service.</p>'+btn('external:knowledge','Open Knowledge Library');
  }
  function activityPage(){
    const rows=state.activityEvents.map(item=>'<article class="vos-list-row"><strong>'+esc(item.action||'Project activity')+'</strong>'+badge(item.target_type||'recorded')+'<span>'+esc(item.project_name||'Linked Project')+'</span><span>'+esc(item.detail||'')+'</span><small>'+esc(item.actor||'owner')+' · '+esc(item.created_at||'')+'</small></article>').join('');
    return workspaceHeader()+section('Linked Project activity',state.activityError?'<p class="vos-error" role="alert">'+esc(state.activityError)+'</p>':rows||'<p class="vos-muted">No canonical activity has been recorded for this Workspace’s linked Projects yet.</p>')+
      '<p class="vos-muted">Events come from the canonical Project activity log and are limited to Projects linked to this Workspace.</p>';
  }
  function agentsPage(){
    const rows=state.agentTeams.flatMap(team=>team.members.map(member=>({project:team.project,member})));
    const content=state.agentTeamsError?'<div class="vos-error" role="alert">'+esc(state.agentTeamsError)+' '+btn('external:agents','Open Agents','vos-link')+'</div>':rows.length?rows.map(({project,member})=>'<article class="vos-list-row"><strong>'+esc(String(member.role||'Agent').replaceAll('_',' '))+(member.is_manager?' · Project manager':'')+'</strong>'+badge(member.state||'assigned')+'<span>'+esc(project.name)+'</span>'+(member.current_work_order_id?'<span>Work '+esc(member.current_work_order_id)+'</span>':'')+'</article>').join(''):'<p class="vos-muted">No Agent memberships are attached to this Workspace’s linked Projects yet. Add or manage teams in the canonical Agents module.</p>';
    return workspaceHeader()+section('Project team memberships',content,btn('external:agents','Open Agents','vos-link'))+'<p class="vos-muted">Memberships and worker state come from the canonical Agent Workforce service. This Workspace does not grant extra Agent permissions.</p>';
  }
  function workspaceSettingsPage(){
    const enabled=state.settingsModules||state.workspace?.enabled_modules||[];
    return workspaceHeader()+'<form id="vosWorkspaceModulesForm" class="vos-create-form"><h2>Workspace sections</h2>'+
      '<p class="vos-muted">Choose which sections appear in this Workspace. Hiding a section does not delete or change its canonical data.</p>'+
      '<div class="vos-module-choices">'+workspaceModules.map(([id,label])=>'<label class="vos-module-choice"><input type="checkbox" data-vos-module-setting="'+id+'" '+(enabled.includes(id)?'checked':'')+'><span><strong>'+esc(label)+'</strong><small>Show this section in Workspace navigation</small></span></label>').join('')+'</div>'+
      '<button class="vos-btn vos-primary" type="submit">Save Workspace sections</button></form>';
  }
  function studioPanel(panel,i){
    const match=panel.kind==='project'?(state.summary?.projects||[]).find(p=>p.id===panel.resource_id):null;
    const knowledge=panel.kind==='knowledge'?state.knowledgeDocuments.find(document=>String(document.id)===String(panel.resource_id)):null;
    const codeProject=panel.kind==='code'?(state.summary?.projects||[]).find(p=>p.id===panel.project_id):null;
    const codeFile=codeProject?.files?.find(file=>file.id===panel.resource_id&&file.kind==='deliverable');
    const threeD=panel.kind==='3d_preview'?state.threeDPreviews[panel.resource_id]:null;
    const threeDProject=panel.kind==='3d_preview'?(state.summary?.projects||[]).find(p=>p.id===panel.project_id):null;
    const diagramProject=panel.kind==='diagram'?(state.summary?.projects||[]).find(p=>p.id===panel.project_id):null;
    const diagramFile=diagramProject?.files?.find(file=>file.id===panel.resource_id&&file.kind==='deliverable'&&file.media_type==='application/json; charset=utf-8');
    const title=match?.name||knowledge?.title||threeD?.title||diagramFile?.title||codeFile?.title||panel.label||'Unavailable resource';
    const tasks=(match?.tasks||[]).slice(0,5);
    const files=(match?.files||[]).slice(0,4);
    const taskRows=tasks.map(task=>'<li><strong>'+esc(task.title||'Untitled task')+'</strong>'+badge(String(task.status||'planned').replaceAll('_',' '))+'<small>'+esc(task.owner||'Unassigned')+(task.due_date?' · Due '+esc(task.due_date):'')+'</small></li>').join('');
    const fileRows=files.map(file=>'<li><strong>'+esc(file.title||'Project file')+'</strong>'+badge(file.kind||'File')+'</li>').join('');
    return '<article class="vos-studio-panel" data-panel="'+i+'" draggable="true" aria-label="'+esc(title)+'; draggable Studio panel"><header><strong>'+esc(title)+'</strong>'+
      btn('focus:'+i,'⤢','vos-link','aria-label="Focus panel"')+
      btn('move:'+i,'↔','vos-link','aria-label="Move panel to next position"')+
      btn('remove:'+i,'×','vos-link','aria-label="Remove panel"')+'</header>'+
      '<p class="vos-muted">'+esc(panel.kind)+' · '+(match?'Linked canonical Project':knowledge?'Linked canonical Knowledge':threeD?.markup?'Canonical Visualize 3D · '+threeD.nodeCount+' nodes':diagramFile?'Canonical Project diagram · version '+Number(diagramFile.current_version||1):codeFile?'Canonical Project file · version '+Number(codeFile.current_version||1):'Resource not available')+'</p>'+
      (match?'<p>'+esc(match.description||'No project description is available.')+'</p>'+badge(match.status)+
        '<div class="vos-studio-data"><section><h3>Project plan</h3><p class="vos-muted">'+Number(match.done_count||0)+' of '+Number(match.task_count||tasks.length)+' tasks complete · '+Number(match.milestones?.length||0)+' milestones</p>'+
        (taskRows?'<ul>'+taskRows+'</ul>':'<p class="vos-muted">No canonical tasks are recorded yet.</p>')+btn('project-plan:'+match.id,'Open Project Plan →','vos-link')+'</section>'+
        '<section><h3>Project files</h3>'+(fileRows?'<ul>'+fileRows+'</ul>':'<p class="vos-muted">No files are attached to this Project.</p>')+btn('file-project:'+match.id,'Open Project Files →','vos-link')+'</section></div>'+
        btn('project:'+match.id,'Open Project Overview →','vos-link'):
      knowledge?'<p class="vos-muted">'+esc(knowledge.filename||knowledge.media_type||'Canonical Knowledge')+' · '+esc(knowledge.access_class||'owner')+'</p><p>Content stays in the canonical Knowledge library and is checked again when opened.</p>'+btn('open-knowledge:'+knowledge.id,'Open in Knowledge →','vos-link'):
      threeDProject?threeDPanelPreview(panel.resource_id,threeD):
      diagramFile?diagramPanelPreview(diagramProject.id,diagramFile):
      codeFile?'<p>Source stays in the linked Project’s versioned file store. Editing creates a new immutable version.</p>'+btn('edit-code:'+codeProject.id+':'+codeFile.id,'Edit source →','vos-link'):
      '<p class="vos-muted">This item is not currently reachable. No data has been copied.</p>')+'</article>';
  }
  function studioPage(){
    const panels=state.view?.layout?.panels||[];
    const narrowed=state.focusPanel===null?panels:panels.filter((_,i)=>i===state.focusPanel);
    let panelGrid='<div class="vos-empty">Your Studio is ready. Add an existing Project to the workbench.</div>';
    if(narrowed.length&&state.focusPanel===null&&state.layoutMode==='split'){
      const splitAt=Math.ceil(panels.length/2);
      const left=panels.slice(0,splitAt).map((panel,index)=>studioPanel(panel,index)).join('');
      const right=panels.slice(splitAt).map((panel,index)=>studioPanel(panel,index+splitAt)).join('')||'<p class="vos-muted vos-split-empty">Add another panel to use the second pane.</p>';
      panelGrid='<div class="vos-studio-grid vos-split" style="--vos-split-ratio:'+state.splitRatio+'%"><div class="vos-studio-split-pane">'+left+'</div><div class="vos-studio-split-divider" data-vos-splitter role="separator" tabindex="0" aria-orientation="vertical" aria-valuemin="30" aria-valuemax="70" aria-valuenow="'+state.splitRatio+'" aria-valuetext="Left pane '+state.splitRatio+' percent" aria-label="Resize split panes using arrow keys or drag"></div><div class="vos-studio-split-pane">'+right+'</div></div>';
    }else if(narrowed.length){
      panelGrid='<div class="vos-studio-grid '+(state.focusPanel!==null?'focused':state.layoutMode==='list'?'vos-list':'')+'">'+narrowed.map((panel,index)=>studioPanel(panel,state.focusPanel===null?index:state.focusPanel)).join('')+'</div>';
    }
    return workspaceHeader()+
      '<div class="vos-studio-toolbar">'+btn('add-panel','＋ Project','vos-primary')+btn('add-knowledge-panel','＋ Knowledge','vos-primary')+btn('new-code','＋ Code','vos-primary')+btn('new-diagram','＋ Diagram','vos-primary')+btn('new-3d','＋ 3D Preview','vos-primary')+
      btn('layout','Layout: '+esc(state.layoutMode))+
      btn('views','Views ▾')+btn('save-view','Save View')+
      (state.focusPanel!==null?btn('unfocus','Exit Focus'):'')+'</div>'+
      section('Open panels ('+panels.length+')',
      panelGrid)+
      (state.codeEditor?codeEditorForm():'')+(state.diagramEditor?diagramEditorForm():'')+(state.threeDChooser?threeDCreateForm():'')+
      '<p class="vos-muted">Choose grid, list or split view. Drag panels to reorder, or use Move panel to next position. Save View keeps the layout for this Workspace. Project, Knowledge, Code and Diagram panels reference canonical records; source edits create versioned Project files.</p>';
  }
  function parseDiagram(source){
    let graph;try{graph=JSON.parse(source);}catch{throw new Error('Diagram source must be valid JSON.');}
    if(!graph||graph.schema_version!==1||!Array.isArray(graph.nodes)||!Array.isArray(graph.edges)||graph.nodes.length<1||graph.nodes.length>50||graph.edges.length>100)throw new Error('Diagram needs schema_version 1, 1–50 nodes and no more than 100 connections.');
    const ids=new Set();
    for(const node of graph.nodes){if(!node||typeof node.id!=='string'||! /^[A-Za-z0-9_-]{1,40}$/.test(node.id)||ids.has(node.id))throw new Error('Diagram node IDs must be unique letters, numbers, underscores or hyphens.');if(typeof node.label!=='string'||!node.label.trim()||node.label.length>80||!Number.isFinite(node.x)||!Number.isFinite(node.y)||node.x<70||node.x>970||node.y<45||node.y>595)throw new Error('Each diagram node needs a short label and x/y positions within the canvas.');ids.add(node.id);}
    for(const edge of graph.edges){if(!edge||!ids.has(edge.from)||!ids.has(edge.to)||edge.label!=null&&(typeof edge.label!=='string'||edge.label.length>80))throw new Error('Each connection must point to existing nodes and have a short optional label.');}
    return graph;
  }
  function diagramSvg(graph,interactive=false){
    const nodes=new Map(graph.nodes.map(node=>[node.id,node]));
    const edges=graph.edges.map((edge,index)=>{
      const from=nodes.get(edge.from),to=nodes.get(edge.to),mx=(from.x+to.x)/2,my=(from.y+to.y)/2;
      const attributes=interactive?'data-vos-edge="'+index+'" tabindex="0" role="button" aria-pressed="'+(state.diagramSelectedEdge===index)+'" aria-label="Connection from '+esc(edge.from)+' to '+esc(edge.to)+'. Select to edit or delete."':'';
      return '<g '+attributes+'><path d="M '+from.x+' '+from.y+' L '+to.x+' '+to.y+'" marker-end="url(#vosArrow)"/><text x="'+mx+'" y="'+(my-8)+'">'+esc(edge.label||'')+'</text></g>';
    }).join('');
    const nodeMarkup=graph.nodes.map(node=>{
      const attributes=interactive?'data-vos-node="'+esc(node.id)+'" tabindex="0" role="button" aria-pressed="'+state.diagramSelectedNodes.includes(node.id)+'" aria-label="Node '+esc(node.label)+'. Select to edit or connect. Use arrow keys to reposition."':'';
      return '<g '+attributes+'><rect x="'+(node.x-70)+'" y="'+(node.y-28)+'" width="140" height="56" rx="10"/><text x="'+node.x+'" y="'+(node.y+5)+'">'+esc(node.label)+'</text></g>';
    }).join('');
    return '<svg viewBox="0 0 1040 640" role="img" aria-label="'+esc(graph.title||'Workspace diagram')+' preview"><defs><marker id="vosArrow" markerWidth="10" markerHeight="8" refX="8" refY="4" orient="auto"><path d="M 0 0 L 10 4 L 0 8 z"/></marker></defs><g class="vos-diagram-edges '+(interactive?'interactive':'')+'">'+edges+'</g><g class="vos-diagram-nodes '+(interactive?'interactive':'')+'">'+nodeMarkup+'</g></svg>';
  }
  function diagramPanelPreview(projectId,file){
    try{const source=state.diagramSources[file.id];if(!source)throw new Error('Diagram source is loading or unavailable.');const graph=parseDiagram(source);return '<div class="vos-diagram-preview">'+diagramSvg(graph)+'</div>'+btn('edit-diagram:'+projectId+':'+file.id,'Edit diagram →','vos-link');}
    catch{return '<p class="vos-muted">Diagram preview is loading or unavailable. Open the Project file to review it.</p>'+btn('edit-diagram:'+projectId+':'+file.id,'Open diagram source →','vos-link');}
  }
  async function loadDiagramSources(){
    state.diagramSources={};
    const related=new Set((state.workspace?.links||[]).filter(link=>link.kind==='project').map(link=>link.resource_id));
    const panels=(state.view?.layout?.panels||[]).filter(panel=>panel.kind==='diagram');
    await Promise.all(panels.map(async panel=>{
      const projectId=String(panel.project_id||''),project=(state.summary?.projects||[]).find(item=>item.id===projectId);
      const file=project?.files?.find(item=>item.id===panel.resource_id&&item.kind==='deliverable'&&item.media_type==='application/json; charset=utf-8');
      if(!project||!related.has(projectId)||!file)return;
      try{const response=await fetch('/iphone/api/projects/'+encodeURIComponent(projectId)+'/files/'+encodeURIComponent(file.id)+'/download',{credentials:'same-origin',headers:{Accept:'application/json'}});if(response.ok)state.diagramSources[file.id]=await response.text();}
      catch{}
    }));
  }
  let sceneRendererPromise=null;
  async function sceneRenderer(){
    if(window.VishnuVisualizeAdvanced?.scene3dMarkup)return window.VishnuVisualizeAdvanced.scene3dMarkup;
    if(!sceneRendererPromise){sceneRendererPromise=new Promise((resolve,reject)=>{const script=document.createElement('script');script.src='/iphone/visualize-advanced.js';script.onload=()=>window.VishnuVisualizeAdvanced?.scene3dMarkup?resolve(window.VishnuVisualizeAdvanced.scene3dMarkup):reject(new Error('Visualize 3D renderer is unavailable.'));script.onerror=()=>reject(new Error('Visualize 3D renderer could not be loaded.'));document.head.appendChild(script);});}
    return sceneRendererPromise;
  }
  async function load3DPreviews(){
    state.threeDPreviews={};
    const related=new Set((state.workspace?.links||[]).filter(link=>link.kind==='project').map(link=>link.resource_id));
    const panels=(state.view?.layout?.panels||[]).filter(panel=>panel.kind==='3d_preview');
    if(!panels.length)return;
    let render;
    try{render=await sceneRenderer();}
    catch(error){for(const panel of panels)state.threeDPreviews[panel.resource_id]={error:error.message||'3D preview is unavailable.'};return;}
    await Promise.all(panels.map(async panel=>{
      const projectId=String(panel.project_id||'');
      if(!projectId||!related.has(projectId)||(state.summary?.projects||[]).every(project=>project.id!==projectId))return;
      try{
        const data=await bridge().api('/visualizations/'+encodeURIComponent(panel.resource_id));
        const visual=data.visualization;
        if(!visual||visual.project_id!==projectId||visual.source_kind!=='project')throw new Error('This 3D view is not a visualization of the linked Project.');
        const scene=await bridge().api('/visualizations/'+encodeURIComponent(panel.resource_id)+'/scene?dimension=3d');
        state.threeDPreviews[panel.resource_id]={title:visual.title||'Project 3D preview',markup:render(scene),nodeCount:(scene.nodes||[]).length,edgeCount:(scene.edges||[]).length};
      }catch(error){state.threeDPreviews[panel.resource_id]={error:error.message||'3D preview is unavailable.'};}
    }));
  }
  function threeDPanelPreview(visualId,preview){
    if(!preview)return '<p class="vos-muted">3D preview is loading or its linked Project is unavailable.</p>'+btn('reload-3d:'+visualId,'Retry preview','vos-link');
    if(preview.error)return '<p class="vos-muted">'+esc(preview.error)+'</p>'+btn('reload-3d:'+visualId,'Retry preview','vos-link');
    return '<div class="vos-3d-preview">'+preview.markup+'</div><p class="vos-muted">Read-only projection of canonical Project nodes and relationships.</p>';
  }
  const initialDiagram=()=>JSON.stringify({schema_version:1,title:'Workspace diagram',nodes:[{id:'start',label:'Start',x:180,y:180},{id:'finish',label:'Finish',x:520,y:180}],edges:[{from:'start',to:'finish',label:'next'}]},null,2);
  function diagramEditorForm(){
    const editor=state.diagramEditor,projects=state.summary?.projects||[];
    return '<form id="vosDiagramEditorForm" class="vos-create-form"><h2>'+(editor.fileId?'Edit Workspace diagram':'Create Workspace diagram')+'</h2><p class="vos-muted">Drag nodes in the preview, or focus a node and use the arrow keys to arrange it. Select one node to rename or delete it; Shift-click or Shift+Enter on a second node to connect them. Select a connection to edit its label or remove it. Changes stay in the validated, versioned Project file.</p><label>Linked Project<select name="project_id" required '+(editor.fileId?'disabled':'')+'>'+projects.map(project=>'<option value="'+esc(project.id)+'" '+(project.id===editor.projectId?'selected':'')+'>'+esc(project.name)+'</option>').join('')+'</select></label><label>Diagram file<input name="title" maxlength="180" required value="'+esc(editor.title||'')+'" placeholder="architecture.diagram.json"></label><div class="vos-diagram-tools"><button class="vos-btn" type="button" data-vos="diagram-add-node">Add node</button><label>Selected node label<input type="text" data-vos-input="diagram-label" maxlength="80" disabled></label><button class="vos-btn" type="button" data-vos="diagram-apply-label" disabled>Apply label</button><button class="vos-btn" type="button" data-vos="diagram-delete-node" disabled>Delete node</button><button class="vos-btn" type="button" data-vos="diagram-connect-nodes" disabled>Connect selected nodes</button><button class="vos-btn" type="button" data-vos="diagram-clear-selection" disabled>Clear node selection</button><label>Selected connection label<input type="text" data-vos-input="diagram-edge-label" maxlength="80" disabled></label><button class="vos-btn" type="button" data-vos="diagram-apply-edge-label" disabled>Apply connection label</button><button class="vos-btn" type="button" data-vos="diagram-delete-edge" disabled>Delete connection</button></div><label>Diagram source<textarea name="content" data-vos-input="diagram-source" maxlength="1000000" required spellcheck="false" style="min-height:280px;font-family:ui-monospace,monospace">'+esc(editor.content||initialDiagram())+'</textarea></label><div data-vos-diagram-preview class="vos-diagram-preview" aria-live="polite"></div><p data-vos-diagram-status class="vos-muted" role="status">Select a node to edit it; select two nodes to connect them; select a connection to edit it.</p><p data-vos-diagram-error class="vos-error" role="status"></p><button class="vos-btn vos-primary" type="submit" '+(state.codeBusy?'disabled':'')+'>'+(state.codeBusy?'Saving…':'Save diagram version')+'</button> '+btn('cancel-code','Cancel')+'</form>';
  }
  function threeDCreateForm(){
    const projects=state.summary?.projects||[];
    return '<form id="vosThreeDCreateForm" class="vos-create-form"><h2>Create a 3D Project preview</h2><p class="vos-muted">This creates a canonical Visualize Project Map and shows its existing 3D projection. Workspace stores only the visualization and Project IDs.</p><label>Linked Project<select name="project_id" required>'+projects.map(project=>'<option value="'+esc(project.id)+'" '+(project.id===state.threeDProjectId?'selected':'')+'>'+esc(project.name)+'</option>').join('')+'</select></label><button class="vos-btn vos-primary" type="submit" '+(state.codeBusy?'disabled':'')+'>'+(state.codeBusy?'Creating…':'Create preview')+'</button> '+btn('cancel-3d','Cancel')+'</form>';
  }
  function updateDiagramPreview(){
    const preview=root.querySelector('[data-vos-diagram-preview]'),error=root.querySelector('[data-vos-diagram-error]'),source=root.querySelector('[data-vos-input="diagram-source"]')?.value;
    if(!preview||!error||source==null)return;
    try{preview.innerHTML=diagramSvg(parseDiagram(source),true);error.textContent='';updateDiagramTools();}
    catch(problem){preview.innerHTML='';error.textContent=problem.message||'Diagram preview is unavailable.';updateDiagramTools();}
  }
  function updateDiagramTools(){
    const source=root.querySelector('[data-vos-input="diagram-source"]'),label=root.querySelector('[data-vos-input="diagram-label"]'),edgeLabel=root.querySelector('[data-vos-input="diagram-edge-label"]');
    if(!source||!label||!edgeLabel)return;
    let graph;try{graph=parseDiagram(source.value);}catch{graph=null;}
    const existing=new Set((graph?.nodes||[]).map(node=>node.id));
    state.diagramSelectedNodes=state.diagramSelectedNodes.filter(id=>existing.has(id)).slice(-2);
    if(!graph||!Number.isInteger(state.diagramSelectedEdge)||state.diagramSelectedEdge<0||state.diagramSelectedEdge>=graph.edges.length)state.diagramSelectedEdge=null;
    const selected=state.diagramSelectedNodes.map(id=>graph?.nodes.find(node=>node.id===id)).filter(Boolean);
    const selectedEdge=state.diagramSelectedEdge===null?null:graph?.edges[state.diagramSelectedEdge];
    label.value=selected.length===1?selected[0].label:'';label.disabled=selected.length!==1;
    edgeLabel.value=selectedEdge?.label||'';edgeLabel.disabled=!selectedEdge;
    const disable=(selector,value)=>{const button=root.querySelector(selector);if(button)button.disabled=value;};
    disable('[data-vos="diagram-add-node"]',!graph||graph.nodes.length>=50);
    disable('[data-vos="diagram-apply-label"]',selected.length!==1);
    disable('[data-vos="diagram-delete-node"]',selected.length!==1||graph.nodes.length<=1);
    const edgeExists=selected.length===2&&graph.edges.some(edge=>edge.from===selected[0].id&&edge.to===selected[1].id);
    disable('[data-vos="diagram-connect-nodes"]',selected.length!==2||!graph||graph.edges.length>=100||edgeExists);
    disable('[data-vos="diagram-clear-selection"]',selected.length===0);
    disable('[data-vos="diagram-apply-edge-label"]',!selectedEdge);
    disable('[data-vos="diagram-delete-edge"]',!selectedEdge);
  }
  function selectDiagramNode(id,multi=false){
    state.diagramSelectedEdge=null;
    if(multi){
      const current=state.diagramSelectedNodes.indexOf(id);
      if(current>=0)state.diagramSelectedNodes.splice(current,1);
      else if(state.diagramSelectedNodes.length<2)state.diagramSelectedNodes.push(id);
      else state.diagramSelectedNodes=[state.diagramSelectedNodes[1],id];
    }else state.diagramSelectedNodes=[id];
    updateDiagramPreview();
    root.querySelector('[data-vos-node="'+CSS.escape(id)+'"]')?.focus({preventScroll:true});
    const status=root.querySelector('[data-vos-diagram-status]');
    if(status)status.textContent=state.diagramSelectedNodes.length===2?'Two nodes selected. Connect them in the selected order.':state.diagramSelectedNodes.length===1?'Node selected. Rename or delete it, or select a second node to connect.':'Node selection cleared.';
  }
  function selectDiagramEdge(index){
    state.diagramSelectedNodes=[];state.diagramSelectedEdge=index;updateDiagramPreview();
    root.querySelector('[data-vos-edge="'+index+'"]')?.focus({preventScroll:true});
    const status=root.querySelector('[data-vos-diagram-status]');if(status)status.textContent='Connection selected. Rename its label or delete it.';
  }
  function writeDiagramGraph(graph,message){
    const source=root.querySelector('[data-vos-input="diagram-source"]');if(!source)return false;
    try{const valid=parseDiagram(JSON.stringify(graph));source.value=JSON.stringify(valid,null,2);updateDiagramPreview();const status=root.querySelector('[data-vos-diagram-status]');if(status)status.textContent=message;return true;}
    catch(problem){const error=root.querySelector('[data-vos-diagram-error]');if(error)error.textContent=problem.message||'Diagram update is invalid.';return false;}
  }
  function codeEditorForm(){
    const editor=state.codeEditor;
    const projects=state.summary?.projects||[];
    const types=[['text/plain; charset=utf-8','Plain text'],['text/x-python; charset=utf-8','Python'],['application/javascript; charset=utf-8','JavaScript'],['application/typescript; charset=utf-8','TypeScript'],['text/html; charset=utf-8','HTML'],['text/css; charset=utf-8','CSS'],['application/json; charset=utf-8','JSON'],['text/markdown; charset=utf-8','Markdown']];
    return '<form id="vosCodeEditorForm" class="vos-create-form"><h2>'+(editor.fileId?'Edit Project source':'Create Project source')+'</h2>'+
      '<p class="vos-muted">This stores text as a versioned file in the selected canonical Project. It does not execute code.</p>'+
      '<label>Linked Project<select name="project_id" required '+(editor.fileId?'disabled':'')+'>'+projects.map(project=>'<option value="'+esc(project.id)+'" '+(project.id===editor.projectId?'selected':'')+'>'+esc(project.name)+'</option>').join('')+'</select></label>'+
      '<label>File name<input name="title" maxlength="180" required value="'+esc(editor.title||'')+'" placeholder="main.py"></label>'+
      '<label>File type<select name="media_type">'+types.map(([type,label])=>'<option value="'+type+'" '+(type===editor.mediaType?'selected':'')+'>'+label+'</option>').join('')+'</select></label>'+
      '<label>Source<textarea name="content" maxlength="1000000" required spellcheck="false" style="min-height:320px;font-family:ui-monospace,monospace">'+esc(editor.content||'')+'</textarea></label>'+
      '<button class="vos-btn vos-primary" type="submit" '+(state.codeBusy?'disabled':'')+'>'+(state.codeBusy?'Saving…':'Save version')+'</button> '+btn('cancel-code','Cancel')+'</form>';
  }
  function commandPalette(){
    if(!state.command)return '';
    const commands=[
      ['workspaces','Open Workspaces','Navigation','nav:workspaces'],
      ['create','Create Workspace','Create','create'],
      ['projects','Open Projects','Navigation','external:projects'],
      ['agents','Show active Agents','Agents','external:agents'],
      ['attention','Review pending approvals','Work','attention'],
      ['home','Go Home','Navigation','nav:home'],
      ['work','Open Work','Work','external:work'],
      ['knowledge','Open Knowledge','Navigation','external:knowledge'],
      ['settings','Open Settings','Settings','external:settings']
    ];
    state.workspaces.forEach(ws=>commands.push(['w'+ws.id,'Open '+ws.name,'Workspaces','open:'+ws.id]));
    const q=state.commandText.trim().toLowerCase();
    const normalizeIntent=value=>String(value||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
    const phrase=normalizeIntent(q);
    const intentCandidates=[];
    const addIntent=id=>{const command=commands.find(item=>item[0]===id);if(command&&!intentCandidates.some(item=>item[3]===command[3]))intentCandidates.push(command);};
    if(phrase){
      if(/\b(create|new|start|make|add)\b/.test(phrase)&&/\b(workspace|space)\b/.test(phrase))addIntent('create');
      else {
        const target=state.workspaces.find(ws=>phrase.includes(normalizeIntent(ws.name)));
        if(target)addIntent('w'+target.id);
        else if(/\b(project|projects)\b/.test(phrase))addIntent('projects');
        else if(/\b(agent|agents|workers)\b/.test(phrase))addIntent('agents');
        else if(/\b(approval|approvals|review|attention|pending)\b/.test(phrase))addIntent('attention');
        else if(/\b(knowledge|memory|memories)\b/.test(phrase))addIntent('knowledge');
        else if(/\b(setting|settings|preferences)\b/.test(phrase))addIntent('settings');
        else if(/\b(work|task|tasks|execution)\b/.test(phrase))addIntent('work');
        else if(/\b(home|dashboard|today)\b/.test(phrase))addIntent('home');
        else if(/\b(workspace|workspaces|space|spaces)\b/.test(phrase))addIntent('workspaces');
      }
    }
    const intentRows=intentCandidates.filter(([,label,category])=>state.commandFilter==='all'||category.toLowerCase()===state.commandFilter).map(([,label,category,action])=>
      '<button class="vos-list-row" data-vos="'+esc(action)+'" type="button"><strong>'+esc(label)+'</strong><span>Suggested destination</span><span>→</span></button>').join('');
    const visible=commands.filter(([id,label,category])=>
      (!q||[label,category].join(' ').toLowerCase().includes(q))&&
      (state.commandFilter==='all'||category.toLowerCase()===state.commandFilter));
    const actionByRecent={workspaces:'nav:workspaces','create-workspace':'create',projects:'external:projects',agents:'external:agents',attention:'attention',home:'nav:home',work:'external:work',knowledge:'external:knowledge',settings:'external:settings'};
    const recentRows=state.commandRecents.map(recent=>{
      const action=recent.command_id==='workspace'?'open:'+recent.target_id:actionByRecent[recent.command_id];
      if(!action)return '';
      const label=recent.command_id==='workspace'?'Open '+recent.workspace_name:({workspaces:'Open Workspaces','create-workspace':'Create Workspace',projects:'Open Projects',agents:'Show active Agents',attention:'Review pending approvals',home:'Go Home',work:'Open Work',knowledge:'Open Knowledge',settings:'Open Settings'})[recent.command_id];
      if(q&&!label.toLowerCase().includes(q))return '';
      return '<button class="vos-list-row" data-vos="'+esc(action)+'" type="button"><strong>'+esc(label)+'</strong><span>Recent</span><span>→</span></button>';
    }).join('');
    return '<div class="vos-command-backdrop" data-vos="close-command"><div class="vos-command-panel" role="dialog" aria-modal="true" aria-labelledby="vosCommandTitle" tabindex="-1">'+
      '<div class="vos-command-title"><h2 id="vosCommandTitle">Command Center</h2>'+btn('close-command','×','vos-icon-btn')+
      '<p>What do you want Vishnu to do?</p></div>'+
      '<label class="vos-search vos-command-input">&gt;_ <input data-vos-input="command" aria-label="Command" placeholder="What do you want Vishnu to do?" value="'+esc(state.commandText)+'" autocomplete="off"></label>'+
      '<p class="vos-muted">Phrase matching suggests safe destinations. Review and select a suggestion; this field does not execute arbitrary commands.</p>'+
      '<div class="vos-filters">'+['all','navigation','create','work','agents','workspaces'].map(x=>
        btn('command-filter:'+x,x[0].toUpperCase()+x.slice(1),state.commandFilter===x?'is-active':'')).join('')+'</div>'+
      (intentRows?section('Suggested actions',intentRows):'')+
      (recentRows?section('Recent commands',recentRows):'')+
      section('Commands',visible.length?visible.map(([id,label,category,action])=>
      '<button class="vos-list-row" data-vos="'+esc(action)+'" type="button"><strong>'+esc(label)+'</strong><span>'+esc(category)+'</span><span>→</span></button>').join(''):
      '<p class="vos-muted">No matching command. Use Global Search or Ask Vishnu for an open-ended request.</p>')+
      '</div></div>';
  }
  function attentionDialog(){
    if(!state.attentionOpen)return '';
    return '<div class="vos-command-backdrop" data-vos="close-attention"><div class="vos-command-panel" role="dialog" aria-modal="true" aria-labelledby="vosAttentionTitle">'+
      '<div class="vos-command-title"><h2 id="vosAttentionTitle">Needs your attention</h2>'+btn('close-attention','×','vos-icon-btn')+
      '<p>Verified pending items from Vishnu Work authority.</p></div>'+
      (state.attentionItems.length?state.attentionItems.map((item,index)=>
        '<button type="button" class="vos-list-row" data-vos="attention-item:'+index+'"><strong>'+
        esc(item.title||item.summary||item.label||'Attention item')+'</strong>'+
        '<span>'+esc(item.status||item.type||'Review')+'</span><span>→</span></button>').join(''):
        '<p class="vos-muted">There are no pending attention items.</p>')+
      '</div></div>';
  }
  function projectChooser(){
    if(!state.projectChoices)return '';
    const rows=state.projectChoices.map(project=>'<button type="button" class="vos-list-row" data-vos="link-project-id:'+esc(project.id)+'"><strong>'+esc(project.name||'Untitled Project')+'</strong><span>'+esc(project.description||project.goal||project.status||'Canonical Project')+'</span><span>→</span></button>').join('');
    return '<div class="vos-command-backdrop" data-vos="close-link-project"><div class="vos-command-panel" role="dialog" aria-modal="true" aria-labelledby="vosLinkProjectTitle"><div class="vos-command-title"><h2 id="vosLinkProjectTitle">Link an existing Project</h2>'+btn('close-link-project','×','vos-icon-btn')+'<p>Choose which canonical Project belongs in this Workspace. Its data stays in the Project.</p></div>'+(rows||'<p class="vos-muted">There are no Projects available to link.</p>')+'</div></div>';
  }
  function knowledgeChooser(){
    if(!state.knowledgeChoices)return '';
    const query=state.knowledgeQuery.trim().toLowerCase();
    const visible=state.knowledgeChoices.filter(document=>!query||[document.title,document.filename,document.media_type,document.source].join(' ').toLowerCase().includes(query));
    const rows=visible.map(document=>'<button type="button" class="vos-list-row" data-vos="link-knowledge-id:'+esc(document.id)+'"><strong>'+esc(document.title||document.filename||'Knowledge document')+'</strong><span>'+esc(document.filename||document.media_type||'Canonical Knowledge')+'</span>'+badge(document.access_class||'owner')+'<span>→</span></button>').join('');
    const empty=state.knowledgeChoices.length?'No Knowledge records match your search.':'No unlinked Knowledge records are available.';
    return '<div class="vos-command-backdrop" data-vos="close-knowledge"><div class="vos-command-panel" role="dialog" aria-modal="true" aria-labelledby="vosKnowledgeTitle"><div class="vos-command-title"><h2 id="vosKnowledgeTitle">Link canonical Knowledge</h2>'+btn('close-knowledge','×','vos-icon-btn')+'<p>Choose an accessible Knowledge record. It stays in its existing authority.</p><label class="vos-search">⌕ <input data-vos-input="knowledge-search" aria-label="Search Knowledge" placeholder="Search titles and filenames" value="'+esc(state.knowledgeQuery)+'"></label></div>'+(rows||'<p class="vos-muted">'+empty+'</p>')+'</div></div>';
  }
  function render(){
    if(root.classList.contains('vos-hidden'))return;
    const content=state.page==='workspaces'?workspacesPage():state.page==='create'?createPage():
      state.page==='overview'?summaryPage():state.page==='files'?filesPage():state.page==='agents'?agentsPage():state.page==='knowledge'?knowledgePage():state.page==='activity'?activityPage():state.page==='settings'?workspaceSettingsPage():studioPage();
    root.innerHTML=nav()+'<div class="vos-main">'+
      '<div class="vos-mobile-header">'+btn('menu','☰','vos-icon-btn')+'<strong>V I S H N U</strong>'+
      btn('command','⌕','vos-icon-btn')+'</div>'+
      header()+'<main class="vos-page">'+loading()+error()+content+'</main></div>'+mobileNav()+commandPalette()+attentionDialog()+projectChooser()+knowledgeChooser();
    const focused=root.querySelector('[data-vos-input="command"]');
    if(state.command&&focused)focused.focus();
    if(state.diagramEditor)updateDiagramPreview();
  }
  function show(page){
    state.page=page;
    root.classList.remove('vos-hidden','vos-command-only');
    document.body.classList.add('vos-active');
    render();
  }
  function hide(){
    root.classList.add('vos-hidden');
    root.classList.remove('vos-command-only');
    document.body.classList.remove('vos-active');
    state.command=false;
  }
  function openCommand(){
    const hidden=root.classList.contains('vos-hidden');
    if(hidden){root.classList.remove('vos-hidden');root.classList.add('vos-command-only');}
    state.command=true;state.commandText='';state.commandFilter='all';render();
    api('/commands/recent').then(result=>{state.commandRecents=result.commands||[];if(state.command)render();}).catch(()=>{state.commandRecents=[];});
  }
  function closeCommand(){
    state.command=false;
    if(root.classList.contains('vos-command-only'))hide();else render();
  }
  async function refresh(selectFirst=false){
    state.loading=true;state.error='';render();
    try{
      const result=await api('');
      state.workspaces=result.workspaces||[];
      if(selectFirst&&!state.selected)state.selected=state.workspaces[0]?.id||null;
    }catch(error){state.error=error.message||'Workspaces could not be loaded';}
    finally{state.loading=false;render();}
  }
  async function openWorkspace(id, page='overview'){
    state.error='';state.loading=true;state.selected=id;
    state.page=page;root.classList.remove('vos-command-only','vos-hidden');
    document.body.classList.add('vos-active');render();
    try{
      const result=await api('/'+encodeURIComponent(id)+'/summary');
      state.workspace=result.workspace;state.summary=result;
      state.settingsModules=[...(state.workspace.enabled_modules||workspaceModules.map(([key])=>key))];
      const related=new Set((state.workspace.links||[]).filter(l=>l.kind==='project').map(l=>l.resource_id));
      state.workError='';
      const [workResponse,attentionResponse]=await Promise.allSettled([
        bridge().api('/work/summary'),bridge().api('/work/attention')
      ]);
      if(workResponse.status==='fulfilled'){
        state.workOrders=(workResponse.value.work_orders||[]).filter(w=>related.has(w.project_id)&&
          !['COMPLETED','CANCELLED'].includes(String(w.status||'').toUpperCase()));
      }else{state.workOrders=[];state.workError='Live Work is currently unavailable.';}
      if(attentionResponse.status==='fulfilled'){
        const snapshot=attentionResponse.value;
        state.attentionItems=Array.isArray(snapshot.items)?snapshot.items:[];
        state.attentionCount=Number(snapshot.counts?.total||state.attentionItems.length);
      }else{state.attentionItems=[];state.attentionCount=0;}

      state.agentTeams=[];state.agentTeamsError='';
      if(page==='agents'){
        try{
          state.agentTeams=await Promise.all((result.projects||[]).map(async project=>{
            const team=await bridge().api('/agents/projects/'+encodeURIComponent(project.id)+'/team');
            return {project,members:team.members||[]};
          }));
        }catch(error){state.agentTeamsError=error.message||'Agent team data is unavailable.';}
      }

      state.knowledgeError='';
      if(page==='knowledge'){
        try{const linked=await api('/'+encodeURIComponent(id)+'/knowledge');state.knowledgeDocuments=linked.documents||[];}
        catch(error){state.knowledgeDocuments=[];state.knowledgeError=error.message||'Workspace Knowledge is unavailable.';}
      }
      state.fileError='';
      if(page==='files'){
        try{const result=await api('/'+encodeURIComponent(id)+'/files');state.workspaceFiles=result.files||[];}
        catch(error){state.workspaceFiles=[];state.fileError=error.message||'Workspace files are unavailable.';}
      }
      state.activityError='';
      if(page==='activity'){
        try{const feed=await api('/'+encodeURIComponent(id)+'/activity?limit=100');state.activityEvents=feed.activities||[];}
        catch(error){state.activityEvents=[];state.activityError=error.message||'Workspace activity is unavailable.';}
      }

      if(page==='studio'){
        const loaded=await api('/'+encodeURIComponent(id)+'/studio/views');
        state.views=loaded.views||[];
        state.view=state.views[0]||null;
        state.layoutMode=['grid','list','split'].includes(state.view?.layout?.mode)?state.view.layout.mode:'grid';
        state.splitRatio=Number.isInteger(state.view?.layout?.split_ratio)&&state.view.layout.split_ratio>=30&&state.view.layout.split_ratio<=70?state.view.layout.split_ratio:50;
        state.focusPanel=null;
        try{const linked=await api('/'+encodeURIComponent(id)+'/knowledge');state.knowledgeDocuments=linked.documents||[];state.knowledgeError='';}
        catch(error){state.knowledgeDocuments=[];state.knowledgeError=error.message||'Linked Knowledge is unavailable in Studio.';}
        await loadDiagramSources();
        await load3DPreviews();
      }
    }catch(error){state.error=error.message||'Workspace unavailable';}
    finally{state.loading=false;render();}
  }
  async function perform(action){
    if(state.command){
      const recentAction={
        'nav:workspaces':{command_id:'workspaces'},create:{command_id:'create-workspace'},
        'external:projects':{command_id:'projects'},'external:agents':{command_id:'agents'},
        attention:{command_id:'attention'},'nav:home':{command_id:'home'},
        'external:work':{command_id:'work'},'external:knowledge':{command_id:'knowledge'},
        'external:settings':{command_id:'settings'}
      }[action];
      const payload=action.startsWith('open:')?{command_id:'workspace',target_id:action.slice(5)}:recentAction;
      if(payload)api('/commands/recent',{method:'POST',body:JSON.stringify(payload)}).then(result=>{state.commandRecents=result.commands||[];if(state.command)render();}).catch(()=>{});
    }
    if(action==='reload'){if(['studio','overview','files','agents','knowledge','activity'].includes(state.page)&&state.workspace)return openWorkspace(state.workspace.id,state.page);return refresh();}
    if(action==='command'){openCommand();return;}
    if(action==='close-command'){closeCommand();return;}
    if(action==='back'||action==='workspace-list'||action==='workspaces'){state.command=false;show('workspaces');return refresh();}
    if(action==='create'){state.command=false;state.template='blank';state.enabledModules=[...templateModules.blank];state.draft={name:'',description:''};state.createRequestId=null;show('create');return;}
    if(action==='overview'||action==='studio'){return openWorkspace(state.workspace.id,action);}
    if(action==='knowledge'){return openWorkspace(state.workspace.id,'knowledge');}
    if(action==='activity'){return openWorkspace(state.workspace.id,'activity');}
    if(action.startsWith('link-file:')||action.startsWith('unlink-file:')){
      const link=action.startsWith('link-file:'),fileId=action.slice(link?10:12);
      try{
        await api('/'+encodeURIComponent(state.workspace.id)+'/links'+(link?'':'/file/'+encodeURIComponent(fileId)),{
          method:link?'POST':'DELETE',...(link?{body:JSON.stringify({kind:'file',resource_id:fileId})}:{})
        });
        await openWorkspace(state.workspace.id,'files');
      }catch(error){state.fileError=error.message||'Workspace file link could not be changed';render();}
      return;
    }
    if(action==='settings'&&state.workspace){state.settingsModules=[...(state.workspace.enabled_modules||[])];state.page='settings';render();return;}
    if(action==='files'){return openWorkspace(state.workspace.id,'files');}
    if(action==='agents'){return openWorkspace(state.workspace.id,'agents');}
    if(action==='attention'){
      state.command=false;state.attentionOpen=true;render();return;
    }
    if(action==='close-attention'){state.attentionOpen=false;render();return;}
    if(action==='close-link-project'){state.projectChoices=null;render();return;}
    if(action==='close-knowledge'){state.knowledgeChoices=null;render();return;}
    if(action.startsWith('attention-item:')){
      const selected=state.attentionItems[Number(action.slice(15))];
      state.attentionOpen=false;hide();
      const opened=await window.__vishnuGlobalWorkAwareness?.openAttention?.(selected);
      if(!opened)bridge()?.openModule?.('projects');
      return;
    }
    if(action.startsWith('work-project:')){
      hide();const projectId=action.slice(13);
      if(typeof window.openProject==='function'){
        await bridge()?.openModule?.('projects');
        await window.openProject(projectId,'live');
      }else bridge()?.openModule?.('projects');
      return;
    }
    if(action.startsWith('file-project:')){
      hide();const projectId=action.slice(13);
      if(typeof window.openProject==='function'){
        await bridge()?.openModule?.('projects');
        await window.openProject(projectId,'files');
      }else bridge()?.openModule?.('projects');
      return;
    }
    if(action==='menu'){hide();document.getElementById('historyButton')?.click();return;}
    if(action==='ask'){
      const text=root.querySelector('[data-vos-input="ask"]')?.value?.trim();
      if(text){hide();bridge()?.openModule?.('home');bridge()?.setDraft?.(text);}
      return;
    }
    if(action==='ask-template'){
      const text=root.querySelector('[data-vos-input="description-ai"]')?.value?.trim();
      if(!text){state.error='Describe what you want to build first.';render();return;}
      hide();bridge()?.openModule?.('home');
      bridge()?.setDraft?.('Help me choose a Vishnu Workspace template and structure for: '+text);
      return;
    }
    if(action.startsWith('choose-cover:')){
      const workspaceId=action.slice(13),input=[...root.querySelectorAll('[data-vos-cover]')].find(item=>item.dataset.vosCover==='workspace:'+workspaceId||item.dataset.vosCover==='selected:'+workspaceId);
      input?.click();return;
    }
    if(action.startsWith('clear-cover:')){
      const workspaceId=action.slice(12);if(!workspaceId)return;
      try{await api('/'+encodeURIComponent(workspaceId)+'/cover',{method:'DELETE'});await refresh();}
      catch(error){state.error=error.message||'Cover image could not be removed';render();}
      return;
    }
    if(action==='add-panel'||action==='add-knowledge-panel'){
      const projects=state.summary?.projects||[];
      const panels=state.view?.layout?.panels||[];
      const addKnowledge=action==='add-knowledge-panel';
      const remainingProject=addKnowledge?null:projects.find(project=>!panels.some(panel=>panel.kind==='project'&&panel.resource_id===project.id));
      const remainingKnowledge=addKnowledge?state.knowledgeDocuments.find(document=>!panels.some(panel=>panel.kind==='knowledge'&&String(panel.resource_id)===String(document.id))):null;
      if(!remainingProject&&!remainingKnowledge){state.error=addKnowledge?'Link a Knowledge record to this Workspace before adding a Knowledge panel.':'Link a Project to this Workspace before adding a Project panel.';render();return;}
      if(!state.view)state.view={name:'Default',layout:{panels:[]}};
      state.view.layout.panels.push(addKnowledge?{kind:'knowledge',resource_id:remainingKnowledge.id}:{kind:'project',resource_id:remainingProject.id});
      state.error='';render();return;
    }
    if(action==='new-3d'){
      const project=state.summary?.projects?.[0];
      if(!project){state.error='Link an active Project to this Workspace before creating a 3D preview.';render();return;}
      state.threeDProjectId=project.id;state.threeDChooser=true;state.error='';render();return;
    }
    if(action==='cancel-3d'){state.threeDChooser=false;render();return;}
    if(action.startsWith('reload-3d:')){await load3DPreviews();render();return;}
    if(action==='cancel-code'){state.codeEditor=null;state.diagramEditor=null;state.diagramSelectedNodes=[];state.error='';render();return;}
    if(action.startsWith('diagram-')&&state.diagramEditor){
      const source=root.querySelector('[data-vos-input="diagram-source"]');if(!source)return;
      let graph;try{graph=parseDiagram(source.value);}catch(error){const status=root.querySelector('[data-vos-diagram-error]');if(status)status.textContent=error.message;return;}
      const selected=state.diagramSelectedNodes.slice();
      if(action==='diagram-add-node'){
        if(graph.nodes.length>=50)return;
        let index=graph.nodes.length+1,id='node-'+index;while(graph.nodes.some(node=>node.id===id)){index++;id='node-'+index;}
        const slot=graph.nodes.length;graph.nodes.push({id,label:'New node '+index,x:100+(slot%4)*230,y:100+(Math.floor(slot/4)%4)*130});
        state.diagramSelectedEdge=null;state.diagramSelectedNodes=[id];writeDiagramGraph(graph,'Node added. Rename or move it, then save the diagram version.');return;
      }
      if(action==='diagram-clear-selection'){state.diagramSelectedNodes=[];state.diagramSelectedEdge=null;updateDiagramPreview();const status=root.querySelector('[data-vos-diagram-status]');if(status)status.textContent='Selection cleared.';return;}
      if(action==='diagram-apply-label'){
        if(selected.length!==1)return;
        const node=graph.nodes.find(item=>item.id===selected[0]),label=String(root.querySelector('[data-vos-input="diagram-label"]')?.value||'').trim();
        if(!node||!label||label.length>80){const status=root.querySelector('[data-vos-diagram-error]');if(status)status.textContent='Choose a selected node and enter a label of 1–80 characters.';return;}
        node.label=label;writeDiagramGraph(graph,'Node renamed. Save diagram version to keep this change.');return;
      }
      if(action==='diagram-delete-node'){
        if(selected.length!==1)return;
        graph.nodes=graph.nodes.filter(node=>node.id!==selected[0]);graph.edges=graph.edges.filter(edge=>edge.from!==selected[0]&&edge.to!==selected[0]);state.diagramSelectedNodes=[];state.diagramSelectedEdge=null;
        writeDiagramGraph(graph,'Node and its connections removed. Save diagram version to keep this change.');return;
      }
      if(action==='diagram-connect-nodes'){
        if(selected.length!==2||graph.edges.length>=100)return;
        if(graph.edges.some(edge=>edge.from===selected[0]&&edge.to===selected[1]))return;
        graph.edges.push({from:selected[0],to:selected[1],label:''});state.diagramSelectedNodes=[];state.diagramSelectedEdge=graph.edges.length-1;
        writeDiagramGraph(graph,'Connection added. You can label it now or save the diagram version.');return;
      }
      if(action==='diagram-apply-edge-label'){
        const edge=state.diagramSelectedEdge===null?null:graph.edges[state.diagramSelectedEdge],label=String(root.querySelector('[data-vos-input="diagram-edge-label"]')?.value||'').trim();
        if(!edge||label.length>80){const error=root.querySelector('[data-vos-diagram-error]');if(error)error.textContent='Choose a connection and enter a label of up to 80 characters.';return;}
        edge.label=label;writeDiagramGraph(graph,'Connection label updated. Save diagram version to keep this change.');return;
      }
      if(action==='diagram-delete-edge'){
        if(state.diagramSelectedEdge===null||!graph.edges[state.diagramSelectedEdge])return;
        graph.edges.splice(state.diagramSelectedEdge,1);state.diagramSelectedEdge=null;
        writeDiagramGraph(graph,'Connection removed. Save diagram version to keep this change.');return;
      }
    }
    if(action==='new-diagram'){
      const project=state.summary?.projects?.[0];
      if(!project){state.error='Link an active Project to this Workspace before creating a diagram.';render();return;}
      state.diagramSelectedNodes=[];state.diagramSelectedEdge=null;state.diagramEditor={projectId:project.id,fileId:null,title:'workspace-diagram.json',content:initialDiagram()};state.error='';render();return;
    }
    if(action.startsWith('edit-diagram:')){
      const [,projectId,fileId]=action.split(':');
      const project=state.summary?.projects?.find(item=>item.id===projectId);
      const file=project?.files?.find(item=>item.id===fileId&&item.kind==='deliverable'&&item.media_type==='application/json; charset=utf-8');
      if(!project||!file||!(state.workspace?.links||[]).some(link=>link.kind==='project'&&link.resource_id===projectId)){state.error='That diagram is no longer available through a linked Project.';render();return;}
      try{
        const response=await fetch('/iphone/api/projects/'+encodeURIComponent(projectId)+'/files/'+encodeURIComponent(fileId)+'/download',{credentials:'same-origin',headers:{Accept:'application/json'}});
        if(!response.ok)throw new Error(response.status===401||response.status===403?'Project access is no longer available.':'Diagram source could not be loaded.');
        const content=await response.text();parseDiagram(content);
        state.diagramSelectedNodes=[];state.diagramSelectedEdge=null;state.diagramSources[fileId]=content;state.diagramEditor={projectId,fileId,title:file.title,content};state.error='';render();
      }catch(error){state.error=error.message||'Diagram source could not be loaded';render();}
      return;
    }
    if(action==='new-code'){
      const project=state.summary?.projects?.[0];
      if(!project){state.error='Link an active Project to this Workspace before creating a source file.';render();return;}
      state.codeEditor={projectId:project.id,fileId:null,title:'',content:'',mediaType:'text/plain; charset=utf-8'};state.error='';render();return;
    }
    if(action.startsWith('edit-code:')){
      const [,projectId,fileId]=action.split(':');
      const project=state.summary?.projects?.find(item=>item.id===projectId);
      const file=project?.files?.find(item=>item.id===fileId&&item.kind==='deliverable');
      if(!project||!file){state.error='That source file is no longer available through a linked Project.';render();return;}
      try{
        const response=await fetch('/iphone/api/projects/'+encodeURIComponent(projectId)+'/files/'+encodeURIComponent(fileId)+'/download',{credentials:'same-origin',headers:{Accept:'text/plain'}});
        if(!response.ok)throw new Error(response.status===401||response.status===403?'Project access is no longer available.':'Project source could not be loaded.');
        const content=await response.text();
        state.codeEditor={projectId,fileId,title:file.title,content,mediaType:file.media_type||'text/plain; charset=utf-8'};state.error='';render();
      }catch(error){state.error=error.message||'Project source could not be loaded';render();}
      return;
    }
    if(action==='save-view'){
      if(!state.workspace)return;
      const body={name:state.view?.name||'Default',layout:{...(state.view?.layout||{panels:[]}),mode:state.layoutMode,split_ratio:state.splitRatio}};
      try{
        const path='/'+encodeURIComponent(state.workspace.id)+'/studio/views';
        const edit=Boolean(state.view?.id);
        const result=await api(path+(edit?'/'+encodeURIComponent(state.view.id):''),{
          method:edit?'PUT':'POST',body:JSON.stringify(body)});
        state.view=result.view;state.views=state.views.filter(v=>v.id!==result.view.id);state.views.unshift(result.view);state.error='';render();
      }catch(error){state.error=error.message;render();}
      return;
    }
    if(action==='views'){
      if(!state.views.length){state.error='No saved views yet. Add panels and select Save View.';render();return;}
      const index=state.views.findIndex(x=>x.id===state.view?.id);
      state.view=state.views[(index+1)%state.views.length];state.layoutMode=['grid','list','split'].includes(state.view?.layout?.mode)?state.view.layout.mode:'grid';state.splitRatio=Number.isInteger(state.view?.layout?.split_ratio)&&state.view.layout.split_ratio>=30&&state.view.layout.split_ratio<=70?state.view.layout.split_ratio:50;state.focusPanel=null;await loadDiagramSources();await load3DPreviews();render();return;
    }
    if(action==='layout'){const modes=['grid','list','split'],current=modes.indexOf(state.layoutMode);state.layoutMode=modes[(current+1)%modes.length];render();return;}
    if(action==='unfocus'){state.focusPanel=null;render();return;}
    if(action==='link-project'){
      try{
        const result=await bridge().api('/projects');
        const rows=result.projects||result.items||[];
        state.projectChoices=rows.filter(project=>!(state.workspace.links||[]).some(link=>link.kind==='project'&&link.resource_id===project.id));
        if(!state.projectChoices.length)state.error='No unlinked Projects found. Create one in the Projects section first.';
        render();
      }catch(error){state.error=error.message||'Could not link Project';render();}
      return;
    }
    if(action==='link-knowledge'){
      try{
        const result=await api('/resources/knowledge');
        const linked=new Set((state.workspace?.links||[]).filter(link=>link.kind==='knowledge').map(link=>link.resource_id));
        state.knowledgeChoices=(result.documents||[]).filter(document=>!linked.has(document.id));
        state.knowledgeQuery='';
        render();
      }catch(error){state.error=error.message||'Knowledge records could not be loaded';render();}
      return;
    }
    if(action.startsWith('link-knowledge-id:')){
      const documentId=action.slice(18);
      if(!state.knowledgeChoices?.some(document=>document.id===documentId))return;
      state.knowledgeChoices=null;state.knowledgeQuery='';
      try{
        await api('/'+encodeURIComponent(state.workspace.id)+'/links',{method:'POST',body:JSON.stringify({kind:'knowledge',resource_id:documentId})});
        await openWorkspace(state.workspace.id,'knowledge');
      }catch(error){state.error=error.message||'Knowledge could not be linked';render();}
      return;
    }
    if(action==='new-knowledge-note'){
      const workspaceId=state.workspace?.id;
      if(!workspaceId)return;
      hide();
      try{
        await bridge()?.openModule?.('knowledge');
        if(typeof window.openKnowledgeNoteEditor!=='function')throw new Error('The canonical Knowledge note editor is unavailable.');
        await window.openKnowledgeNoteEditor(null,{onSaved:async document=>{
          if(!document?.id)throw new Error('Knowledge did not return the saved note ID.');
          await api('/'+encodeURIComponent(workspaceId)+'/links',{method:'POST',body:JSON.stringify({kind:'knowledge',resource_id:document.id})});
          await openWorkspace(workspaceId,'knowledge');
        }});
      }catch(error){
        await bridge()?.openModule?.('knowledge');
        window.showToast?.(error.message||'The new Knowledge note could not be linked to this Workspace.');
      }
      return;
    }
    if(action.startsWith('unlink-knowledge:')){
      const documentId=action.slice(17);
      try{
        await api('/'+encodeURIComponent(state.workspace.id)+'/links/knowledge/'+encodeURIComponent(documentId),{method:'DELETE'});
        await openWorkspace(state.workspace.id,'knowledge');
      }catch(error){state.error=error.message||'Knowledge could not be unlinked';render();}
      return;
    }
    if(action.startsWith('open-knowledge:')){
      const documentId=action.slice(15);
      if(!state.knowledgeDocuments.some(document=>String(document.id)===documentId))return;
      hide();
      await bridge()?.openModule?.('knowledge');
      if(typeof window.openKnowledgeDetail==='function')await window.openKnowledgeDetail(documentId);
      return;
    }
    if(action.startsWith('link-project-id:')){
      const projectId=action.slice(16);
      if(!state.projectChoices?.some(project=>project.id===projectId))return;
      state.projectChoices=null;
      try{
        await api('/'+encodeURIComponent(state.workspace.id)+'/links',{method:'POST',body:JSON.stringify({kind:'project',resource_id:projectId})});
        await openWorkspace(state.workspace.id,state.page);
      }catch(error){state.error=error.message||'Could not link Project';render();}
      return;
    }
    if(action.startsWith('focus:')){state.focusPanel=Number(action.split(':')[1]);render();return;}
    if(action.startsWith('remove:')){
      const n=Number(action.split(':')[1]);state.view?.layout?.panels?.splice(n,1);state.focusPanel=null;render();return;
    }
    if(action.startsWith('move:')){
      const n=Number(action.split(':')[1]),p=state.view?.layout?.panels||[];
      if(p.length>1){const target=(n+1)%p.length;[p[n],p[target]]=[p[target],p[n]];}render();return;
    }
    if(action.startsWith('nav:')){
      state.command=false;const name=action.slice(4);
      if(name==='workspaces')return show('workspaces'),refresh();
      if(name==='create')return show('create');
      hide();bridge()?.openModule?.(name==='work'?'projects':name==='more'?'home':name);
      return;
    }
    if(action.startsWith('external:')){
      const destination=action.slice(9)==='work'?'projects':action.slice(9);
      hide();
      if(destination==='agents'){
        if(typeof window.vishnuHistoryBridge?.navigate==='function')await window.vishnuHistoryBridge.navigate('agents');
        else location.assign('/iphone/agents.html');
        return;
      }
      bridge()?.openModule?.(destination);return;
    }
    if(action.startsWith('open:')){state.command=false;return openWorkspace(action.slice(5));}
    if(action.startsWith('project:')){
      hide();const id=action.slice(8);if(window.openProject){await bridge()?.openModule?.('projects');await window.openProject(id)}
      else bridge()?.openModule?.('projects');
      return;
    }
    if(action.startsWith('project-plan:')){
      hide();const id=action.slice(13);if(window.openProject){await bridge()?.openModule?.('projects');await window.openProject(id,'plan')}
      else bridge()?.openModule?.('projects');
      return;
    }
    if(action.startsWith('select:')){state.selected=action.slice(7);render();return;}
    if(action.startsWith('filter:')){state.filter=action.slice(7);render();return;}
    if(action.startsWith('template:')){state.template=action.slice(9);state.enabledModules=[...(templateModules[state.template]||templateModules.blank)];render();return;}
    if(action.startsWith('command-filter:')){state.commandFilter=action.slice(15);render();return;}
    if(action.startsWith('pin:')||action.startsWith('archive:')){
      const pin=action.startsWith('pin:'),id=action.slice(pin?4:8);
      const ws=state.workspaces.find(w=>w.id===id);if(!ws)return;
      try{
        await api('/'+encodeURIComponent(id),{method:'PATCH',body:JSON.stringify(pin?{pinned:!ws.pinned}:
          {status:ws.status==='archived'?'active':'archived'})});
        await refresh();
      }catch(error){state.error=error.message;render();}
    }
  }
  document.addEventListener('click',event=>{
    const navTarget=event.target.closest('[data-app-module="labs"]');
    if(navTarget&&!root.contains(navTarget)){
      event.preventDefault();event.stopImmediatePropagation();
      show('workspaces');refresh(true);return;
    }
    if(root.classList.contains('vos-hidden'))return;
    const button=event.target.closest('[data-vos]');
    if(!button||!root.contains(button))return;
    if(button.classList.contains('vos-command-backdrop')&&event.target.closest('.vos-command-panel'))return;
    event.preventDefault();event.stopPropagation();
    perform(button.dataset.vos);
  },true);
  root.addEventListener('dragstart',event=>{
    const panel=event.target.closest('.vos-studio-panel');
    if(!panel||state.page!=='studio'||!event.dataTransfer)return;
    event.dataTransfer.effectAllowed='move';
    event.dataTransfer.setData('text/plain',panel.dataset.panel||'');
    root.classList.add('vos-studio-dragging');
  });
  root.addEventListener('dragover',event=>{
    const panel=event.target.closest('.vos-studio-panel');
    if(!panel||!root.classList.contains('vos-studio-dragging'))return;
    event.preventDefault();
    if(event.dataTransfer)event.dataTransfer.dropEffect='move';
  });
  root.addEventListener('drop',event=>{
    const panel=event.target.closest('.vos-studio-panel');
    if(!panel||!root.classList.contains('vos-studio-dragging'))return;
    event.preventDefault();
    const panels=state.view?.layout?.panels||[];
    const from=Number(event.dataTransfer?.getData('text/plain'));
    const to=Number(panel.dataset.panel);
    if(Number.isInteger(from)&&Number.isInteger(to)&&from>=0&&to>=0&&from<panels.length&&to<panels.length&&from!==to){
      const [moved]=panels.splice(from,1);
      panels.splice(to,0,moved);
      state.focusPanel=null;
      render();
    }
    root.classList.remove('vos-studio-dragging');
  });
  root.addEventListener('dragend',()=>root.classList.remove('vos-studio-dragging'));
  root.addEventListener('submit',async event=>{
    if(event.target.id==='vosThreeDCreateForm'){
      event.preventDefault();
      const projectId=String(new FormData(event.target).get('project_id')||''),project=state.summary?.projects?.find(item=>item.id===projectId);
      if(!project||!(state.workspace?.links||[]).some(link=>link.kind==='project'&&link.resource_id===projectId)){state.error='Choose an active Project linked to this Workspace.';render();return;}
      state.codeBusy=true;state.error='';render();
      try{
        const created=await bridge().api('/visualizations',{method:'POST',body:JSON.stringify({title:(project.name||'Project')+' · 3D Project Structure',type:'project_map',mode:'live',source_kind:'project',project_id:projectId})});
        const visual=created.visualization;
        if(!visual?.id||visual.project_id!==projectId)throw new Error('Visualize did not return a Project-linked 3D source.');
        if(!state.view)state.view={name:'Default',layout:{panels:[]}};
        state.view.layout.panels.push({kind:'3d_preview',project_id:projectId,resource_id:visual.id});
        state.threeDChooser=false;state.threeDPreviews[visual.id]={title:visual.title||'Project 3D preview'};
        await load3DPreviews();
      }catch(error){state.error=error.message||'3D Project preview could not be created';}
      finally{state.codeBusy=false;render();}
      return;
    }
    if(event.target.id==='vosDiagramEditorForm'){
      event.preventDefault();
      const editor=state.diagramEditor;if(!editor||!state.workspace)return;
      const fd=new FormData(event.target),projectId=editor.fileId?editor.projectId:String(fd.get('project_id')||'');
      const project=state.summary?.projects?.find(item=>item.id===projectId),content=String(fd.get('content')||''),title=String(fd.get('title')||'').trim();
      if(!project){state.error='Choose a Project linked to this Workspace.';render();return;}
      if(!title){state.error='A diagram file name is required.';render();return;}
      try{parseDiagram(content);}catch(error){const status=root.querySelector('[data-vos-diagram-error]');if(status)status.textContent=error.message;return;}
      const body={title,content,media_type:'application/json; charset=utf-8'};if(editor.fileId)body.file_id=editor.fileId;
      const existingFiles=new Set((project.files||[]).map(file=>file.id));
      state.codeBusy=true;state.error='';render();
      try{
        const result=await bridge().api('/projects/'+encodeURIComponent(projectId)+'/deliverables',{method:'POST',body:JSON.stringify(body)});
        const updated=result.project;state.summary.projects=state.summary.projects.map(item=>item.id===projectId?updated:item);
        const file=editor.fileId?updated.files?.find(item=>item.id===editor.fileId):updated.files?.find(item=>item.kind==='deliverable'&&!existingFiles.has(item.id));
        if(file){state.diagramSources[file.id]=content;if(!editor.fileId){if(!state.view)state.view={name:'Default',layout:{panels:[]}};state.view.layout.panels.push({kind:'diagram',project_id:projectId,resource_id:file.id});}}
        state.diagramEditor=null;state.error='';
      }catch(error){state.error=error.message||'Diagram could not be saved';}
      finally{state.codeBusy=false;render();}
      return;
    }
    if(event.target.id==='vosCodeEditorForm'){
      event.preventDefault();
      const editor=state.codeEditor;if(!editor||!state.workspace)return;
      const fd=new FormData(event.target);
      const projectId=editor.fileId?editor.projectId:String(fd.get('project_id')||'');
      const project=state.summary?.projects?.find(item=>item.id===projectId);
      if(!project){state.error='Choose a Project linked to this Workspace.';render();return;}
      const body={title:String(fd.get('title')||'').trim(),content:String(fd.get('content')||''),media_type:String(fd.get('media_type')||'text/plain; charset=utf-8')};
      if(editor.fileId)body.file_id=editor.fileId;
      const existingFiles=new Set((project.files||[]).map(file=>file.id));
      state.codeBusy=true;state.error='';render();
      try{
        const result=await bridge().api('/projects/'+encodeURIComponent(projectId)+'/deliverables',{method:'POST',body:JSON.stringify(body)});
        const updated=result.project;
        state.summary.projects=state.summary.projects.map(item=>item.id===projectId?updated:item);
        if(!editor.fileId){
          const file=updated.files?.find(item=>item.kind==='deliverable'&&!existingFiles.has(item.id));
          if(file){if(!state.view)state.view={name:'Default',layout:{panels:[]}};state.view.layout.panels.push({kind:'code',project_id:projectId,resource_id:file.id});}
        }
        state.codeEditor=null;state.error='';
      }catch(error){state.error=error.message||'Project source could not be saved';}
      finally{state.codeBusy=false;render();}
      return;
    }
    if(event.target.id==='vosWorkspaceModulesForm'){
      event.preventDefault();
      const enabled=[...event.target.querySelectorAll('[data-vos-module-setting]:checked')].map(input=>input.dataset.vosModuleSetting);
      try{
        const result=await api('/'+encodeURIComponent(state.workspace.id),{method:'PATCH',body:JSON.stringify({enabled_modules:enabled})});
        state.workspace=result.workspace;state.settingsModules=[...result.workspace.enabled_modules];
        await refresh();render();
      }catch(error){state.error=error.message||'Workspace sections could not be saved';render();}
      return;
    }
    if(event.target.id!=='vosWorkspaceForm')return;
    event.preventDefault();
    const fd=new FormData(event.target);
    state.draft={name:String(fd.get('name')||''),description:String(fd.get('description')||'')};
    if(!state.createRequestId)state.createRequestId=newRequestId();
    state.createBusy=true;state.error='';render();
    try{
      const created=await api('',{method:'POST',body:JSON.stringify({
        name:state.draft.name,description:state.draft.description,
        template_id:state.template,enabled_modules:state.enabledModules,request_id:state.createRequestId
      })});
      state.createRequestId=null;
      let coverError='';
      if(state.pendingCover){try{await uploadCover(created.workspace.id,state.pendingCover);}catch(error){coverError=error.message||'Cover image could not be saved';}}
      state.pendingCover=null;await refresh();await openWorkspace(created.workspace.id);
      if(coverError){state.error='Workspace created, but its cover could not be saved: '+coverError;render();}
    }catch(error){state.error=error.message||'Workspace could not be created';state.createBusy=false;render();}
    finally{state.createBusy=false;}
  });
  root.addEventListener('input',event=>{
    if(event.target.matches('[data-vos-input="diagram-source"]')){updateDiagramPreview();return;}
    if(event.target.dataset.vosInput==='knowledge-search'){
      state.knowledgeQuery=event.target.value;
      const position=event.target.selectionStart;render();
      const field=root.querySelector('[data-vos-input="knowledge-search"]');field?.focus();field?.setSelectionRange(position,position);
    }
    if(event.target.dataset.vosInput==='workspace-search'){
      state.query=event.target.value;
      const position=event.target.selectionStart;render();
      const field=root.querySelector('[data-vos-input="workspace-search"]');field?.focus();field?.setSelectionRange(position,position);
    }
    if(event.target.dataset.vosInput==='files-search'){
      state.fileQuery=event.target.value;
      const position=event.target.selectionStart;render();
      const field=root.querySelector('[data-vos-input="files-search"]');field?.focus();field?.setSelectionRange(position,position);
    }
    if(event.target.closest('#vosWorkspaceForm')){
      const f=event.target.closest('form');
      state.draft={name:f.elements.name?.value||'', description:f.elements.description?.value||''};
    }
    if(event.target.dataset.vosInput==='command'){
      state.commandText=event.target.value;
      const position=event.target.selectionStart;render();
      const field=root.querySelector('[data-vos-input="command"]');field?.setSelectionRange(position,position);
    }
  });
  root.addEventListener('pointerdown',event=>{
    if(event.button!==0||!event.isPrimary)return;
    const splitter=event.target.closest?.('[data-vos-splitter]');
    if(splitter){
      const container=splitter.closest('.vos-studio-grid.vos-split');
      if(!container)return;
      state.splitDrag={pointerId:event.pointerId,container,divider:splitter};
      try{splitter.setPointerCapture(event.pointerId);}catch{}
      event.preventDefault();return;
    }
    const group=event.target.closest?.('[data-vos-node]'),svg=group?.ownerSVGElement,source=root.querySelector('[data-vos-input="diagram-source"]');
    if(!group||!svg||!source)return;
    try{
      const graph=parseDiagram(source.value),node=graph.nodes.find(item=>item.id===group.dataset.vosNode),matrix=svg.getScreenCTM();
      if(!node||!matrix)return;
      const point=svg.createSVGPoint();point.x=event.clientX;point.y=event.clientY;
      const start=point.matrixTransform(matrix.inverse());
      state.diagramDrag={id:node.id,startX:node.x,startY:node.y,startPoint:start,group,svg,pointerId:event.pointerId,moved:false};
      svg.setPointerCapture(event.pointerId);event.preventDefault();
    }catch{}
  });
  root.addEventListener('pointermove',event=>{
    const splitDrag=state.splitDrag;
    if(splitDrag&&event.pointerId===splitDrag.pointerId){
      const rect=splitDrag.container.getBoundingClientRect();
      if(rect.width>0){
        state.splitRatio=Math.max(30,Math.min(70,Math.round((event.clientX-rect.left)/rect.width*100)));
        splitDrag.container.style.setProperty('--vos-split-ratio',state.splitRatio+'%');
        splitDrag.divider.setAttribute('aria-valuenow',String(state.splitRatio));
        splitDrag.divider.setAttribute('aria-valuetext','Left pane '+state.splitRatio+' percent');
      }
      event.preventDefault();return;
    }
    const drag=state.diagramDrag;if(!drag||event.pointerId!==drag.pointerId)return;
    const source=root.querySelector('[data-vos-input="diagram-source"]');if(!source)return;
    try{
      const graph=parseDiagram(source.value),node=graph.nodes.find(item=>item.id===drag.id),matrix=drag.svg.getScreenCTM();if(!node||!matrix)return;
      const point=drag.svg.createSVGPoint();point.x=event.clientX;point.y=event.clientY;
      const current=point.matrixTransform(matrix.inverse());
      if(Math.abs(current.x-drag.startPoint.x)>2||Math.abs(current.y-drag.startPoint.y)>2)drag.moved=true;
      node.x=Math.max(70,Math.min(970,Math.round(drag.startX+current.x-drag.startPoint.x)));
      node.y=Math.max(45,Math.min(595,Math.round(drag.startY+current.y-drag.startPoint.y)));
      source.value=JSON.stringify(graph,null,2);
      drag.group.setAttribute('transform','translate('+(node.x-drag.startX)+' '+(node.y-drag.startY)+')');
      const error=root.querySelector('[data-vos-diagram-error]');if(error)error.textContent='';
      event.preventDefault();
    }catch{}
  });
  const finishSplitDrag=event=>{if(state.splitDrag&&event.pointerId===state.splitDrag.pointerId)state.splitDrag=null;};
  root.addEventListener('pointerup',finishSplitDrag);
  root.addEventListener('pointercancel',finishSplitDrag);
  const finishDiagramDrag=event=>{
    const drag=state.diagramDrag;if(!drag||event.pointerId!==drag.pointerId)return;
    state.diagramDrag=null;
    if(!drag.moved){selectDiagramNode(drag.id,event.shiftKey||event.ctrlKey||event.metaKey);return;}
    updateDiagramPreview();
    const status=root.querySelector('[data-vos-diagram-status]');if(status)status.textContent='Node repositioned. Save diagram version to keep this change.';
  };
  root.addEventListener('pointerup',finishDiagramDrag);
  root.addEventListener('pointercancel',finishDiagramDrag);
  root.addEventListener('click',event=>{
    const edge=event.target.closest?.('[data-vos-edge]');
    if(edge&&root.contains(edge)&&state.diagramEditor){selectDiagramEdge(Number(edge.dataset.vosEdge));return;}
    const group=event.target.closest?.('[data-vos-node]');if(!group||!root.contains(group)||!state.diagramEditor)return;
    selectDiagramNode(group.dataset.vosNode,event.shiftKey||event.ctrlKey||event.metaKey);
  });
  root.addEventListener('keydown',event=>{
    const splitter=event.target.closest?.('[data-vos-splitter]');
    if(splitter&&['ArrowLeft','ArrowRight'].includes(event.key)){
      state.splitRatio=Math.max(30,Math.min(70,state.splitRatio+(event.key==='ArrowRight'?5:-5)));
      const container=splitter.closest('.vos-studio-grid.vos-split');
      if(container)container.style.setProperty('--vos-split-ratio',state.splitRatio+'%');
      splitter.setAttribute('aria-valuenow',String(state.splitRatio));
      splitter.setAttribute('aria-valuetext','Left pane '+state.splitRatio+' percent');
      event.preventDefault();return;
    }
    const edge=event.target.closest?.('[data-vos-edge]');
    if(edge&&state.diagramEditor){if(event.key==='Enter'||event.key===' '){selectDiagramEdge(Number(edge.dataset.vosEdge));event.preventDefault();}return;}
    const group=event.target.closest?.('[data-vos-node]');if(!group||!state.diagramEditor)return;
    if(event.key==='Enter'||event.key===' '){selectDiagramNode(group.dataset.vosNode,event.shiftKey);event.preventDefault();return;}
    if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key))return;
    const source=root.querySelector('[data-vos-input="diagram-source"]');if(!source)return;
    try{
      const graph=parseDiagram(source.value),node=graph.nodes.find(item=>item.id===group.dataset.vosNode);if(!node)return;
      const step=event.shiftKey?25:10;
      if(event.key==='ArrowLeft')node.x-=step;
      if(event.key==='ArrowRight')node.x+=step;
      if(event.key==='ArrowUp')node.y-=step;
      if(event.key==='ArrowDown')node.y+=step;
      node.x=Math.max(70,Math.min(970,node.x));node.y=Math.max(45,Math.min(595,node.y));
      source.value=JSON.stringify(graph,null,2);updateDiagramPreview();
      const status=root.querySelector('[data-vos-diagram-status]');if(status)status.textContent='Node moved. Save diagram version to keep this change.';
      root.querySelector('[data-vos-node="'+CSS.escape(node.id)+'"]')?.focus({preventScroll:true});
      event.preventDefault();
    }catch{}
  });
  root.addEventListener('change',async event=>{
    if(event.target.matches('[data-vos-module-create]')){
      state.enabledModules=[...root.querySelectorAll('[data-vos-module-create]:checked')].map(input=>input.dataset.vosModuleCreate);
      return;
    }
    const input=event.target.closest('[data-vos-cover]');
    if(!input)return;
    const file=input.files?.[0];if(!file)return;
    if(input.dataset.vosCover==='pending'){
      state.pendingCover=file;
      const status=root.querySelector('[data-vos-cover-status]');if(status)status.textContent=file.name+' selected';
      return;
    }
    const workspaceId=input.dataset.vosCover.replace(/^(workspace|selected):/,'');
    if(!workspaceId)return;
    const status=root.querySelector('[data-vos-cover-status]');if(status)status.textContent='Saving cover…';
    try{
      await uploadCover(workspaceId,file);await refresh();
      if(status)status.textContent='Cover image saved.';
    }catch(error){state.error=error.message||'Cover image could not be saved';render();}
    finally{input.value='';}
  });
  document.addEventListener('keydown',event=>{
    if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='k'){
      if(document.querySelector('.enroll:not(.hidden)'))return;
      event.preventDefault();event.stopImmediatePropagation();
      if(state.command){closeCommand();}else openCommand();return;
    }
    if(event.key==='Escape'&&!root.classList.contains('vos-hidden')){
      event.preventDefault();event.stopImmediatePropagation();
      if(state.command){closeCommand();}else if(state.attentionOpen){state.attentionOpen=false;render();}else if(state.projectChoices){state.projectChoices=null;render();}else hide();
    }
  },true);
  window.vishnuOsWorkspaces={open:()=>{show('workspaces');return refresh(true);},openWorkspace,
    command:()=>openCommand()};
})();
