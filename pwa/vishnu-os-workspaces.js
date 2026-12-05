/* Vishnu OS screens 16–20: progressive UI on top of the existing PWA.
 * No copy of the canonical Project/Work/Agent authorities.
 * All mutations use owner-authorized /iphone/api/os/workspaces endpoints.
 */
(() => {
  'use strict';
  const bridge = () => window.vishnuChatBridge;
  const api = async (path, options) => {
    if (!bridge()?.api) return Promise.reject(new Error('Vishnu session is not ready'));
    try {
      return await bridge().api('/os/workspaces' + path, options);
    } catch (error) {
      const message=String(error?.message||'');
      if (!navigator.onLine) state.connectionStatus='offline';
      else if (error instanceof TypeError || /failed to fetch|networkerror|load failed|connection refused/i.test(message)) state.connectionStatus='unavailable';
      if(!state.applyingLinkDraft&&(state.connectionStatus==='offline'||state.connectionStatus==='unavailable')){
        const operation=linkOperationFromRequest(path,options);
        if(operation){
          try{
            const saved=await saveOfflineLinkOperation(operation);
            if(saved)throw new Error(state.linkDraft?.operations?.length?'This link change is saved on this device. Reconnect, review the saved changes, then apply them to the canonical Workspace.':state.linkDraftStatus||'The offline link changes cancel each other; the canonical Workspace is unchanged.');
          }catch(storageError){
            if(/saved on this device|cancel each other/.test(String(storageError?.message||'')))throw storageError;
            state.linkDraftError=storageError?.message||'Workspace link change could not be saved locally.';
          }
        }
      }
      throw error;
    }
  };
  const PROFILE_DRAFT_DB = 'vishnu-os-workspace-drafts-v1';
  let profileDraftDatabase;
  function openProfileDraftDatabase(){
    if(profileDraftDatabase)return profileDraftDatabase;
    if(!globalThis.indexedDB)return Promise.reject(new Error('This browser cannot store an offline Workspace draft.'));
    profileDraftDatabase=new Promise((resolve,reject)=>{
      const request=indexedDB.open(PROFILE_DRAFT_DB,1);
      request.onupgradeneeded=()=>{
        if(!request.result.objectStoreNames.contains('profileDrafts'))
          request.result.createObjectStore('profileDrafts',{keyPath:'key'});
      };
      request.onsuccess=()=>resolve(request.result);
      request.onerror=()=>reject(new Error('Offline Workspace draft storage could not be opened.'));
      request.onblocked=()=>reject(new Error('Offline Workspace draft storage is busy in another tab.'));
    }).catch(error=>{profileDraftDatabase=null;throw error;});
    return profileDraftDatabase;
  }
  const profileDraftKey=(scope,workspaceId)=>String(scope)+':'+String(workspaceId);
  async function readProfileDraft(scope,workspaceId){
    if(!scope||!workspaceId)return null;
    const db=await openProfileDraftDatabase();
    return new Promise((resolve,reject)=>{
      const request=db.transaction('profileDrafts','readonly').objectStore('profileDrafts').get(profileDraftKey(scope,workspaceId));
      request.onsuccess=()=>resolve(request.result||null);
      request.onerror=()=>reject(new Error('The saved offline Workspace draft could not be read.'));
    });
  }
  async function writeProfileDraft(draft){
    const db=await openProfileDraftDatabase();
    return new Promise((resolve,reject)=>{
      const transaction=db.transaction('profileDrafts','readwrite');
      transaction.objectStore('profileDrafts').put(draft);
      transaction.oncomplete=()=>resolve(true);
      transaction.onerror=()=>reject(new Error('Offline Workspace draft could not be saved on this device.'));
      transaction.onabort=()=>reject(new Error('Offline Workspace draft could not be saved on this device.'));
    });
  }
  async function removeProfileDraft(scope,workspaceId){
    if(!scope||!workspaceId)return;
    const db=await openProfileDraftDatabase();
    return new Promise((resolve,reject)=>{
      const transaction=db.transaction('profileDrafts','readwrite');
      transaction.objectStore('profileDrafts').delete(profileDraftKey(scope,workspaceId));
      transaction.oncomplete=()=>resolve(true);
      transaction.onerror=()=>reject(new Error('The saved offline Workspace draft could not be removed.'));
      transaction.onabort=()=>reject(new Error('The saved offline Workspace draft could not be removed.'));
    });
  }
  function metadataDraftStorageId(workspaceId){return 'metadata:'+String(workspaceId);}
  async function saveOfflineMetadataDraft(workspace,operation){
    const scope=await ensureWorkspaceDraftScope(),workspaceId=String(workspace?.id||'');
    if(!scope||!workspaceId)throw new Error('This session cannot safely scope a pending Workspace change.');
    const draft={key:profileDraftKey(scope,metadataDraftStorageId(workspaceId)),kind:'workspace-metadata-action',scope,workspace_id:workspaceId,
      base_updated_at:String(workspace.updated_at||''),operation,saved_at:new Date().toISOString()};
    await writeProfileDraft(draft);state.metadataDrafts[workspaceId]=draft;state.metadataDraftErrors[workspaceId]='';
    state.metadataDraftMessage='Workspace change saved on this device. The canonical Workspace is unchanged.';
    return draft;
  }
  let linkDraftWrite=Promise.resolve();
  function linkOperationFromRequest(path,options={}){
    const parts=String(path||'').split('/').filter(Boolean).map(value=>{try{return decodeURIComponent(value)}catch{return value}});
    if(parts.length<2||parts[1]!=='links')return null;
    const method=String(options.method||'GET').toUpperCase();
    if(method==='POST'){
      try{const body=JSON.parse(options.body||'{}'),kind=String(body.kind||''),resourceId=String(body.resource_id||'');
        if(!kind||!resourceId)return null;
        const row=document.activeElement?.closest?.('.vos-list-row');
        return {action:'link',kind,resource_id:resourceId,label:String(row?.querySelector('strong')?.textContent||'').trim()};
      }catch{return null;}
    }
    if(method==='DELETE'&&parts.length>=4&&parts[2]&&parts[3]){
      const row=document.activeElement?.closest?.('.vos-list-row');
      return {action:'unlink',kind:parts[2],resource_id:parts[3],label:String(row?.querySelector('strong')?.textContent||'').trim()};
    }
    return null;
  }
  function linkDraftStorageId(workspaceId){return 'links:'+String(workspaceId);}
  async function saveOfflineLinkOperation(operation){
    const workspaceId=String(state.workspace?.id||'');
    if(!workspaceId||!state.workspaceDraftScope)return false;
    const task=linkDraftWrite.catch(()=>{}).then(async()=>{
      let draft=state.linkDraft?.workspace_id===workspaceId?state.linkDraft:await readProfileDraft(state.workspaceDraftScope,linkDraftStorageId(workspaceId));
      if(draft?.kind!=='workspace-links'||draft.workspace_id!==workspaceId)draft={key:profileDraftKey(state.workspaceDraftScope,linkDraftStorageId(workspaceId)),kind:'workspace-links',scope:state.workspaceDraftScope,workspace_id:workspaceId,operations:[]};
      const operations=[...(draft.operations||[])],index=operations.findIndex(item=>item.kind===operation.kind&&item.resource_id===operation.resource_id);
      if(index>=0){if(operations[index].action===operation.action)return draft;operations.splice(index,1);}
      else operations.push({...operation,saved_at:new Date().toISOString(),error:''});
      if(!operations.length){await removeProfileDraft(state.workspaceDraftScope,linkDraftStorageId(workspaceId));state.linkDraft=null;state.linkDraftStatus='The offline link changes cancel each other; the canonical Workspace is unchanged.';state.linkDraftError='';return null;}
      const next={...draft,operations,saved_at:new Date().toISOString()};await writeProfileDraft(next);state.linkDraft=next;state.linkDraftStatus='Link change saved locally. The canonical Workspace is unchanged.';state.linkDraftError='';
      state.projectChoices=null;state.knowledgeChoices=null;state.conversationChoices=null;state.productChoices=null;state.agentChoices=null;state.artifactChoices=null;state.workChoices=null;
      return next;
    });
    linkDraftWrite=task;await task;return true;
  }
  async function applyOfflineLinkDraft(){
    if(state.linkDraftBusy||!state.workspace||!state.linkDraft?.operations?.length)return;
    const workspaceId=String(state.workspace.id),scope=state.workspaceDraftScope;
    if(!scope){state.linkDraftError='Reconnect and reopen this Workspace to confirm its owner scope before applying changes.';render();return;}
    state.linkDraftBusy=true;state.linkDraftError='';state.linkDraftStatus='Checking saved changes against the canonical Workspace…';render();
    state.applyingLinkDraft=true;
    try{
      let draft=await readProfileDraft(scope,linkDraftStorageId(workspaceId));
      if(draft?.kind!=='workspace-links'||draft.workspace_id!==workspaceId)throw new Error('The saved link changes do not match this Workspace.');
      const pending=[...(draft.operations||[])];let applied=0;
      for(const operation of [...pending]){
        const linked=(state.workspace.links||[]).some(item=>String(item.kind)===String(operation.kind)&&String(item.resource_id)===String(operation.resource_id));
        if((operation.action==='link'&&linked)||(operation.action==='unlink'&&!linked)){
          pending.splice(pending.indexOf(operation),1);applied++;draft={...draft,operations:pending};
          if(pending.length)await writeProfileDraft(draft);else await removeProfileDraft(scope,linkDraftStorageId(workspaceId));
          continue;
        }
        const path='/'+encodeURIComponent(workspaceId)+'/links'+(operation.action==='unlink'?'/'+encodeURIComponent(operation.kind)+'/'+encodeURIComponent(operation.resource_id):'');
        try{
          const result=await api(path,operation.action==='link'?{method:'POST',body:JSON.stringify({kind:operation.kind,resource_id:operation.resource_id})}:{method:'DELETE'});
          if(result?.workspace)state.workspace=result.workspace;
          pending.splice(pending.indexOf(operation),1);applied++;draft={...draft,operations:pending};
          if(pending.length)await writeProfileDraft(draft);else await removeProfileDraft(scope,linkDraftStorageId(workspaceId));
        }catch(error){
          const message=String(error?.message||'The canonical server rejected this link change.');
          const index=pending.indexOf(operation);if(index>=0)pending[index]={...operation,error:message};
          draft={...draft,operations:pending};await writeProfileDraft(draft);state.linkDraft=draft;
          state.linkDraftError=message;state.linkDraftStatus=applied?'Some changes were applied. The remaining changes still need review.':'No saved changes were applied.';
          return;
        }
      }
      state.linkDraft=null;state.linkDraftError='';state.linkDraftStatus=applied?'All reviewed link changes were verified by the canonical Workspace.':'No link changes remained.';
    }catch(error){state.linkDraftError=error?.message||'The saved link changes could not be applied.';state.linkDraftStatus='Saved changes remain on this device.';}
    finally{state.applyingLinkDraft=false;state.linkDraftBusy=false;render();}
    if(!state.linkDraftError)await openWorkspace(workspaceId,state.page);
  }
  const CREATE_DRAFT_ID='create-workspace';
  function rememberWorkspaceDraftScope(scope){
    state.workspaceDraftScope=String(scope||'');
    if(state.workspaceDraftScope)try{sessionStorage.setItem('vishnu-os-workspace-draft-scope',state.workspaceDraftScope);}catch{}
  }
  async function ensureWorkspaceDraftScope(){
    if(state.workspaceDraftScope)return state.workspaceDraftScope;
    try{state.workspaceDraftScope=String(sessionStorage.getItem('vishnu-os-workspace-draft-scope')||'');}catch{}
    if(state.workspaceDraftScope)return state.workspaceDraftScope;
    try{const status=await bridge().api('/status');rememberWorkspaceDraftScope(status?.workspace_draft_scope||'');}
    catch{}
    return state.workspaceDraftScope;
  }
  let createDraftWrite=Promise.resolve();
  async function saveCreateDraft(force=false){
    const name=String(state.draft?.name||''),description=String(state.draft?.description||'');
    const recommendationPrompt=String(state.recommendationPrompt||'');
    if(!force&&!name.trim()&&!description.trim()&&!recommendationPrompt.trim()&&!state.createDraftApplied)return false;
    const scope=await ensureWorkspaceDraftScope();
    if(!scope){state.createDraftStorageError='This session cannot safely scope an offline Workspace draft yet.';return false;}
    const cover=state.pendingCover?{file:state.pendingCover,name:state.pendingCover.name,type:state.pendingCover.type,
      last_modified:Number(state.pendingCover.lastModified)||0}:state.createSavedDraft?.cover||null;
    const draft={key:profileDraftKey(scope,CREATE_DRAFT_ID),kind:'workspace-create',scope,
      name,description,recommendation_prompt:recommendationPrompt,template_id:state.template,
      enabled_modules:[...state.enabledModules],request_id:state.createRequestId||null,
      cover,cover_reselection_required:Boolean((state.pendingCover&&!cover)||(!cover&&state.createSavedDraft?.cover_reselection_required)),saved_at:new Date().toISOString()};
    createDraftWrite=createDraftWrite.catch(()=>{}).then(()=>writeProfileDraft(draft));
    try{await createDraftWrite;state.createSavedDraft=draft;state.createDraftDurable=true;state.createDraftStorageError='';return true;}
    catch(error){state.createDraftDurable=false;state.createDraftStorageError=error.message||'Workspace setup could not be saved on this device.';return false;}
  }
  async function loadCreateDraft(){
    const scope=await ensureWorkspaceDraftScope();
    if(!scope)return;
    try{
      const draft=await readProfileDraft(scope,CREATE_DRAFT_ID);
      state.createSavedDraft=draft?.kind==='workspace-create'&&draft.scope===scope?draft:null;
      state.createDraftDurable=Boolean(state.createSavedDraft);state.createDraftStorageError='';
    }catch(error){state.createDraftStorageError=error.message||'A saved Workspace setup could not be read.';}
  }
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
  const workspaceModules=[['studio','Studio'],['projects','Projects'],['work','Work'],['agents','Agents'],['files','Files & Assets'],['knowledge','Knowledge'],['conversations','Conversations'],['products','Products'],['activity','Activity']];
  const templateModules={
    blank:['projects','work','files','knowledge','conversations','products','activity'],
    software:['studio','projects','work','agents','files','conversations','products','activity'],
    product:['studio','projects','work','agents','files','knowledge','conversations','products','activity'],
    business:['projects','work','agents','files','knowledge','conversations','products','activity'],
    research:['projects','work','files','knowledge','conversations','products','activity'],
    creative:['studio','projects','work','files','knowledge','conversations','products','activity'],
    '3d':['studio','projects','files','knowledge','conversations','products','activity'],
    personal:['projects','work','files','knowledge','conversations','products','activity'],
    learning:['projects','work','files','knowledge','conversations','products','activity']
  };
  const state = {
    page:'workspaces', previous:'workspaces', workspaces:[], selected:null, openGeneration:0,
    workspace:null, summary:null, views:[], view:null, viewConflict:null, template:'blank',
    query:'', filter:'all', draft:{name:'',description:''}, recommendationPrompt:'', recommendation:null, recommendationBusy:false, recommendationError:'', recommendationApplied:false, createRequestId:null, createSavedDraft:null, createDraftApplied:false, createFormTouched:false, createDraftDurable:false, createDraftStorageError:'', loading:false, error:'', command:false,
    commandText:'', commandFilter:'all', commandSuggestion:null, commandSuggestionBusy:false, commandSuggestionError:'', focusPanel:null, legacyImportRows:null, legacyImportError:'', legacyImportBusy:'', legacyImportMessage:'',
    legacySyncInFlight:new Set(), legacySyncRetryAfter:{}, legacySyncBusy:false, legacySyncTimer:0, legacySyncIntervalSeconds:900, connectionStatus:navigator.onLine?'online':'offline',
    profileBusy:false, profileStatus:'', workspaceDraftScope:'', profileDraft:null,
    linkDraft:null, linkDraftBusy:false, linkDraftError:'', linkDraftStatus:'', applyingLinkDraft:false,
    metadataDrafts:{}, metadataDraftBusy:{}, metadataDraftErrors:{}, metadataDraftMessage:'',
    profileDraftConflict:false, profileDraftApplied:false, profileDraftStorageError:'', profileDraftDurable:false,
    studioDraft:null, studioDraftApplied:false, studioDraftConflict:false, studioDraftDurable:false, studioDraftStorageError:'', coverUploads:{},
    sectionsDraft:null, sectionsDraftApplied:false, sectionsDraftConflict:false, sectionsDraftDurable:false, sectionsDraftStorageError:'', sectionsStatus:'',
    layoutMode:'grid', splitRatio:50, splitDrag:null, createBusy:false, pendingCover:null, codeEditor:null, diagramEditor:null, diagramDrag:null, diagramSelectedNodes:[], diagramSelectedEdge:null, diagramSources:{}, threeDPreviews:{}, threeDChooser:false, threeDProjectId:'', codeBusy:false, enabledModules:[...templateModules.blank], settingsModules:null, commandRecents:[], knowledgeDocuments:[], knowledgeChoices:null, knowledgeQuery:'', workspaceFiles:[], fileQuery:'', fileError:'', workspaceArtifacts:[], artifactChoices:null, artifactError:'', activityEvents:[], activityError:'', conversations:[], conversationChoices:null, products:[], productChoices:null, productError:'', workOrders:[], workProjects:[], workBusy:'', workChoices:null, workEvidence:null, workEvidenceLoading:false, workEvidenceError:'', attentionItems:[], attentionCount:0, attentionOpen:false, workError:'', knowledgeError:'', projectChoices:null, agentTeams:[], agentTeamsError:'', agentActionError:'', agentBusy:'', agentRefs:[], agentChoices:null, agentRefsError:''
  };
  const root=document.createElement('div');
  root.id='vishnuOs1620';
  root.className='vos-hidden';
  root.setAttribute('aria-label','Vishnu OS workspace interface');
  document.body.appendChild(root);
  const shellTitle=()=>state.page==='workspaces'?'Workspaces':state.page==='create'?'Create a Workspace':state.page==='overview'?'Workspace Overview':state.page==='work'?'Workspace Work':state.page==='agents'?'Workspace Agents':state.page==='files'?'Workspace Files & Assets':state.page==='conversations'?'Workspace Conversations':state.page==='products'?'Workspace Products':state.page==='settings'?'Workspace Settings':'Workspace Studio';
  const btn=(act,label,cls='',extra='')=>'<button type="button" class="vos-btn '+cls+'" data-vos="'+esc(act)+'" '+extra+'>'+label+'</button>';
  const count=(num)=>Number.isFinite(+num)?Number(num):0;
  const tpl=(id)=>templates.find(t=>t[0]===id)||templates[0];
  const formattedDate=(x)=>x?(typeof window.formatUserDate==='function'?window.formatUserDate(new Date(x),{month:'short',day:'numeric'}):new Date(x).toLocaleDateString(undefined,{month:'short',day:'numeric'})):'';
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
    return '<div class="vos-metrics"><span>◫ '+count(ws.linked_counts?.project)+' Projects</span><span>◎ '+count(ws.linked_counts?.work)+' Work</span><span>♧ '+count(ws.linked_counts?.agent)+' Agents</span><span>▤ '+count(ws.linked_counts?.file)+' Files</span><span>◌ '+count(ws.linked_counts?.conversation)+' Conversations</span><span>⬡ '+count(ws.linked_counts?.product)+' Products</span></div>';
  }
  function metadataDraftMarkup(ws){
    const draft=state.metadataDrafts[String(ws?.id||'')];if(!draft?.operation)return '';
    const operation=draft.operation,stale=String(ws.updated_at||'')!==String(draft.base_updated_at||''),busy=Boolean(state.metadataDraftBusy[ws.id]);
    const label=operation.type==='pin'?(operation.value?'Pin this Workspace':'Unpin this Workspace'):(operation.value==='archived'?'Archive this Workspace':'Restore this Workspace');
    const message=stale?'This Workspace changed after the local action was saved. Review the current details above before applying it.':'This change is saved locally; the canonical Workspace is unchanged.';
    return '<section class="vos-recommendation" aria-label="Saved Workspace change"><strong>Workspace change saved on this device</strong><p>'+esc(label)+'. '+esc(message)+'</p>'+(state.metadataDraftErrors[ws.id]?'<p role="alert" class="vos-error">'+esc(state.metadataDraftErrors[ws.id])+'</p>':'')+'<p role="status" aria-live="polite">'+esc(state.metadataDraftMessage||'Review before applying or discard this local change.')+'</p>'+btn('apply-metadata-draft:'+ws.id,busy?'Applying…':'Apply reviewed change','vos-primary',busy?'disabled aria-busy="true"':'')+' '+btn('discard-metadata-draft:'+ws.id,'Discard local change','vos-link',busy?'disabled':'')+'</section>';
  }
  function coverUploadDraftMarkup(ws){
    const draft=state.coverUploads[String(ws?.id||'')];if(!draft)return '';
    const busy=Boolean(draft.busy),removing=draft.kind==='workspace-cover-remove',message=busy?(removing?'Removing the cover through Vishnu’s Workspace API…':'Uploading the selected cover through Vishnu’s Workspace API…'):(removing?'The removal is saved on this device; the canonical Workspace cover is unchanged.':'The selected cover is saved on this device; the canonical Workspace has not changed.');
    return '<section class="vos-recommendation" aria-label="Saved Workspace cover change"><strong>'+(removing?'Cover removal waiting to apply':'Cover image waiting to upload')+'</strong>'+(removing?'':'<p>'+esc(draft.name||'Selected cover image')+'</p>')+(draft.error?'<p role="alert" class="vos-error">'+esc(draft.error)+'</p>':'')+'<p role="status" aria-live="polite">'+esc(message)+'</p>'+btn('retry-cover:'+ws.id,busy?(removing?'Removing…':'Uploading…'):(removing?'Retry cover removal':'Retry cover upload'),'vos-primary',busy?'disabled aria-busy="true"':'')+' '+btn('discard-cover:'+ws.id,removing?'Discard removal':'Discard selected cover','vos-link',busy?'disabled':'')+'</section>';
  }
  const coverUploadStorageId=workspaceId=>'cover-upload:'+String(workspaceId);
  async function storeCoverUploadDraft(workspaceId,file,errorText=''){
    const scope=await ensureWorkspaceDraftScope();if(!scope)throw new Error('This session cannot safely scope the selected cover for retry.');
    const workspace=state.workspaces.find(item=>String(item.id)===String(workspaceId));
    const draft={key:profileDraftKey(scope,coverUploadStorageId(workspaceId)),kind:'workspace-cover-upload',scope,workspace_id:String(workspaceId),
      file,name:String(file.name||'workspace-cover'),type:String(file.type||''),last_modified:Number(file.lastModified)||0,
      base_updated_at:String(workspace?.updated_at||''),error:String(errorText||''),saved_at:new Date().toISOString()};
    await writeProfileDraft(draft);state.coverUploads[String(workspaceId)]=draft;return draft;
  }
  async function storeCoverRemovalDraft(workspaceId,errorText=''){
    const scope=await ensureWorkspaceDraftScope();if(!scope)throw new Error('This session cannot safely scope the Workspace cover removal for retry.');
    const workspace=state.workspaces.find(item=>String(item.id)===String(workspaceId));
    const draft={key:profileDraftKey(scope,coverUploadStorageId(workspaceId)),kind:'workspace-cover-remove',scope,workspace_id:String(workspaceId),
      base_updated_at:String(workspace?.updated_at||''),error:String(errorText||''),saved_at:new Date().toISOString()};
    await writeProfileDraft(draft);state.coverUploads[String(workspaceId)]=draft;return draft;
  }
  function workspaceCard(ws){
    const selected=state.selected===ws.id;
    const pending=Boolean(state.metadataDrafts[String(ws.id)]);
    return '<article class="vos-workspace-card '+(selected?'selected':'')+'">'+
      (ws.cover?'<img class="vos-workspace-cover" src="/iphone/api/os/workspaces/'+encodeURIComponent(ws.id)+'/cover" alt="" loading="lazy">':'')+
      '<button type="button" data-vos="select:'+esc(ws.id)+'" class="vos-card-select" aria-pressed="'+selected+'">'+
      icon(esc(ws.icon||initials(ws.name)))+badge(ws.status)+
      '<strong>'+esc(ws.name)+'</strong><span class="vos-muted">'+esc(tpl(ws.template_id)[1])+'</span>'+
      '<p>'+esc(ws.description||'Your workspace for everything you are building.')+'</p>'+metrics(ws)+
      '</button><div class="vos-card-actions">'+metadataDraftMarkup(ws)+coverUploadDraftMarkup(ws)+btn('open:'+ws.id,'Open Workspace →','vos-link')+
      btn('pin:'+ws.id,ws.pinned?'Unpin':'Pin','vos-link',pending?'disabled aria-disabled="true"':'')+
      btn('archive:'+ws.id,ws.status==='archived'?'Restore Workspace':'Archive Workspace','vos-link',pending?'disabled aria-disabled="true"':'')+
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
      metadataDraftMarkup(ws)+coverUploadDraftMarkup(ws)+btn('pin:'+ws.id,ws.pinned?'Unpin workspace':'Pin workspace','vos-full',state.metadataDrafts[String(ws.id)]?'disabled aria-disabled="true"':'')+
      btn('archive:'+ws.id,ws.status==='archived'?'Restore Workspace':'Archive Workspace','vos-full',state.metadataDrafts[String(ws.id)]?'disabled aria-disabled="true"':'')+
      btn('choose-cover:'+ws.id,'Change cover image','vos-full')+
      (ws.cover?btn('clear-cover:'+ws.id,'Remove cover image','vos-full'):'')+
      '<input type="file" data-vos-cover="selected:'+esc(ws.id)+'" accept="image/png,image/jpeg,image/webp" hidden><p data-vos-cover-status class="vos-muted"></p></aside>';
  }
  function workspacesPage(){
    const query=state.query.toLowerCase().trim();
    const rows=state.workspaces.filter(w=>(state.filter==='all'||state.filter==='pinned'&&w.pinned||
      state.filter==='active'&&w.status==='active'||state.filter==='archived'&&w.status==='archived'||
      state.filter===w.template_id)&&(!query||[w.name,w.description,tpl(w.template_id)[1],
      ...(w.searchable_projects||[]).flatMap(p=>[p.name,p.description,p.goal]),
      ...(w.searchable_knowledge||[]).flatMap(document=>[document.title,document.filename]),
      ...(w.searchable_conversations||[]).map(conversation=>conversation.title),
      ...(w.searchable_products||[]).flatMap(product=>[product.name,product.product_type,product.client_name]),
      ...(w.searchable_agents||[]).flatMap(agent=>[agent.name,agent.role,agent.description]),
      ...(w.searchable_files||[]).flatMap(file=>[file.title,file.kind,file.project_name]),
      ...(w.searchable_artifacts||[]).flatMap(artifact=>[artifact.title,artifact.deliverable_status,artifact.project_name]),
      ...(w.searchable_work||[]).flatMap(work=>[work.title,work.status,work.project_name])].join(' ').toLowerCase().includes(query)));
    const visibleFilters=[['all','All'],['pinned','Pinned'],['active','Active'],['business','Business'],['software','Development'],['research','Research'],['archived','Archived']];
    const filters='<div class="vos-filters">'+visibleFilters.map(([k,l])=>btn('filter:'+k,
      esc(l),state.filter===k?'is-active':'')).join('')+'</div>';
    const cards=rows.length?'<div class="vos-workspace-grid">'+rows.map(workspaceCard).join('')+'</div>':
      '<div class="vos-empty">No matching Workspaces. '+btn('create','Create Workspace')+'</div>';
    const legacyImports=state.legacyImportRows===null?'':section('Workspaces from the default library',
      (state.legacyImportError?'<p class="vos-error" role="alert">'+esc(state.legacyImportError)+'</p>':'')+
      (!state.legacyImportError&&state.legacyImportMessage?'<p role="status">'+esc(state.legacyImportMessage)+'</p>':'')+
      (state.legacyImportRows.length?state.legacyImportRows.map(item=>{
        const busy=state.legacyImportBusy===item.id||state.legacySyncInFlight.has(String(item.id));
        const synced=item.auto_sync_last_at?'Last refreshed '+new Date(item.auto_sync_last_at).toLocaleString():'';
        const syncError=item.auto_sync_last_error?'Automatic refresh failed. Use Refresh from source to try again.':'';
        return '<div class="vos-list-row vos-legacy-import-row"><div><strong>'+esc(item.name)+'</strong><small>'+esc(item.workspace_type||'Workspace')+' · '+esc(item.status||'active')+'</small>'+
          (item.imported&&synced?'<small class="vos-muted">'+esc(synced)+'</small>':'')+
          (item.imported&&syncError?'<small class="vos-error" role="status">'+esc(syncError)+'</small>':'')+'</div>'+
          btn('import-legacy:'+encodeURIComponent(item.id),item.imported?'Refresh from source':'Import','vos-link',busy?'disabled':'')+
          (item.imported?btn('auto-sync:'+encodeURIComponent(item.id),item.auto_sync_enabled?'Pause automatic refresh':'Enable automatic refresh','vos-link',busy?'disabled':'aria-pressed="'+Boolean(item.auto_sync_enabled)+'"'):'')+
          '</div>';
      }).join(''):'<p class="vos-muted">No default-library Workspaces are available to import.</p>')+
      '<p class="vos-muted">Import preserves the original. Refresh updates unchanged profile fields and reconciles imported links and saved views. Local edits and removals are preserved and reported for review. Automatic refresh is off by default and checks every 15 minutes while this tab is open and visible.</p>');
    return '<div class="vos-header"><div>'+icon('⬡')+'<h1>Workspaces</h1><p>Your organized worlds for everything you’re building.</p></div>'+
      btn('classic-workspaces','Open classic library','vos-link')+btn('import-legacy-list','Bring in existing Workspaces','vos-link')+btn('create','＋ New Workspace','vos-primary')+'</div>'+legacyImports+
      '<div class="vos-library"><div class="vos-library-main">'+
      '<label class="vos-search">⌕ <input aria-label="Search workspaces" data-vos-input="workspace-search" placeholder="Search workspaces…" value="'+esc(state.query)+'"></label>'+
      filters+(state.metadataDraftMessage?'<p class="vos-recommendation" role="status" aria-live="polite">'+esc(state.metadataDraftMessage)+'</p>':'')+
      section('Pinned', state.workspaces.filter(w=>w.pinned&&w.status!=='archived').length?'<div class="vos-pinned">'+state.workspaces.filter(w=>w.pinned&&w.status!=='archived').map(workspaceCard).join('')+'</div>':'<p class="vos-muted">No pinned Workspaces.</p>')+
      section('All Workspaces',cards)+
      '</div>'+inspector()+'</div>';
  }
  function createPage(){
    const moduleChoices=workspaceModules.map(([id,label])=>'<label class="vos-module-choice"><input type="checkbox" data-vos-module-create="'+id+'" '+(state.enabledModules.includes(id)?'checked':'')+'><span><strong>'+esc(label)+'</strong><small>Show this section in Workspace navigation</small></span></label>').join('');
    const recommendation=state.recommendation?'<section class="vos-recommendation" aria-labelledby="vosRecommendationTitle"><h3 id="vosRecommendationTitle">Suggested setup</h3><p><strong>'+esc(tpl(state.recommendation.template_id)[1])+'</strong> · '+esc(state.recommendation.rationale)+'</p><p>'+esc(state.recommendation.description_suggestion)+'</p><p class="vos-muted">Suggested sections: '+state.recommendation.enabled_modules.map(id=>esc(workspaceModules.find(item=>item[0]===id)?.[1]||id)).join(', ')+'</p>'+btn('apply-recommendation',state.recommendationApplied?'Suggestions applied':'Apply suggested setup','vos-link',state.recommendationApplied?'disabled aria-disabled="true"':'')+'</section>':'';
    return '<div class="vos-header"><div>'+icon('◇')+'<h1>Create a Workspace</h1><p>Give your work a dedicated place for conversations, projects, agents, files, knowledge and execution.</p></div></div>'+
      '<div class="vos-create-grid"><div><h2>1. Choose a template</h2><p class="vos-muted">Start with a template or a blank Workspace. Customize everything later.</p>'+
      '<div class="vos-template-grid">'+templates.map(([id,name,description,symbol])=>
      '<button class="vos-template '+(state.template===id?'selected':'')+'" data-vos="template:'+id+'" type="button" aria-pressed="'+(state.template===id)+'">'+
      icon(symbol)+'<strong>'+esc(name)+'</strong><small>'+esc(description)+'</small></button>').join('')+'</div>'+
      '<div class="vos-describe"><h2>Or describe what you’re building</h2>'+
      '<p>Ask Vishnu to suggest a template and sections from your description. The suggestion is reviewed before it changes your setup.</p><textarea data-vos-input="description-ai" placeholder="Describe your Workspace…">'+esc(state.recommendationPrompt)+'</textarea>'+
      '<p class="vos-muted">Uses this description with Vishnu’s configured sensitive-data model policy. No tools run and no records are created.</p>'+
      (state.recommendationError?'<p class="vos-error" role="alert">'+esc(state.recommendationError)+'</p>':'')+
      (state.recommendationBusy?'<p class="vos-muted" role="status" aria-live="polite">Preparing a Workspace suggestion…</p>':'')+
      btn('ask-template',state.recommendationBusy?'Preparing suggestion…':state.recommendationError?'Try suggestion again':'Ask Vishnu to suggest a template →','',state.recommendationBusy?'disabled aria-busy="true"':'')+recommendation+'</div>'+
      '<form id="vosWorkspaceForm" class="vos-create-form">'+(state.createSavedDraft&&!state.createDraftApplied&&!state.createFormTouched?'<section class="vos-recommendation" role="status"><strong>Saved Workspace setup is waiting for your review.</strong><p>This setup is stored on this device and has not created a Workspace. Review it before submitting.'+(state.createSavedDraft.cover_reselection_required?' The cover image was not saved; select it again after reviewing.':'')+'</p>'+btn('apply-create-draft','Review saved setup','vos-link')+' '+btn('discard-create-draft','Discard saved setup','vos-link')+'</section>':'')+(state.createDraftStorageError?'<p class="vos-error" role="status">'+esc(state.createDraftStorageError)+'</p>':'')+(state.createDraftApplied?'<p class="vos-recommendation" role="status">Review the restored Workspace setup, then submit it to create the canonical Workspace.</p>':'')+'<h2>2. Review Workspace setup</h2>'+
      '<p class="vos-muted">The selected template recommends these sections. Review them before accepting; no Projects, Agents, or other records are fabricated.</p>'+
      '<div class="vos-module-choices">'+moduleChoices+'</div>'+
      '<h3>3. Workspace details</h3>'+
      '<label>Workspace name *<input name="name" value="'+esc(state.draft?.name||'')+'" maxlength="120" required placeholder="My new Workspace"></label>'+
      '<label>Description (optional)<textarea name="description" maxlength="2000" placeholder="What will you build here?">'+esc(state.draft?.description||'')+'</textarea></label>'+
      '<label>Cover image (optional)<input type="file" data-vos-cover="pending" accept="image/png,image/jpeg,image/webp"><small data-vos-cover-status>'+ (state.pendingCover?esc(state.pendingCover.name)+' restored and ready to upload':'PNG, JPEG or WebP · maximum 2 MB') +'</small></label>'+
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
      btn(['overview','studio','work','files','agents','knowledge','conversations','products','activity','settings'].includes(id)?id:'external:'+id,esc(label),state.page===id?'is-active':'')).join('')+'</div>';
  }
  function offlineLinkDraftMarkup(){
    const draft=state.linkDraft;
    if(!draft?.operations?.length)return state.linkDraftStatus?'<p class="vos-recommendation" role="status" aria-live="polite">'+esc(state.linkDraftStatus)+'</p>':'';
    const rows=draft.operations.map(item=>'<li><strong>'+(item.action==='link'?'Add':'Remove')+' '+esc(item.kind)+'</strong> · '+esc(item.label||item.resource_id)+' <small>'+esc(item.resource_id)+'</small>'+(item.error?'<p class="vos-error" role="alert">'+esc(item.error)+'</p>':'')+'</li>').join('');
    return '<section class="vos-recommendation" aria-labelledby="vosOfflineLinksTitle"><strong id="vosOfflineLinksTitle">Workspace link changes saved on this device</strong><p>These '+draft.operations.length+' change'+(draft.operations.length===1?' is':'s are')+' local only; the canonical Workspace is unchanged. Vishnu will recheck owner access and each source before applying them.</p><ul>'+rows+'</ul><p role="status" aria-live="polite">'+esc(state.linkDraftStatus||'Review the listed changes before applying them.')+'</p>'+(state.linkDraftError?'<p role="alert" class="vos-error">'+esc(state.linkDraftError)+'</p>':'')+btn('apply-offline-link-draft',state.linkDraftBusy?'Applying…':'Apply reviewed link changes','vos-primary',state.linkDraftBusy?'disabled aria-busy="true"':'')+' '+btn('discard-offline-link-draft','Discard local link changes','vos-link',state.linkDraftBusy?'disabled':'')+'</section>';
  }
  function workspaceHeader(){
    const ws=state.workspace;
    if(!ws)return '';
    return '<div class="vos-ws-heading">'+icon(esc(ws.icon||initials(ws.name)))+
      '<div><h1>'+esc(ws.name)+'</h1><p>'+esc(tpl(ws.template_id)[1])+' · '+esc(ws.status)+'</p>'+
      '<p>'+esc(ws.description)+'</p></div>'+
      btn('workspace-list','All Workspaces','vos-link')+'</div>'+workspaceTabs()+offlineLinkDraftMarkup()+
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
      '<span>'+count(counts.file)+' Files linked</span><span>'+count(counts.conversation)+' Conversations</span><span>'+count(counts.product)+' Products</span></div>')+'</div>'+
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
      section('Conversations','<p class="vos-muted">'+count(counts.conversation)+' canonical Conversation links. Messages stay in their original threads.</p>'+
      btn('conversations','Open Conversations')+btn('link-conversation','＋ Link Conversation'))+
      section('Products','<p class="vos-muted">'+count(counts.product)+' canonical Product links. Product settings and releases remain in Products.</p>'+
      btn('products','Open Products')+btn('link-product','＋ Link Product'))+
      section('Activity','<p class="vos-muted">View verified system activity in the Activity section.</p>'+
      btn('activity','Open Workspace Activity'))+'</div>';
  }
  function filesPage(){
    const query=state.fileQuery.trim().toLowerCase();
    const files=state.workspaceFiles.filter(file=>!query||[file.title,file.kind,file.project_name].join(' ').toLowerCase().includes(query));
    const rows=files.map(file=>'<article class="vos-list-row"><strong>'+esc(file.title)+'</strong>'+badge(file.kind)+'<span>'+esc(file.project_name)+'</span>'+btn('file-project:'+file.project_id,'Open Project Files','vos-link')+
      (file.directly_linked?btn('unlink-file:'+file.id,'Unlink','vos-link'):btn('link-file:'+file.id,'Link to Workspace','vos-link'))+'</article>').join('');
    const content=state.fileError?'<p class="vos-error" role="alert">'+esc(state.fileError)+'</p>':rows||'<p class="vos-muted">No matching files are available from this Workspace’s linked Projects.</p>';
    const artifacts=state.workspaceArtifacts.map(item=>'<article class="vos-list-row"><strong>'+esc(item.title||'Project deliverable')+'</strong>'+badge(item.deliverable_status||'saved')+'<span>'+esc(item.project_name||'Linked Project')+' · v'+esc(item.current_version||1)+'</span>'+btn('open-artifact|'+encodeURIComponent(item.project_id)+'|'+encodeURIComponent(item.id),'Open in Project Files','vos-link')+btn('unlink-artifact:'+item.link_id,'Unlink','vos-link')+'</article>').join('');
    const artifactContent=state.artifactError?'<p class="vos-error" role="alert">'+esc(state.artifactError)+'</p>':artifacts||'<p class="vos-muted">No Project deliverables are linked to this Workspace yet.</p>';
    return workspaceHeader()+
      '<label class="vos-search">⌕ <input data-vos-input="files-search" aria-label="Search Workspace files" placeholder="Search files and linked Projects" value="'+esc(state.fileQuery)+'"></label>'+
      section('Files & Assets',content)+section('Project deliverables',artifactContent,btn('link-artifact','＋ Link deliverable','vos-link'))+
      '<p class="vos-muted">File and deliverable links point to canonical Project records. The Workspace does not copy or own file contents.</p>';
  }
  function knowledgePage(){
    const rows=state.knowledgeDocuments.map(document=>'<article class="vos-list-row"><strong>'+esc(document.title||document.filename||'Knowledge document')+'</strong>'+badge(document.access_class||'owner')+'<span>'+esc(document.filename||document.media_type||'Canonical Knowledge')+'</span>'+btn('open-knowledge:'+document.id,'Open','vos-link','aria-label="Open '+esc(document.title||document.filename||'Knowledge document')+' in Knowledge"')+btn('unlink-knowledge:'+(document.link_id||document.id),'Unlink','vos-link')+'</article>').join('');
    return workspaceHeader()+section('Canonical Knowledge',state.knowledgeError?'<p class="vos-error" role="alert">'+esc(state.knowledgeError)+'</p>':rows||'<p class="vos-muted">No Knowledge documents are linked to this Workspace yet.</p>',btn('new-knowledge-note','＋ New note','vos-primary')+btn('link-knowledge','＋ Link existing','vos-link'))+
      '<p class="vos-muted">Links reference existing Knowledge records. Content and access rules remain in the canonical Knowledge service.</p>'+btn('external:knowledge','Open Knowledge Library');
  }
  function conversationsPage(){
    const rows=state.conversations.map(item=>'<article class="vos-list-row"><strong>'+esc(item.title||'Conversation')+'</strong><span>'+esc(formattedDate(item.updated_at)||'Canonical conversation')+'</span>'+badge(item.closed_at?'Closed':'Active')+(item.closed_at?'':btn('open-conversation:'+item.id,'Open','vos-link'))+btn('unlink-conversation:'+item.id,'Unlink','vos-link')+'</article>').join('');
    return workspaceHeader()+section('Canonical Conversations',rows||'<p class="vos-muted">No Conversations are linked to this Workspace yet.</p>',btn('link-conversation','＋ Link existing','vos-link'))+'<p class="vos-muted">Conversation links reference existing threads. Messages and conversation data stay in the canonical Conversations service.</p>';
  }
  function productsPage(){
    const rows=state.products.map(item=>'<article class="vos-list-row"><strong>'+esc(item.name||'Product')+'</strong>'+badge(item.status||'development')+'<span>'+esc((item.product_type||'product').replaceAll('_',' '))+' · v'+esc(item.version||'')+'</span>'+(item.status==='archived'?'':btn('open-product:'+item.id,'Open','vos-link'))+btn('unlink-product:'+item.link_id,'Unlink','vos-link')+'</article>').join('');
    return workspaceHeader()+section('Canonical Products',state.productError?'<p class="vos-error" role="alert">'+esc(state.productError)+'</p>':rows||'<p class="vos-muted">No Products are linked to this Workspace yet.</p>',btn('link-product','＋ Link existing','vos-link'))+'<p class="vos-muted">Product links contain metadata only. Configuration, builds, release and licensing remain in the canonical Products authority.</p>'+btn('external:products','Open Products','vos-link');
  }
  function workPage(){
    const projects=new Map((state.summary?.projects||[]).map(project=>[project.id,project.name]));
    const linkedWork=new Set((state.workspace?.links||[]).filter(link=>link.kind==='work').map(link=>link.resource_id));
    const rows=state.workOrders.map(item=>{const id=String(item.work_order_id||item.id||'');const direct=linkedWork.has(id);const plan=(state.workProjects||[]).find(row=>String(row.project_id)===String(item.project_id)&&String(row.plan_id)===String(item.plan_id));const planState=String(plan?.state||'').toUpperCase();const startable=item.ready===true&&item.plan_id&&item.task_id&&!['PAUSED','BLOCKED','COMPLETED','FAILED','CANCELLED','UNCERTAIN'].includes(planState);const busy=state.workBusy===String(item.task_id);return '<article class="vos-list-row"><strong>'+esc(item.title||'Work item')+'</strong>'+badge(item.status||'Open')+'<span>'+esc(projects.get(item.project_id)||'Linked Project')+'</span>'+btn('work-project:'+item.project_id,'Open Project Work','vos-link')+(item.plan_id&&item.task_id?btn('work-evidence|'+encodeURIComponent(item.project_id)+'|'+encodeURIComponent(item.plan_id)+'|'+encodeURIComponent(item.task_id),'View evidence','vos-link'):'')+(startable?btn('work-execute|'+encodeURIComponent(item.project_id)+'|'+encodeURIComponent(item.plan_id)+'|'+encodeURIComponent(item.task_id),busy?'Starting…':'Start governed work','vos-link',busy?'disabled':''): '')+(direct?btn('unlink-work:'+id,'Unlink','vos-link'):btn('link-work-id:'+id,'Link to Workspace','vos-link'))+'</article>';}).join('');
    const content=state.workError?'<p class="vos-error" role="alert">'+esc(state.workError)+'</p>':rows||'<p class="vos-muted">No canonical Work items are available from this Workspace’s linked Projects.</p>';
    const terminal=new Set(['COMPLETED','CANCELLED']);
    const planRows=(state.workProjects||[]).map(plan=>{
      const current=String(plan.state||'').toUpperCase();
      const actions=current==='PAUSED'||current==='BLOCKED'
        ?btn('work-plan|resume|'+encodeURIComponent(plan.project_id)+'|'+encodeURIComponent(plan.plan_id),'Resume plan','vos-primary')
        :terminal.has(current)||['FAILED','UNCERTAIN'].includes(current)?'':btn('work-plan|pause|'+encodeURIComponent(plan.project_id)+'|'+encodeURIComponent(plan.plan_id),'Pause plan','vos-link');
      const cancel=terminal.has(current)?'':btn('work-plan|cancel|'+encodeURIComponent(plan.project_id)+'|'+encodeURIComponent(plan.plan_id),'Cancel plan','vos-link');
      return '<article class="vos-list-row"><strong>'+esc(plan.project_name||projects.get(plan.project_id)||'Project Work plan')+'</strong>'+badge(current||'Unknown')+'<span>Canonical Project Work plan</span>'+actions+cancel+'</article>';
    }).join('');
    const linkedProjectIds=new Set((state.summary?.projects||[]).map(project=>String(project.id)));
    const scopedAttention=state.attentionItems.map((item,index)=>({item,index})).filter(({item})=>linkedProjectIds.has(String(item.project_id||'')));
    const attentionRows=scopedAttention.map(({item,index})=>'<article class="vos-list-row"><strong>'+esc(item.title||'Work needs review')+'</strong>'+badge(item.severity||item.status||'Review')+'<span>'+esc(item.project_name||projects.get(item.project_id)||'Linked Project')+(item.summary?' · '+esc(item.summary):'')+'</span>'+btn('attention-item:'+index,'Open canonical review','vos-link')+'</article>').join('');
    const attentionContent=state.attentionError?'<p class="vos-error" role="alert">'+esc(state.attentionError)+' '+btn('reload','Retry review','vos-link')+'</p>':attentionRows||'<p class="vos-muted">No approval, recovery, evidence, or execution items need review for this Workspace’s linked Projects.</p>';
    const actions=(state.workError?btn('work','Retry Work','vos-primary'):'')+btn('link-work','＋ Link existing Work','vos-link')+btn('external:work','Open all Work','vos-link');
    return workspaceHeader()+(planRows?section('Canonical Work plan controls',planRows):'')+section('Review & recovery for linked Projects',attentionContent)+section('Work from linked Projects',content,actions)+'<p class="vos-muted">Review entries are read-only canonical projections scoped to linked Projects. Decisions, recovery, evidence and execution remain in their existing Vishnu authorities. Start governed work calls the trusted-session Project endpoint; plan controls call the canonical Project Work API.</p>';
  }
  function activityPage(){
    const rows=state.activityEvents.map(item=>'<article class="vos-list-row"><strong>'+esc(item.action||'Workspace activity')+'</strong>'+badge(item.target_type||item.category||'recorded')+'<span>'+esc(item.project_name||item.detail||'Linked resource')+'</span><span>'+esc(item.detail||'')+'</span><small>'+esc(item.actor||'owner')+' · '+esc(item.created_at||'')+'</small></article>').join('');
    return workspaceHeader()+section('Linked resource activity',state.activityError?'<p class="vos-error" role="alert">'+esc(state.activityError)+'</p>':rows||'<p class="vos-muted">No canonical activity has been recorded for this Workspace’s linked resources yet.</p>')+
      '<p class="vos-muted">Events come from the canonical Project and Knowledge activity sources and are limited to resources linked to this Workspace that this device can access.</p>';
  }
  function agentsPage(){
    const rows=state.agentTeams.flatMap(team=>team.members.map(member=>({project:team.project,member})));
    const refs=state.agentRefs.map(item=>'<article class="vos-list-row"><strong>'+esc(item.name||'Agent')+'</strong>'+badge(String(item.role||'agent').replaceAll('_',' '))+'<span>'+esc(item.description||'Canonical Agent')+'</span>'+btn('open-agent:'+item.id,'Open','vos-link')+btn('unlink-agent:'+item.link_id,'Unlink','vos-link')+'</article>').join('');
    const membershipRows=rows.map(({project,member})=>{
      const id=String(member.instance_id||''),current=String(member.state||'unknown').toLowerCase(),hasWork=Boolean(member.current_work_order_id);
      const busy=state.agentBusy===id,stopAllowed=!member.is_manager&&!hasWork&&['idle','paused','completed','failed'].includes(current);
      const button=(operation,label)=>btn('agent-instance|'+operation+'|'+encodeURIComponent(id),label,'vos-link',busy?'disabled aria-busy="true"':'');
      const controls=member.is_manager?'<span class="vos-muted">Protected Project Manager anchor</span>':hasWork?'<span class="vos-muted">Manage assigned Work in Project Work</span>':current==='idle'?button('pause',busy?'Pausing…':'Pause worker')+(stopAllowed?button('stop',busy?'Working…':'Stop worker'):''):current==='paused'?button('resume',busy?'Resuming…':'Resume worker')+(stopAllowed?button('stop',busy?'Working…':'Stop worker'):''):current==='stopped'?'<span class="vos-muted">Stopped · Project binding and history retained</span>':current==='completed'||current==='failed'?button('stop','Stop worker'):'<span class="vos-muted">No lifecycle action for this state</span>';
      return '<article class="vos-list-row"><strong>'+esc(String(member.role||'Agent').replaceAll('_',' '))+(member.is_manager?' · Project manager':'')+'</strong>'+badge(member.state||'assigned')+'<span>'+esc(project.name)+'</span>'+(hasWork?'<span>Work '+esc(member.current_work_order_id)+'</span>':'')+controls+'</article>';
    }).join('');
    const content=(state.agentRefsError?'<div class="vos-error" role="alert">'+esc(state.agentRefsError)+' '+btn('agents','Retry','vos-link')+'</div>':'')+(state.agentTeamsError?'<div class="vos-error" role="alert">'+esc(state.agentTeamsError)+' '+btn('external:agents','Open Agents','vos-link')+'</div>':'')+(state.agentActionError?'<div class="vos-error" role="alert">'+esc(state.agentActionError)+'</div>':'')+(refs||'<p class="vos-muted">No direct Agent references yet.</p>')+'<h3>Project team memberships</h3>'+(membershipRows||'<p class="vos-muted">No Agent memberships are attached to this Workspace’s linked Projects yet.</p>');
    return workspaceHeader()+section('Canonical Agent references',content,btn('link-agent','＋ Link existing Agent','vos-link')+btn('external:agents','Open Agents','vos-link'))+'<p class="vos-muted">Direct links show safe Agent metadata only. Idle workers can be paused, resumed or stopped here through the canonical Agent Workforce service. Assigned Work stays under Project Work controls; Project Manager anchors cannot be stopped. Use Open Agents for version, skill and tool configuration.</p>';
  }
  function agentChooser(){
    if(!state.agentChoices)return '';
    const linked=new Set((state.workspace?.links||[]).filter(link=>link.kind==='agent').map(link=>link.resource_id));
    const rows=state.agentChoices.filter(item=>!linked.has(item.id)).map(item=>'<button type="button" class="vos-list-row" data-vos="choose-agent-id:'+esc(item.id)+'"><strong>'+esc(item.name||'Agent')+'</strong>'+badge(String(item.role||'agent').replaceAll('_',' '))+'<span>'+esc(item.description||'Canonical Agent')+'</span><span>→</span></button>').join('');
    return '<div class="vos-command-backdrop" data-vos="close-agents"><div class="vos-command-panel" role="dialog" aria-modal="true" aria-labelledby="vosAgentsTitle"><div class="vos-command-title"><h2 id="vosAgentsTitle">Link canonical Agent</h2>'+btn('close-agents','×','vos-icon-btn')+'<p>Select an existing Agent. Its versions, skills, tools and runtime remain in Agents.</p></div>'+(rows||'<p class="vos-muted">No unlinked Agents are available.</p>')+'</div></div>';
  }
  function workspaceSettingsPage(){
    const enabled=state.settingsModules||state.workspace?.enabled_modules||[];
    const workspace=state.workspace||{};
    const draft=state.profileDraft?.workspace_id===workspace.id?state.profileDraft:null;
    const sectionsDraft=state.sectionsDraft?.workspace_id===workspace.id?state.sectionsDraft:null;
    const sectionsDraftNotice=sectionsDraft?'<section class="'+(state.sectionsDraftConflict?'vos-error':'vos-recommendation')+'" role="'+(state.sectionsDraftConflict?'alert':'status')+'"><strong>'+(state.sectionsDraftApplied?'Saved section choices loaded for review.':state.sectionsDraftConflict?'Offline section draft is based on an older Workspace version.':'Offline Workspace sections saved on this device.')+'</strong><p>'+(state.sectionsDraftConflict?'The canonical Workspace has newer section settings. Applying this draft only changes the form; submit Save Workspace sections to replace the latest settings.':state.sectionsDraftApplied?'Review the selected sections, then submit Save Workspace sections to apply them.':'The canonical Workspace sections are unchanged. Reopen Settings after reconnecting, review the draft, then apply and save.')+'</p>'+btn('apply-sections-draft',state.sectionsDraftApplied?'Reload saved section choices':state.sectionsDraftConflict?'Rebase draft onto latest settings':'Review saved section choices','vos-link')+' '+btn('discard-sections-draft','Discard section draft','vos-link')+'</section>':(state.sectionsDraftStorageError?'<p class="vos-error" role="status">'+esc(state.sectionsDraftStorageError)+'</p>':'');
    const applyDraft=draft&&(!state.profileDraftConflict||state.profileDraftApplied);
    const draftNotice=draft?(state.profileDraftConflict?
      '<section class="vos-error" role="alert"><strong>This saved offline draft is based on an older Workspace version.</strong><p>Review the local draft below. Apply it to the latest profile only if you want those values to replace the current profile.</p><details><summary>View saved offline profile draft</summary><p><strong>'+esc(draft.name)+'</strong></p><p>'+esc(draft.description||'No description')+'</p><p>'+ (draft.pinned?'Pinned':'Not pinned')+'</p></details>'+btn('apply-profile-draft','Apply draft to latest Workspace','vos-link')+' '+btn('discard-profile-draft','Discard saved draft','vos-link')+'</section>':
      (state.profileDraftDurable?'<section class="vos-recommendation" role="status"><strong>Offline profile draft saved on this device.</strong><p>Review these values, then select Save Workspace profile to send them to Vishnu.</p>'+btn('discard-profile-draft','Discard saved draft','vos-link')+'</section>':'<section class="vos-error" role="alert"><strong>Connection unavailable; this draft could not be saved on this device.</strong><p>Keep this page open and copy your changes before leaving.</p></section>')):
      (state.profileDraftStorageError?'<p class="vos-error" role="status">'+esc(state.profileDraftStorageError)+'</p>':'');
    return workspaceHeader()+'<form id="vosWorkspaceProfileForm" class="vos-create-form"><h2>Workspace profile</h2>'+
      '<p class="vos-muted">Update this Workspace’s saved details. Linked records stay in their canonical modules.</p>'+
      draftNotice+
      '<label for="vosWorkspaceName">Workspace name<input id="vosWorkspaceName" name="name" value="'+esc(applyDraft?draft.name:workspace.name||'')+'" maxlength="120" required></label>'+
      '<label for="vosWorkspaceDescription">Description<textarea id="vosWorkspaceDescription" name="description" maxlength="2000">'+esc(applyDraft?draft.description:workspace.description||'')+'</textarea></label>'+
      '<label class="vos-module-choice"><input type="checkbox" name="pinned" '+((applyDraft?draft.pinned:workspace.pinned)?'checked':'')+'><span><strong>Pin this Workspace</strong><small>Keep it near the top of the Workspace library.</small></span></label>'+
      '<button class="vos-btn vos-primary" type="submit" '+(state.profileBusy?'disabled':'')+'>'+(state.profileBusy?'Saving…':'Save Workspace profile')+'</button>'+
      (state.profileStatus?'<p role="status" aria-live="polite">'+esc(state.profileStatus)+'</p>':'')+'</form>'+
      '<form id="vosWorkspaceModulesForm" class="vos-create-form"><h2>Workspace sections</h2>'+
      '<p class="vos-muted">Choose which sections appear in this Workspace. Hiding a section does not delete or change its canonical data.</p>'+sectionsDraftNotice+
      '<div class="vos-module-choices">'+workspaceModules.map(([id,label])=>'<label class="vos-module-choice"><input type="checkbox" data-vos-module-setting="'+id+'" '+(enabled.includes(id)?'checked':'')+'><span><strong>'+esc(label)+'</strong><small>Show this section in Workspace navigation</small></span></label>').join('')+'</div>'+
      '<button class="vos-btn vos-primary" type="submit">Save Workspace sections</button>'+(state.sectionsStatus?'<p role="status" aria-live="polite">'+esc(state.sectionsStatus)+'</p>':'')+'</form>';
  }
  function studioPanel(panel,i){
    const match=panel.kind==='project'?(state.summary?.projects||[]).find(p=>p.id===panel.resource_id):null;
    const workItem=panel.kind==='work'?state.workOrders.find(item=>String(item.work_order_id||item.id||'')===String(panel.resource_id)):null;
    const agent=panel.kind==='agent'?state.agentRefs.find(item=>String(item.id)===String(panel.resource_id)):null;
    const file=['file','image'].includes(panel.kind)?state.workspaceFiles.find(item=>String(item.id)===String(panel.resource_id)&&(!panel.project_id||String(item.project_id)===String(panel.project_id))):null;
    const artifact=panel.kind==='artifact'?state.workspaceArtifacts.find(item=>String(item.id)===String(panel.resource_id)&&(!panel.project_id||String(item.project_id)===String(panel.project_id))):null;
    const conversation=panel.kind==='conversation'?state.conversations.find(item=>String(item.id)===String(panel.resource_id)):null;
    const product=panel.kind==='product'?state.products.find(item=>String(item.id)===String(panel.resource_id)):null;
    const knowledge=['knowledge','note'].includes(panel.kind)?state.knowledgeDocuments.find(document=>String(document.id)===String(panel.resource_id)):null;
    const codeProject=panel.kind==='code'?(state.summary?.projects||[]).find(p=>p.id===panel.project_id):null;
    const codeFile=codeProject?.files?.find(file=>file.id===panel.resource_id&&file.kind==='deliverable');
    const threeD=panel.kind==='3d_preview'?state.threeDPreviews[panel.resource_id]:null;
    const threeDProject=panel.kind==='3d_preview'?(state.summary?.projects||[]).find(p=>p.id===panel.project_id):null;
    const diagramProject=panel.kind==='diagram'?(state.summary?.projects||[]).find(p=>p.id===panel.project_id):null;
    const diagramFile=diagramProject?.files?.find(file=>file.id===panel.resource_id&&file.kind==='deliverable'&&file.media_type==='application/json; charset=utf-8');
    const title=match?.name||workItem?.title||agent?.name||file?.title||artifact?.title||conversation?.title||product?.name||knowledge?.title||threeD?.title||diagramFile?.title||codeFile?.title||panel.label||'Unavailable resource';
    const tasks=(match?.tasks||[]).slice(0,5);
    const files=(match?.files||[]).slice(0,4);
    const taskRows=tasks.map(task=>'<li><strong>'+esc(task.title||'Untitled task')+'</strong>'+badge(String(task.status||'planned').replaceAll('_',' '))+'<small>'+esc(task.owner||'Unassigned')+(task.due_date?' · Due '+esc(task.due_date):'')+'</small></li>').join('');
    const fileRows=files.map(file=>'<li><strong>'+esc(file.title||'Project file')+'</strong>'+badge(file.kind||'File')+'</li>').join('');
    const dock=['left','right'].includes(panel.dock)?panel.dock:'auto';
    return '<article class="vos-studio-panel" data-panel="'+i+'" draggable="true" aria-label="'+esc(title)+'; draggable Studio panel"><header><strong>'+esc(title)+'</strong>'+
      btn('focus:'+i,'⤢','vos-link','aria-label="Focus panel"')+
      btn('move:'+i,'↔','vos-link','aria-label="Move panel to next position"')+
      btn('dock:'+i,'Dock: '+esc(dock),'vos-link','aria-label="Change panel dock; currently '+esc(dock)+'"')+
      btn('remove:'+i,'×','vos-link','aria-label="Remove panel"')+'</header>'+
      '<p class="vos-muted">'+esc(panel.kind)+' · '+(match?'Linked canonical Project':workItem?'Canonical Work item':agent?'Linked canonical Agent':panel.kind==='image'&&file?'Canonical Project image metadata':file?'Linked Project file metadata':artifact?'Linked Project deliverable metadata':conversation?'Linked canonical Conversation metadata':product?'Linked canonical Product metadata':knowledge?'Linked canonical Knowledge':threeD?.markup?'Canonical Visualize 3D · '+threeD.nodeCount+' nodes':diagramFile?'Canonical Project diagram · version '+Number(diagramFile.current_version||1):codeFile?'Canonical Project file · version '+Number(codeFile.current_version||1):'Resource not available')+'</p>'+
      (workItem?'<p>'+esc(workItem.description||'Canonical Work item from a linked Project.')+'</p>'+badge(workItem.status||'Open')+'<p class="vos-muted">'+esc((state.summary?.projects||[]).find(project=>String(project.id)===String(workItem.project_id))?.name||'Linked Project')+'</p>'+btn('work-project:'+workItem.project_id,'Open Project Work →','vos-link'):
      agent?'<p>'+esc(String(agent.role||'agent').replaceAll('_',' '))+' · '+esc(agent.description||'Canonical Agent')+'</p>'+btn('open-agent:'+agent.id,'Open Agent →','vos-link'):
      file?'<p>'+esc(file.media_type||file.kind||'Project file')+' · '+esc(file.project_name||'Linked Project')+'</p>'+btn('file-project:'+file.project_id,'Open Project Files →','vos-link'):
      artifact?'<p>'+esc(artifact.deliverable_status||'Saved')+' · v'+esc(artifact.current_version||1)+' · '+esc(artifact.project_name||'Linked Project')+'</p>'+btn('open-artifact|'+encodeURIComponent(artifact.project_id)+'|'+encodeURIComponent(artifact.id),'Open deliverable →','vos-link'):
      conversation?'<p>'+esc(formattedDate(conversation.updated_at)||'Canonical conversation')+' · '+(conversation.closed_at?'Closed':'Active')+'</p>'+(!conversation.closed_at?btn('open-conversation:'+conversation.id,'Open Conversation →','vos-link'):''):
      product?'<p>'+esc(String(product.product_type||'product').replaceAll('_',' '))+' · '+esc(product.status||'development')+' · v'+esc(product.version||'')+'</p>'+(product.status==='archived'?'':btn('open-product:'+product.id,'Open Product →','vos-link')):
      (match?'<p>'+esc(match.description||'No project description is available.')+'</p>'+badge(match.status)+
        '<div class="vos-studio-data"><section><h3>Project plan</h3><p class="vos-muted">'+Number(match.done_count||0)+' of '+Number(match.task_count||tasks.length)+' tasks complete · '+Number(match.milestones?.length||0)+' milestones</p>'+
        (taskRows?'<ul>'+taskRows+'</ul>':'<p class="vos-muted">No canonical tasks are recorded yet.</p>')+btn('project-plan:'+match.id,'Open Project Plan →','vos-link')+'</section>'+
        '<section><h3>Project files</h3>'+(fileRows?'<ul>'+fileRows+'</ul>':'<p class="vos-muted">No files are attached to this Project.</p>')+btn('file-project:'+match.id,'Open Project Files →','vos-link')+'</section></div>'+
        btn('project:'+match.id,'Open Project Overview →','vos-link'):
      knowledge?'<p class="vos-muted">'+esc(knowledge.filename||knowledge.media_type||'Canonical Knowledge')+' · '+esc(knowledge.access_class||'owner')+'</p><p>Content stays in the canonical Knowledge library and is checked again when opened.</p>'+btn('open-knowledge:'+knowledge.id,'Open in Knowledge →','vos-link'):
      threeDProject?threeDPanelPreview(panel.resource_id,threeD):
      diagramFile?diagramPanelPreview(diagramProject.id,diagramFile):
      codeFile?'<p>Source stays in the linked Project’s versioned file store. Editing creates a new immutable version.</p>'+btn('edit-code:'+codeProject.id+':'+codeFile.id,'Edit source →','vos-link'):
      '<p class="vos-muted">This item is not currently reachable. No data has been copied.</p>'))+'</article>';
  }
  function studioPage(){
    const panels=state.view?.layout?.panels||[];
    const narrowed=state.focusPanel===null?panels:panels.filter((_,i)=>i===state.focusPanel);
    let panelGrid='<div class="vos-empty">Your Studio is ready. Add an existing Project to the workbench.</div>';
    if(narrowed.length&&state.focusPanel===null&&state.layoutMode==='split'){
      const splitAt=Math.ceil(panels.length/2);
      const leftPanels=[],rightPanels=[];
      panels.forEach((panel,index)=>{
        if(panel.dock==='left')leftPanels.push([panel,index]);
        else if(panel.dock==='right')rightPanels.push([panel,index]);
        else (index<splitAt?leftPanels:rightPanels).push([panel,index]);
      });
      const left=leftPanels.map(([panel,index])=>studioPanel(panel,index)).join('');
      const right=rightPanels.map(([panel,index])=>studioPanel(panel,index)).join('')||'<p class="vos-muted vos-split-empty">Dock a panel right or add another panel to use the second pane.</p>';
      panelGrid='<div class="vos-studio-grid vos-split" style="--vos-split-ratio:'+state.splitRatio+'%"><div class="vos-studio-split-pane">'+left+'</div><div class="vos-studio-split-divider" data-vos-splitter role="separator" tabindex="0" aria-orientation="vertical" aria-valuemin="30" aria-valuemax="70" aria-valuenow="'+state.splitRatio+'" aria-valuetext="Left pane '+state.splitRatio+' percent" aria-label="Resize split panes using arrow keys or drag"></div><div class="vos-studio-split-pane">'+right+'</div></div>';
    }else if(narrowed.length){
      panelGrid='<div class="vos-studio-grid '+(state.focusPanel!==null?'focused':state.layoutMode==='list'?'vos-list':'')+'">'+narrowed.map((panel,index)=>studioPanel(panel,state.focusPanel===null?index:state.focusPanel)).join('')+'</div>';
    }
    return workspaceHeader()+
      '<div class="vos-studio-toolbar">'+btn('add-panel','＋ Project','vos-primary')+btn('add-work-panel','＋ Work item','vos-primary')+btn('add-agent-panel','＋ Agent','vos-primary')+btn('add-file-panel','＋ File','vos-primary')+btn('add-image-panel','＋ Image','vos-primary')+btn('add-artifact-panel','＋ Deliverable','vos-primary')+btn('add-conversation-panel','＋ Conversation','vos-primary')+btn('add-product-panel','＋ Product','vos-primary')+btn('add-knowledge-panel','＋ Knowledge','vos-primary')+btn('add-note-panel','＋ Note','vos-primary')+btn('new-code','＋ Code','vos-primary')+btn('new-diagram','＋ Diagram','vos-primary')+btn('new-3d','＋ 3D Preview','vos-primary')+
      btn('layout','Layout: '+esc(state.layoutMode))+
      btn('views','Views ▾')+btn('save-view','Save View')+
      (state.focusPanel!==null?btn('unfocus','Exit Focus'):'')+'</div>'+
      (state.studioDraft?'<section class="'+(state.studioDraftConflict?'vos-error':'vos-recommendation')+'" role="'+(state.studioDraftConflict?'alert':'status')+'"><strong>'+(state.studioDraftApplied?'Local Studio draft loaded for review.':state.studioDraftConflict?'A saved offline Studio draft is based on an older view.':'Offline Studio layout draft saved on this device.')+'</strong><p>'+(state.studioDraftConflict?'The saved view changed while this draft was offline. Review the latest saved values in Studio; loading the draft will not write it until you select Save View.':state.studioDraftApplied?'Review the layout, then select Save View to apply it to Vishnu.':'The canonical Studio view is unchanged. Reconnect, reopen this Workspace, and review the draft before saving it.')+'</p>'+btn('apply-studio-draft',state.studioDraftApplied?'Reload local draft':'Review local layout draft','vos-link')+' '+btn('discard-studio-draft','Discard local draft','vos-link')+'</section>':(state.studioDraftStorageError?'<p class="vos-error" role="status">'+esc(state.studioDraftStorageError)+'</p>':''))+
      (state.viewConflict?'<section class="vos-error" role="alert"><strong>This saved Studio view changed in another session.</strong><p>Your current layout is still open in this page. Choose the latest saved view, or keep your layout and review it before saving again.</p>'+btn('view-conflict-latest','Load latest saved view','vos-link')+' '+btn('view-conflict-rebase','Keep my layout and review','vos-link')+'</section>':'')+
      section('Open panels ('+panels.length+')',
      panelGrid)+
      (state.codeEditor?codeEditorForm():'')+(state.diagramEditor?diagramEditorForm():'')+(state.threeDChooser?threeDCreateForm():'')+
      '<p class="vos-muted">Choose grid, list or split view. In split view, set each panel to Dock: left, Dock: right, or Auto. Drag panels to reorder, or use Move panel to next position. Save View keeps docking and layout for this Workspace. Panels reference canonical Workspace resources; Code and Diagram edits create versioned Project files.</p>';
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
      ['settings','Open Settings','Settings','external:settings'],
      ['dashboard','Open Mission Control','Navigation','external:dashboard'],
      ['today','Open Today','Today','external:today'],
      ['notifications','Open Notifications','Work','external:notifications'],
      ['workflows','Open Workflows','Work','external:workflows'],
      ['files','Open My Files','Files','external:file-preview'],
      ['memory','Open Memory','Knowledge','external:memory'],
      ['tools','Open Apps & Tools','Tools','external:tools'],
      ['devices','Open Trusted Devices','Devices','external:devices'],
      ['activity','Open Activity','Activity','external:activities'],
      ['products','Open Products','Products','external:products'],
      ['system','Open System Status','Settings','external:system']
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
        else if(/\b(notification|notifications|alert|alerts|inbox)\b/.test(phrase))addIntent('notifications');
        else if(/\b(workflow|workflows|automation|automations)\b/.test(phrase))addIntent('workflows');
        else if(/\b(file|files|asset|assets|upload)\b/.test(phrase))addIntent('files');
        else if(/\b(product|products)\b/.test(phrase))addIntent('products');
        else if(/\b(device|devices|phone|laptop)\b/.test(phrase))addIntent('devices');
        else if(/\b(activity|activities|history|audit)\b/.test(phrase))addIntent('activity');
        else if(/\b(tool|tools|integration|integrations|capability|capabilities)\b/.test(phrase))addIntent('tools');
        else if(/\b(system|runtime|health|status)\b/.test(phrase))addIntent('system');
        else if(/\b(project|projects)\b/.test(phrase))addIntent('projects');
        else if(/\b(agent|agents|workers)\b/.test(phrase))addIntent('agents');
        else if(/\b(approval|approvals|review|attention|pending)\b/.test(phrase))addIntent('attention');
        else if(/\b(knowledge)\b/.test(phrase))addIntent('knowledge');
        else if(/\b(memory|memories)\b/.test(phrase))addIntent('memory');
        else if(/\b(setting|settings|preferences)\b/.test(phrase))addIntent('settings');
        else if(/\b(dashboard|mission control|overview)\b/.test(phrase))addIntent('dashboard');
        else if(/\b(today|calendar|schedule)\b/.test(phrase))addIntent('today');
        else if(/\b(work|task|tasks|execution)\b/.test(phrase))addIntent('work');
        else if(/\b(home|start page)\b/.test(phrase))addIntent('home');
        else if(/\b(workspace|workspaces|space|spaces)\b/.test(phrase))addIntent('workspaces');
      }
    }
    const intentRows=intentCandidates.filter(([,label,category])=>state.commandFilter==='all'||category.toLowerCase()===state.commandFilter).map(([,label,category,action])=>
      '<button class="vos-list-row" data-vos="'+esc(action)+'" type="button"><strong>'+esc(label)+'</strong><span>Suggested destination</span><span>→</span></button>').join('');
    const modelCommand=state.commandSuggestion&&commands.find(item=>item[0]===state.commandSuggestion.destination_id);
    const modelSuggestion=modelCommand?section('Vishnu suggestion','<p class="vos-muted" role="status">'+esc(state.commandSuggestion.reason)+'</p><button class="vos-list-row" data-vos="'+esc(modelCommand[3])+'" type="button"><strong>'+esc(modelCommand[1])+'</strong><span>Review and open this destination</span><span>→</span></button>'):'';
    const visible=commands.filter(([id,label,category])=>
      (!q||[label,category].join(' ').toLowerCase().includes(q))&&
      (state.commandFilter==='all'||category.toLowerCase()===state.commandFilter));
    const actionByRecent={workspaces:'nav:workspaces','create-workspace':'create',projects:'external:projects',agents:'external:agents',attention:'attention',home:'nav:home',work:'external:work',knowledge:'external:knowledge',settings:'external:settings',dashboard:'external:dashboard',today:'external:today',notifications:'external:notifications',workflows:'external:workflows',files:'external:file-preview',memory:'external:memory',tools:'external:tools',devices:'external:devices',activity:'external:activities',products:'external:products',system:'external:system'};
    const recentRows=state.commandRecents.map(recent=>{
      const action=recent.command_id==='workspace'?'open:'+recent.target_id:actionByRecent[recent.command_id];
      if(!action)return '';
      const label=recent.command_id==='workspace'?'Open '+recent.workspace_name:({workspaces:'Open Workspaces','create-workspace':'Create Workspace',projects:'Open Projects',agents:'Show active Agents',attention:'Review pending approvals',home:'Go Home',work:'Open Work',knowledge:'Open Knowledge',settings:'Open Settings',dashboard:'Open Mission Control',today:'Open Today',notifications:'Open Notifications',workflows:'Open Workflows',files:'Open My Files',memory:'Open Memory',tools:'Open Apps & Tools',devices:'Open Trusted Devices',activity:'Open Activity',products:'Open Products',system:'Open System Status'})[recent.command_id];
      if(q&&!label.toLowerCase().includes(q))return '';
      return '<button class="vos-list-row" data-vos="'+esc(action)+'" type="button"><strong>'+esc(label)+'</strong><span>Recent</span><span>→</span></button>';
    }).join('');
    return '<div class="vos-command-backdrop" data-vos="close-command"><div class="vos-command-panel" role="dialog" aria-modal="true" aria-labelledby="vosCommandTitle" tabindex="-1">'+
      '<div class="vos-command-title"><h2 id="vosCommandTitle">Command Center</h2>'+btn('close-command','×','vos-icon-btn')+
      '<p>What do you want Vishnu to do?</p></div>'+
      '<label class="vos-search vos-command-input">&gt;_ <input data-vos-input="command" aria-label="Command" placeholder="What do you want Vishnu to do?" value="'+esc(state.commandText)+'" autocomplete="off"></label>'+
      '<p class="vos-muted">Suggestions only open a Vishnu section after you select it. They cannot run commands or change records.</p>'+
      btn('ask-command-intent',state.commandSuggestionBusy?'Understanding request…':'Ask Vishnu to suggest a section','vos-link',state.commandSuggestionBusy?'disabled aria-busy="true"':'')+
      (state.commandSuggestionBusy?'<p class="vos-muted" role="status" aria-live="polite">Finding a safe section for your request…</p>':'')+
      (state.commandSuggestionError?'<p class="vos-error" role="alert">'+esc(state.commandSuggestionError)+'</p>':'')+
      modelSuggestion+
      '<div class="vos-filters">'+['all','navigation','create','work','agents','workspaces','today','knowledge','files','products','tools','devices','activity','settings'].map(x=>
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
  function conversationChooser(){
    if(!state.conversationChoices)return '';
    const linked=new Set((state.workspace?.links||[]).filter(link=>link.kind==='conversation').map(link=>link.resource_id));
    const rows=state.conversationChoices.filter(item=>!linked.has(item.id)).map(item=>'<button type="button" class="vos-list-row" data-vos="link-conversation-id:'+esc(item.id)+'"><strong>'+esc(item.title||'Conversation')+'</strong><span>'+esc(formattedDate(item.updated_at)||'Canonical conversation')+'</span><span>→</span></button>').join('');
    return '<div class="vos-command-backdrop" data-vos="close-conversations"><div class="vos-command-panel" role="dialog" aria-modal="true" aria-labelledby="vosConversationsTitle"><div class="vos-command-title"><h2 id="vosConversationsTitle">Link an existing Conversation</h2>'+btn('close-conversations','×','vos-icon-btn')+'<p>Choose an active canonical conversation. Its messages remain in Conversations.</p></div>'+(rows||'<p class="vos-muted">There are no unlinked active Conversations available.</p>')+'</div></div>';
  }
  function workChooser(){
    if(!state.workChoices)return '';
    const linked=new Set((state.workspace?.links||[]).filter(link=>link.kind==='work').map(link=>link.resource_id));
    const rows=state.workChoices.filter(item=>!linked.has(item.work_order_id)).map(item=>'<button type="button" class="vos-list-row" data-vos="choose-work-id:'+esc(item.work_order_id)+'"><strong>'+esc(item.title||'Work item')+'</strong>'+badge(item.status||'Open')+'<span>'+esc(item.project_name||'Linked Project')+'</span><span>→</span></button>').join('');
    return '<div class="vos-command-backdrop" data-vos="close-work"><div class="vos-command-panel" role="dialog" aria-modal="true" aria-labelledby="vosWorkTitle"><div class="vos-command-title"><h2 id="vosWorkTitle">Link canonical Work</h2>'+btn('close-work','×','vos-icon-btn')+'<p>Select a WorkOrder from a Project already linked to this Workspace.</p></div>'+(rows||'<p class="vos-muted">No unlinked Work items are available from linked Projects.</p>')+'</div></div>';
  }
  function workEvidenceDialog(){
    const selected=state.workEvidence;
    if(!selected)return '';
    const body=state.workEvidenceLoading?'<p class="vos-muted">Loading canonical evidence…</p>':state.workEvidenceError?'<p class="vos-error" role="alert">'+esc(state.workEvidenceError)+'</p>':'<pre class="vos-evidence-json">'+esc(JSON.stringify(selected.evidence??[],null,2))+'</pre>';
    return '<div class="vos-command-backdrop" data-vos="close-work-evidence"><div class="vos-command-panel" role="dialog" aria-modal="true" aria-labelledby="vosWorkEvidenceTitle"><div class="vos-command-title"><h2 id="vosWorkEvidenceTitle">Work evidence</h2>'+btn('close-work-evidence','×','vos-icon-btn')+'<p>'+esc(selected.title||'Canonical Work item')+' · Read only · Evidence remains in Project Work.</p></div>'+body+'</div></div>';
  }
  function productChooser(){
    if(!state.productChoices)return '';
    const linked=new Set((state.workspace?.links||[]).filter(link=>link.kind==='product').map(link=>link.resource_id));
    const rows=state.productChoices.filter(item=>!linked.has(item.id)).map(item=>'<button type="button" class="vos-list-row" data-vos="choose-product-id:'+esc(item.id)+'"><strong>'+esc(item.name||'Product')+'</strong>'+badge(item.status||'development')+'<span>'+esc((item.product_type||'product').replaceAll('_',' '))+' · v'+esc(item.version||'')+'</span><span>→</span></button>').join('');
    return '<div class="vos-command-backdrop" data-vos="close-products"><div class="vos-command-panel" role="dialog" aria-modal="true" aria-labelledby="vosProductsTitle"><div class="vos-command-title"><h2 id="vosProductsTitle">Link canonical Product</h2>'+btn('close-products','×','vos-icon-btn')+'<p>Select an existing active Product. Its configuration and lifecycle stay in Products.</p></div>'+(rows||'<p class="vos-muted">No unlinked active Products are available.</p>')+'</div></div>';
  }
  function artifactChooser(){
    if(!state.artifactChoices)return '';
    const rows=state.artifactChoices.map(item=>'<button type="button" class="vos-list-row" data-vos="choose-artifact:'+esc(item.id)+'"><strong>'+esc(item.title||'Project deliverable')+'</strong>'+badge(item.deliverable_status||'saved')+'<span>'+esc(item.project_name||'Linked Project')+' · v'+esc(item.current_version||1)+'</span><span>→</span></button>').join('');
    return '<div class="vos-command-backdrop" data-vos="close-artifacts"><div class="vos-command-panel" role="dialog" aria-modal="true" aria-labelledby="vosArtifactsTitle"><div class="vos-command-title"><h2 id="vosArtifactsTitle">Link a Project deliverable</h2>'+btn('close-artifacts','×','vos-icon-btn')+'<p>Select an existing canonical deliverable from a Project linked to this Workspace. Content and versions stay in Project Files.</p></div>'+(rows||'<p class="vos-muted">No unlinked deliverables are available from linked Projects.</p>')+'</div></div>';
  }
  function connectionNotice(){
    if(state.connectionStatus==='offline')return '<div class="vos-error" role="alert"><strong>You’re offline.</strong> Workspace information and actions need a connection. Your latest changes may not have been saved.</div>';
    if(state.connectionStatus==='unavailable')return '<div class="vos-error" role="alert"><strong>The Vishnu server is unavailable.</strong> Check that the local runtime is running. Your latest changes may not have been saved. '+btn('reload','Try again','vos-link')+'</div>';
    if(state.connectionStatus==='restored')return '<div class="vos-recommendation" role="status"><strong>Connection restored.</strong> Refresh this Workspace to load the latest information. '+btn('reload','Refresh Workspace','vos-link')+'</div>';
    return '';
  }
  function render(){
    if(root.classList.contains('vos-hidden'))return;
    const content=state.page==='workspaces'?workspacesPage():state.page==='create'?createPage():
      state.page==='overview'?summaryPage():state.page==='work'?workPage():state.page==='products'?productsPage():state.page==='files'?filesPage():state.page==='agents'?agentsPage():state.page==='knowledge'?knowledgePage():state.page==='conversations'?conversationsPage():state.page==='activity'?activityPage():state.page==='settings'?workspaceSettingsPage():studioPage();
    root.innerHTML=nav()+'<div class="vos-main">'+
      '<div class="vos-mobile-header">'+btn('menu','☰','vos-icon-btn')+'<strong>V I S H N U</strong>'+
      btn('command','⌕','vos-icon-btn')+'</div>'+
      header()+'<main class="vos-page">'+connectionNotice()+loading()+error()+content+'</main></div>'+mobileNav()+commandPalette()+attentionDialog()+workEvidenceDialog()+projectChooser()+knowledgeChooser()+conversationChooser()+workChooser()+productChooser()+agentChooser()+artifactChooser();
    const focused=root.querySelector('[data-vos-input="command"]');
    if(state.command&&focused)focused.focus();
    if(state.diagramEditor)updateDiagramPreview();
  }
  function show(page){
    window.vishnuRouteGeneration=(Number(window.vishnuRouteGeneration)||0)+1;
    state.page=page;
    root.classList.remove('vos-hidden','vos-command-only');
    document.body.classList.remove('focused-module');
    document.getElementById('modulePanel')?.classList.remove('open');
    document.body.classList.remove('workspace-canonical-mode','reference-pages-mode');
    document.body.classList.add('vos-active');
    render();
  }
  function hide(){
    window.vishnuRouteGeneration=(Number(window.vishnuRouteGeneration)||0)+1;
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
      state.connectionStatus='online';
      state.workspaces=result.workspaces||[];
      try{
        const scope=await ensureWorkspaceDraftScope();
        if(scope){
          const saved=await Promise.all(state.workspaces.map(async workspace=>[String(workspace.id),await readProfileDraft(scope,metadataDraftStorageId(workspace.id))]));
          state.metadataDrafts=Object.fromEntries(saved.filter(([,draft])=>draft?.kind==='workspace-metadata-action'));
          const coverDrafts=await Promise.all(state.workspaces.map(async workspace=>[String(workspace.id),await readProfileDraft(scope,coverUploadStorageId(workspace.id))]));
          state.coverUploads=Object.fromEntries(coverDrafts.flatMap(([id,draft])=>{
            if(draft?.kind==='workspace-cover-remove'&&draft.scope===scope&&String(draft.workspace_id)===id)return [[id,{...draft,busy:false}]];
            if(draft?.kind!=='workspace-cover-upload'||draft.scope!==scope||String(draft.workspace_id)!==id||!(draft.file instanceof Blob)||!['image/png','image/jpeg','image/webp'].includes(draft.type)||!draft.file.size||draft.file.size>2*1024*1024)return [];
            const file=new File([draft.file],String(draft.name||'workspace-cover'),{type:draft.type,lastModified:Number(draft.last_modified)||Date.now()});
            return [[id,{...draft,file,busy:false}]];
          }));
        }else {state.metadataDrafts={};state.coverUploads={};}
      }catch(error){state.metadataDraftMessage=error?.message||'Saved Workspace changes could not be checked on this device.';}
      if(selectFirst&&!state.selected)state.selected=state.workspaces[0]?.id||null;
      try{
        const legacy=await api('/imports/legacy');
        state.legacySyncIntervalSeconds=Number(legacy.auto_sync_interval_seconds)||900;
        scheduleLegacyAutoSync(state.legacySyncIntervalSeconds);
        state.legacyImportRows=(legacy.workspaces||[]).length?(legacy.workspaces||[]):null;
        state.legacyImportError='';
      }catch{state.legacyImportRows=null;}
    }catch(error){state.error=error.message||'Workspaces could not be loaded';}
    finally{state.loading=false;render();}
  }
  async function applyMetadataDraft(id){
    id=String(id||'');const draft=state.metadataDrafts[id],workspace=state.workspaces.find(item=>String(item.id)===id);
    if(!draft?.operation||!workspace||state.metadataDraftBusy[id])return;
    state.metadataDraftBusy[id]=true;state.metadataDraftErrors[id]='';state.metadataDraftMessage='Applying the reviewed change through the canonical Workspace API…';render();
    try{
      const patch=draft.operation.type==='pin'?{pinned:Boolean(draft.operation.value)}:
        draft.operation.type==='status'?{status:draft.operation.value}:null;
      if(!patch)throw new Error('This saved Workspace change has an unsupported action.');
      await api('/'+encodeURIComponent(id),{method:'PATCH',body:JSON.stringify({...patch,expected_updated_at:String(workspace.updated_at||'')})});
      await removeProfileDraft(state.workspaceDraftScope,metadataDraftStorageId(id));
      delete state.metadataDrafts[id];delete state.metadataDraftErrors[id];
      state.metadataDraftMessage='The canonical Workspace confirmed the reviewed change.';
      await refresh();
    }catch(error){
      if(error.status===409){
        state.metadataDraftErrors[id]='The Workspace changed again while applying this action. Review the latest state and apply it again.';
        await refresh();
      }else state.metadataDraftErrors[id]=error?.message||'The saved Workspace change could not be applied.';
      state.metadataDraftMessage='The local change is still saved; canonical state was not confirmed.';
    }finally{delete state.metadataDraftBusy[id];render();}
  }
  async function openWorkspace(id, page='overview'){
    const generation=++state.openGeneration;
    if(String(state.selected||'')!==String(id)){
      state.profileStatus='';state.profileDraft=null;state.profileDraftConflict=false;state.profileDraftApplied=false;state.profileDraftStorageError='';state.profileDraftDurable=false;
      state.studioDraft=null;state.studioDraftApplied=false;state.studioDraftConflict=false;state.studioDraftDurable=false;state.studioDraftStorageError='';
      state.sectionsDraft=null;state.sectionsDraftApplied=false;state.sectionsDraftConflict=false;state.sectionsDraftDurable=false;state.sectionsDraftStorageError='';state.sectionsStatus='';
      state.linkDraft=null;state.linkDraftError='';state.linkDraftStatus='';
    }
    window.vishnuRouteGeneration=(Number(window.vishnuRouteGeneration)||0)+1;
    state.error='';state.loading=true;state.selected=id;
    state.page=page;root.classList.remove('vos-command-only','vos-hidden');
    document.body.classList.remove('focused-module');
    document.getElementById('modulePanel')?.classList.remove('open');
    document.body.classList.remove('workspace-canonical-mode','reference-pages-mode');
    document.body.classList.add('vos-active');render();
    try{
      const result=await api('/'+encodeURIComponent(id)+'/summary');
      if(generation!==state.openGeneration)return;
      state.connectionStatus='online';
      state.workspace=result.workspace;state.summary=result;
      state.profileDraft=null;state.profileDraftConflict=false;state.profileDraftApplied=false;state.profileDraftStorageError='';state.profileDraftDurable=false;
      try{
        const sessionStatus=await bridge().api('/status');
        rememberWorkspaceDraftScope(sessionStatus?.workspace_draft_scope||'');
        if(state.workspaceDraftScope){
          const savedLinks=await readProfileDraft(state.workspaceDraftScope,linkDraftStorageId(id));
          state.linkDraft=savedLinks?.kind==='workspace-links'&&savedLinks.workspace_id===id?savedLinks:null;
          state.profileDraft=await readProfileDraft(state.workspaceDraftScope,id);
          state.profileDraftDurable=Boolean(state.profileDraft);
          state.profileDraftConflict=Boolean(state.profileDraft&&
            String(state.profileDraft.base_updated_at||'')!==String(result.workspace.updated_at||''));
          const savedSections=await readProfileDraft(state.workspaceDraftScope,'sections:'+id);
          state.sectionsDraft=savedSections?.kind==='workspace-sections'&&savedSections.workspace_id===id?savedSections:null;
          state.sectionsDraftDurable=Boolean(state.sectionsDraft);
          state.sectionsDraftApplied=false;state.sectionsStatus='';state.sectionsDraftStorageError='';
          state.sectionsDraftConflict=Boolean(state.sectionsDraft&&
            String(state.sectionsDraft.base_updated_at||'')!==String(result.workspace.updated_at||''));
        }
      }catch(error){
        state.profileDraft=null;state.profileDraftDurable=false;
        state.profileDraftStorageError=error?.message||'Offline Workspace drafts are unavailable in this browser.';
      }
      if(generation!==state.openGeneration)return;
      state.settingsModules=[...(state.workspace.enabled_modules||workspaceModules.map(([key])=>key))];
      const related=new Set((state.workspace.links||[]).filter(l=>l.kind==='project').map(l=>l.resource_id));
      state.workError='';
      let workResponse,attentionResponse;
      try{workResponse={status:'fulfilled',value:await bridge().api('/work/summary')};}
      catch(reason){workResponse={status:'rejected',reason};}
      try{attentionResponse={status:'fulfilled',value:await bridge().api('/work/attention')};}
      catch(reason){attentionResponse={status:'rejected',reason};}
      if(generation!==state.openGeneration)return;
      if(workResponse.status==='fulfilled'){
        const directWorkIds=new Set((state.workspace.links||[]).filter(link=>link.kind==='work').map(link=>link.resource_id));
        state.workOrders=(workResponse.value.work_orders||[]).filter(w=>related.has(w.project_id)&&
          (!['COMPLETED','CANCELLED'].includes(String(w.status||'').toUpperCase())||directWorkIds.has(String(w.work_order_id||w.id||''))));
        state.workProjects=(workResponse.value.projects||[]).filter(project=>related.has(project.project_id)&&project.plan_id);
      }else{state.workOrders=[];state.workProjects=[];state.workError='Live Work is currently unavailable.';}
      state.attentionError='';
      if(attentionResponse.status==='fulfilled'){
        const snapshot=attentionResponse.value;
        state.attentionItems=Array.isArray(snapshot.items)?snapshot.items:[];
        state.attentionCount=Number(snapshot.counts?.total||state.attentionItems.length);
      }else{state.attentionItems=[];state.attentionCount=0;state.attentionError='Canonical review and recovery status is temporarily unavailable.';}

      state.agentTeams=[];state.agentTeamsError='';
      if(page==='agents'){
        state.agentRefs=[];state.agentRefsError='';
        const [teams,agents]=await Promise.allSettled([
          Promise.all((result.projects||[]).map(async project=>{
            const team=await bridge().api('/agents/projects/'+encodeURIComponent(project.id)+'/team');
            return {project,members:team.members||[]};
          })),
          api('/'+encodeURIComponent(id)+'/agents')
        ]);
        if(generation!==state.openGeneration)return;
        if(teams.status==='fulfilled')state.agentTeams=teams.value;
        else state.agentTeamsError=teams.reason?.message||'Agent team data is unavailable.';
        if(agents.status==='fulfilled')state.agentRefs=agents.value.agents||[];
        else state.agentRefsError=agents.reason?.message||'Direct Agent references are unavailable.';
      }

      state.knowledgeError='';
      if(page==='knowledge'){
        try{const linked=await api('/'+encodeURIComponent(id)+'/knowledge');if(generation!==state.openGeneration)return;state.knowledgeDocuments=linked.documents||[];}
        catch(error){state.knowledgeDocuments=[];state.knowledgeError=error.message||'Workspace Knowledge is unavailable.';}
      }
      if(page==='conversations'){
        try{const linked=await api('/'+encodeURIComponent(id)+'/conversations');if(generation!==state.openGeneration)return;state.conversations=linked.conversations||[];}
        catch(error){state.conversations=[];state.error=error.message||'Workspace Conversations are unavailable.';}
      }
      state.productError='';
      if(page==='products'){
        try{const linked=await api('/'+encodeURIComponent(id)+'/products');if(generation!==state.openGeneration)return;state.products=linked.products||[];}
        catch(error){state.products=[];state.productError=error.message||'Workspace Products are unavailable.';}
      }
      state.fileError='';
      state.artifactError='';
      if(page==='files'){
        const [files,artifacts]=await Promise.allSettled([
          api('/'+encodeURIComponent(id)+'/files'),
          api('/'+encodeURIComponent(id)+'/artifacts')
        ]);
        if(generation!==state.openGeneration)return;
        if(files.status==='fulfilled')state.workspaceFiles=files.value.files||[];
        else{state.workspaceFiles=[];state.fileError=files.reason?.message||'Workspace files are unavailable.';}
        if(artifacts.status==='fulfilled')state.workspaceArtifacts=artifacts.value.artifacts||[];
        else{state.workspaceArtifacts=[];state.artifactError=artifacts.reason?.message||'Project deliverables are unavailable.';}
      }
      state.activityError='';
      if(page==='activity'){
        try{const feed=await api('/'+encodeURIComponent(id)+'/activity?limit=100');if(generation!==state.openGeneration)return;state.activityEvents=feed.activities||[];}
        catch(error){state.activityEvents=[];state.activityError=error.message||'Workspace activity is unavailable.';}
      }

      if(page==='studio'){
        const loaded=await api('/'+encodeURIComponent(id)+'/studio/views');
        if(generation!==state.openGeneration)return;
        state.views=loaded.views||[];
        state.view=state.views[0]||null;
        state.studioDraft=null;state.studioDraftApplied=false;state.studioDraftConflict=false;state.studioDraftDurable=false;state.studioDraftStorageError='';
        if(state.workspaceDraftScope){
          try{
            const savedDraft=await readProfileDraft(state.workspaceDraftScope,'studio:'+id);
            if(savedDraft?.kind==='studio-layout'&&savedDraft.workspace_id===id){
              state.studioDraft=savedDraft;state.studioDraftDurable=true;
              const currentView=savedDraft.view_id?state.views.find(view=>view.id===savedDraft.view_id):null;
              state.studioDraftConflict=Boolean(savedDraft.view_id&&(!currentView||String(currentView.updated_at||'')!==String(savedDraft.base_updated_at||'')));
            }
          }catch(error){state.studioDraftStorageError=error?.message||'The saved offline Studio draft could not be read.';}
        }
        state.layoutMode=['grid','list','split'].includes(state.view?.layout?.mode)?state.view.layout.mode:'grid';
        state.splitRatio=Number.isInteger(state.view?.layout?.split_ratio)&&state.view.layout.split_ratio>=30&&state.view.layout.split_ratio<=70?state.view.layout.split_ratio:50;
        state.focusPanel=null;
        try{const linked=await api('/'+encodeURIComponent(id)+'/knowledge');if(generation!==state.openGeneration)return;state.knowledgeDocuments=linked.documents||[];state.knowledgeError='';}
        catch(error){state.knowledgeDocuments=[];state.knowledgeError=error.message||'Linked Knowledge is unavailable in Studio.';}
        const linkedResources=await Promise.allSettled([
          api('/'+encodeURIComponent(id)+'/agents'),api('/'+encodeURIComponent(id)+'/files'),
          api('/'+encodeURIComponent(id)+'/artifacts'),api('/'+encodeURIComponent(id)+'/conversations'),
          api('/'+encodeURIComponent(id)+'/products')
        ]);
        if(generation!==state.openGeneration)return;
        state.agentRefs=linkedResources[0].status==='fulfilled'?linkedResources[0].value.agents||[]:[];
        state.workspaceFiles=linkedResources[1].status==='fulfilled'?linkedResources[1].value.files||[]:[];
        state.workspaceArtifacts=linkedResources[2].status==='fulfilled'?linkedResources[2].value.artifacts||[]:[];
        state.conversations=linkedResources[3].status==='fulfilled'?linkedResources[3].value.conversations||[]:[];
        state.products=linkedResources[4].status==='fulfilled'?linkedResources[4].value.products||[]:[];
        await loadDiagramSources();
        if(generation!==state.openGeneration)return;
        await load3DPreviews();
        if(generation!==state.openGeneration)return;
      }
    }catch(error){if(generation===state.openGeneration)state.error=error.message||'Workspace unavailable';}
    finally{if(generation===state.openGeneration){state.loading=false;render();}}
  }
  function scheduleLegacyAutoSync(seconds=state.legacySyncIntervalSeconds){
    const interval=Math.max(60,Math.min(Number(seconds)||900,86400));
    state.legacySyncIntervalSeconds=interval;
    if(state.legacySyncTimer)window.clearInterval(state.legacySyncTimer);
    const pollSeconds=Math.max(15,Math.min(60,Math.floor(interval/4)));
    state.legacySyncTimer=window.setInterval(runLegacyAutoSync,pollSeconds*1000);
  }
  async function runLegacyAutoSync(){
    if(state.legacySyncBusy||state.legacyImportRows===null||document.visibilityState==='hidden')return;
    state.legacySyncBusy=true;
    try{
      const due=await api('/imports/legacy/auto-sync/due');
      for(const rawId of due.workspace_ids||[]){
        const id=String(rawId||'');
        if(!id||state.legacySyncInFlight.has(id)||(state.legacySyncRetryAfter[id]||0)>Date.now())continue;
        state.legacySyncInFlight.add(id);
        if(state.page==='workspaces')render();
        try{
          const result=await api('/imports/legacy/'+encodeURIComponent(id),{method:'POST',body:'{}'});
          state.legacySyncRetryAfter[id]=0;
          state.workspaces=state.workspaces.filter(item=>item.id!==result.workspace.id).concat(result.workspace);
          if(state.workspace?.id===result.workspace.id){state.workspace=result.workspace;if(state.summary?.workspace)state.summary.workspace=result.workspace;}
          state.legacyImportRows=(state.legacyImportRows||[]).map(item=>item.id===id?{...item,imported:true,auto_sync_enabled:true,auto_sync_last_at:result.auto_sync_last_at||new Date().toISOString(),auto_sync_last_error:''}:item);
          state.legacyImportMessage='Automatically refreshed '+(state.legacyImportRows.find(item=>item.id===id)?.name||'Workspace')+'. Local conflicts were preserved.';
        }catch(error){
          state.legacySyncRetryAfter[id]=Date.now()+900000;
          try{
            const reported=await api('/imports/legacy/'+encodeURIComponent(id)+'/auto-sync/failure',{
              method:'PUT',body:JSON.stringify({error_code:'refresh_failed'})
            });
            state.legacyImportRows=(state.legacyImportRows||[]).map(item=>item.id===id?{...item,
              auto_sync_last_at:reported.auto_sync_last_at,auto_sync_last_error:reported.auto_sync_last_error}:item);
          }catch{}
          state.legacyImportError='Automatic refresh failed for '+(state.legacyImportRows.find(item=>item.id===id)?.name||'Workspace')+': '+(error.message||'retry later');
        }finally{
          state.legacySyncInFlight.delete(id);
          if(state.page==='workspaces'&&!root.classList.contains('vos-hidden'))render();
        }
      }
    }catch{}
    finally{state.legacySyncBusy=false;}
  }
  async function perform(action){
    if(state.command){
      if(action==='ask-command-intent'){
        const text=state.commandText.trim();
        state.commandSuggestion=null;state.commandSuggestionError='';
        if(text.length<3){state.commandSuggestionError='Describe what you want to find in at least 3 characters.';render();return;}
        state.commandSuggestionBusy=true;render();
        try{
          const result=await api('/commands/suggest',{method:'POST',body:JSON.stringify({text})});
          if(state.command&&state.commandText.trim()===text){
            const suggestion=result.suggestion;
            if(!suggestion||!['workspaces','create','projects','agents','attention','home','work','knowledge','settings','dashboard','today','notifications','workflows','files','memory','tools','devices','activity','products','system'].includes(suggestion.destination_id))throw new Error('Vishnu returned an unsupported destination.');
            state.commandSuggestion=suggestion;
          }
        }catch(error){
          if(state.command&&state.commandText.trim()===text)state.commandSuggestionError=error.message||'Vishnu could not suggest a safe section. Try search instead.';
        }finally{
          if(state.command&&state.commandText.trim()===text){state.commandSuggestionBusy=false;render();}
        }
        return;
      }
      const recentAction={
        'nav:workspaces':{command_id:'workspaces'},create:{command_id:'create-workspace'},
        'external:projects':{command_id:'projects'},'external:agents':{command_id:'agents'},
        attention:{command_id:'attention'},'nav:home':{command_id:'home'},
        'external:work':{command_id:'work'},'external:knowledge':{command_id:'knowledge'},
        'external:settings':{command_id:'settings'},'external:today':{command_id:'today'},
        'external:dashboard':{command_id:'dashboard'},
        'external:notifications':{command_id:'notifications'},'external:workflows':{command_id:'workflows'},
        'external:file-preview':{command_id:'files'},'external:memory':{command_id:'memory'},
        'external:tools':{command_id:'tools'},'external:devices':{command_id:'devices'},
        'external:activities':{command_id:'activity'},'external:products':{command_id:'products'},
        'external:system':{command_id:'system'}
      }[action];
      const payload=action.startsWith('open:')?{command_id:'workspace',target_id:action.slice(5)}:recentAction;
      if(payload){
        try{const result=await api('/commands/recent',{method:'POST',body:JSON.stringify(payload)});state.commandRecents=result.commands||[];}
        catch{/* Recent history is helpful but never blocks a safe navigation action. */}
      }
    }
    if(action==='reload'){if(['studio','overview','work','files','agents','knowledge','conversations','products','activity'].includes(state.page)&&state.workspace)return openWorkspace(state.workspace.id,state.page);return refresh();}
    if(action==='apply-offline-link-draft'){await applyOfflineLinkDraft();return;}
    if(action==='discard-offline-link-draft'){
      if(state.linkDraftBusy)return;
      try{await removeProfileDraft(state.workspaceDraftScope,linkDraftStorageId(state.workspace?.id));state.linkDraft=null;state.linkDraftError='';state.linkDraftStatus='Local link changes discarded. The canonical Workspace was unchanged.';}
      catch(error){state.linkDraftError=error?.message||'Local link changes could not be discarded.';}
      render();return;
    }
    if(action.startsWith('apply-metadata-draft:')){await applyMetadataDraft(action.slice('apply-metadata-draft:'.length));return;}
    if(action.startsWith('discard-metadata-draft:')){
      const id=action.slice('discard-metadata-draft:'.length);
      if(state.metadataDraftBusy[id])return;
      try{await removeProfileDraft(state.workspaceDraftScope,metadataDraftStorageId(id));delete state.metadataDrafts[id];delete state.metadataDraftErrors[id];state.metadataDraftMessage='Saved Workspace change discarded from this device; canonical state is unchanged.';}
      catch(error){state.metadataDraftErrors[id]=error?.message||'The saved Workspace change could not be discarded.';}
      render();return;
    }
    if(action==='command'){openCommand();return;}
    if(action==='close-command'){closeCommand();return;}
    if(action==='back'||action==='workspace-list'||action==='workspaces'){state.command=false;show('workspaces');return refresh();}
    if(action==='classic-workspaces'){
      hide();
      try{await window.vishnuOpenClassicWorkspaces?.();}
      catch(error){bridge()?.showToast?.(error.message||'Classic Workspaces are unavailable.');}
      return;
    }
    if(action==='import-legacy-list'){
      state.legacyImportError='';state.legacyImportMessage='';state.legacyImportRows=null;render();
      try{const result=await api('/imports/legacy');state.legacySyncIntervalSeconds=Number(result.auto_sync_interval_seconds)||900;scheduleLegacyAutoSync(state.legacySyncIntervalSeconds);state.legacyImportRows=result.workspaces||[];}
      catch(error){state.legacyImportError=error.message||'Existing Workspaces could not be loaded';state.legacyImportRows=[];}
      render();return;
    }
    if(action.startsWith('auto-sync:')){
      const legacyId=decodeURIComponent(action.slice(10));if(!legacyId)return;
      const row=(state.legacyImportRows||[]).find(item=>String(item.id)===legacyId);if(!row||!row.imported)return;
      const enabled=!row.auto_sync_enabled;
      state.legacyImportError='';
      try{
        const result=await api('/imports/legacy/'+encodeURIComponent(legacyId)+'/auto-sync',{method:'PUT',body:JSON.stringify({enabled})});
        state.legacyImportRows=state.legacyImportRows.map(item=>item.id===legacyId?{...item,auto_sync_enabled:result.auto_sync_enabled,auto_sync_last_at:result.auto_sync_last_at,auto_sync_last_error:''}:item);
        scheduleLegacyAutoSync(result.interval_seconds);
        state.legacyImportMessage=enabled?'Automatic refresh enabled for this Workspace while this tab is open and visible.':'Automatic refresh paused for this Workspace.';
        render();
        if(enabled)await runLegacyAutoSync();
      }catch(error){state.legacyImportError=error.message||'Workspace refresh preference could not be saved';render();}
      return;
    }
    if(action.startsWith('import-legacy:')){
      const legacyId=decodeURIComponent(action.slice(14));if(!legacyId||state.legacyImportBusy)return;
      state.legacyImportBusy=legacyId;state.legacyImportError='';render();
      try{
        const result=await api('/imports/legacy/'+encodeURIComponent(legacyId),{method:'POST',body:'{}'});
        state.legacyImportRows=(state.legacyImportRows||[]).map(item=>item.id===legacyId?{...item,imported:true,
          auto_sync_enabled:result.auto_sync_enabled,auto_sync_last_at:result.auto_sync_last_at,
          auto_sync_last_error:result.auto_sync_last_error||''}:item);
        state.workspaces=state.workspaces.filter(item=>item.id!==result.workspace.id).concat(result.workspace);
        const skippedPanels=Number(result.studio_panels_skipped||0),skippedViews=Number(result.studio_views_skipped||0),skippedAgents=Number(result.agent_links_skipped||0),retained=[];
        if(skippedPanels)retained.push(skippedPanels+' unsupported panel'+(skippedPanels===1?'':'s'));
        if(skippedViews)retained.push(skippedViews+' view'+(skippedViews===1?'':'s'));
        const refreshed=(result.profile_updated_fields||[]).length?' Profile refreshed: '+result.profile_updated_fields.join(', ')+'.':'';
        const conflicts=(result.profile_conflicts||[]).length?' Conflicting edits in '+result.profile_conflicts.join(', ')+' were preserved; review them in both libraries.':'';
        const baseline=result.profile_baseline_missing?' Existing import has no refresh baseline; no profile fields were overwritten.':'';
        const removedLinks=Number(result.linked_resources_removed||0),linkConflicts=(result.link_conflicts||[]).length;
        const linkChanges=removedLinks?' '+removedLinks+' source-removed link'+(removedLinks===1?'':'s')+' removed from this copy.':'';
        const linkWarnings=linkConflicts?' '+linkConflicts+' local link removal'+(linkConflicts===1?' was':'s were')+' preserved because the source still contains '+(linkConflicts===1?'it.':'them.'):'';
        const viewsUpdated=Number(result.studio_views_updated||0),viewsRemoved=Number(result.studio_views_removed||0),viewConflictRows=result.studio_view_conflicts||[],viewConflicts=viewConflictRows.length;
        const viewConflictNames=viewConflictRows.map(item=>String(item.name||'')).filter(Boolean).slice(0,5);
        const viewChanges=(viewsUpdated?' '+viewsUpdated+' saved Studio view'+(viewsUpdated===1?'':'s')+' updated.':'')+
          (viewsRemoved?' '+viewsRemoved+' source-removed saved Studio view'+(viewsRemoved===1?'':'s')+' removed.':'')+
          (viewConflicts?' '+viewConflicts+' conflicting saved Studio view'+(viewConflicts===1?' was':'s were')+' preserved for review'+(viewConflictNames.length?' ('+viewConflictNames.join(', ')+')':'')+'.':'');
        state.legacyImportMessage=(result.imported?'Workspace imported; original preserved. ':'Workspace refresh checked the source. ')+Number(result.linked_resources_added||0)+' new authorized links added; '+Number(result.studio_views_imported||0)+' new saved Studio views added ('+Number(result.studio_views_compatible||0)+' compatible).'+linkChanges+linkWarnings+viewChanges+refreshed+conflicts+baseline+(retained.length?' '+retained.join(' and ')+' remain in the original library.':'')+(skippedAgents?' '+skippedAgents+' stale Agent reference'+(skippedAgents===1?'':'s')+' skipped; the original is preserved.':'');
      }catch(error){state.legacyImportError=error.message||'Workspace could not be imported';}
      finally{state.legacyImportBusy='';render();}
      return;
    }
    if(action==='discard-profile-draft'){
      try{await removeProfileDraft(state.workspaceDraftScope,state.workspace?.id);state.profileDraft=null;state.profileDraftConflict=false;state.profileDraftApplied=false;state.profileDraftDurable=false;state.profileDraftStorageError='';state.profileStatus='Saved offline draft discarded.';}
      catch(error){state.profileDraftStorageError=error.message||'Saved offline draft could not be removed.';}
      render();return;
    }
    if(action==='apply-sections-draft'){
      if(!state.sectionsDraft||!state.workspace)return;
      const rebased={...state.sectionsDraft,base_updated_at:String(state.workspace.updated_at||''),rebased_at:new Date().toISOString()};
      state.sectionsDraft=rebased;state.settingsModules=[...rebased.enabled_modules];state.sectionsDraftApplied=true;state.sectionsDraftConflict=false;
      state.sectionsStatus='Review the selected sections, then save to apply them to the latest Workspace version.';
      try{await writeProfileDraft(rebased);state.sectionsDraftDurable=true;state.sectionsDraftStorageError='';}
      catch(error){state.sectionsDraftDurable=false;state.sectionsDraftStorageError=error.message||'The rebased section draft could not be saved on this device.';}
      render();return;
    }
    if(action==='discard-sections-draft'){
      if(!state.sectionsDraft||!state.workspace)return;
      try{await removeProfileDraft(state.workspaceDraftScope,'sections:'+state.workspace.id);state.sectionsDraft=null;state.sectionsDraftApplied=false;state.sectionsDraftConflict=false;state.sectionsDraftDurable=false;state.sectionsDraftStorageError='';state.sectionsStatus='Saved section draft discarded from this device.';}
      catch(error){state.sectionsDraftStorageError=error.message||'Saved section draft could not be removed.';}
      render();return;
    }
    if(action==='apply-profile-draft'){
      if(!state.profileDraft||!state.workspace)return;
      const rebased={...state.profileDraft,base_updated_at:state.workspace.updated_at,rebased_at:new Date().toISOString()};
      try{await writeProfileDraft(rebased);state.profileDraft=rebased;state.profileDraftDurable=true;state.profileDraftConflict=false;state.profileDraftApplied=true;state.profileDraftStorageError='';state.profileStatus='Review the saved values, then save to apply them to the latest Workspace version.';}
      catch(error){state.profileDraftStorageError=error.message||'The draft could not be updated on this device.';}
      render();return;
    }
    if(action==='create'){state.command=false;state.template='blank';state.enabledModules=[...templateModules.blank];state.draft={name:'',description:''};state.recommendationPrompt='';state.recommendation=null;state.recommendationApplied=false;state.createRequestId=null;state.createDraftApplied=false;state.createFormTouched=false;state.createDraftStorageError='';await loadCreateDraft();show('create');return;}
    if(action==='apply-create-draft'){
      const draft=state.createSavedDraft;if(!draft)return;
      state.template=templates.some(([id])=>id===draft.template_id)?draft.template_id:'blank';
      state.enabledModules=Array.isArray(draft.enabled_modules)?draft.enabled_modules.filter(id=>workspaceModules.some(([module])=>module===id)):[...templateModules[state.template]];
      if(!state.enabledModules.length)state.enabledModules=[...templateModules[state.template]];
      state.draft={name:String(draft.name||''),description:String(draft.description||'')};
      state.recommendationPrompt=String(draft.recommendation_prompt||'');
      state.createRequestId=draft.request_id||null;
      state.pendingCover=draft.cover?.file instanceof Blob&&['image/png','image/jpeg','image/webp'].includes(draft.cover.type)&&draft.cover.file.size>0&&draft.cover.file.size<=2*1024*1024
        ?new File([draft.cover.file],String(draft.cover.name||'workspace-cover'),{type:draft.cover.type,lastModified:Number(draft.cover.last_modified)||Date.now()}):null;
      state.createDraftApplied=true;state.createFormTouched=true;render();return;
    }
    if(action==='discard-create-draft'){
      try{await removeProfileDraft(state.workspaceDraftScope,CREATE_DRAFT_ID);state.createSavedDraft=null;state.createDraftApplied=false;state.createDraftDurable=false;state.createDraftStorageError='';}
      catch(error){state.createDraftStorageError=error.message||'Saved Workspace setup could not be discarded from this device.';}
      render();return;
    }
    if(action==='overview'||action==='studio'){return openWorkspace(state.workspace.id,action);}
    if(action==='work'){return openWorkspace(state.workspace.id,'work');}
    if(action==='knowledge'){return openWorkspace(state.workspace.id,'knowledge');}
    if(action==='conversations'){return openWorkspace(state.workspace.id,'conversations');}
    if(action==='products'){return openWorkspace(state.workspace.id,'products');}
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
    if(action==='link-artifact'){
      try{const result=await api('/'+encodeURIComponent(state.workspace.id)+'/resources/artifacts');state.artifactChoices=result.artifacts||[];render();}
      catch(error){state.artifactError=error.message||'Project deliverables could not be loaded';render();}
      return;
    }
    if(action.startsWith('choose-artifact:')){
      const artifactId=action.slice(16);
      if(!state.artifactChoices?.some(item=>item.id===artifactId))return;
      state.artifactChoices=null;
      try{
        await api('/'+encodeURIComponent(state.workspace.id)+'/links',{method:'POST',body:JSON.stringify({kind:'artifact',resource_id:artifactId})});
        await openWorkspace(state.workspace.id,'files');
      }catch(error){state.artifactError=error.message||'Deliverable could not be linked';render();}
      return;
    }
    if(action.startsWith('unlink-artifact:')){
      const artifactId=action.slice(16);
      try{
        await api('/'+encodeURIComponent(state.workspace.id)+'/links/artifact/'+encodeURIComponent(artifactId),{method:'DELETE'});
        await openWorkspace(state.workspace.id,'files');
      }catch(error){state.artifactError=error.message||'Deliverable could not be unlinked';render();}
      return;
    }
    if(action.startsWith('open-artifact|')){
      const [projectId,artifactId]=action.slice('open-artifact|'.length).split('|').map(decodeURIComponent);
      const artifact=state.workspaceArtifacts.find(item=>item.project_id===projectId&&item.id===artifactId);
      if(!artifact)return;
      hide();
      await bridge()?.openModule?.('projects');
      if(typeof window.openProject==='function')await window.openProject(projectId,'files',artifactId);
      return;
    }
    if(action==='close-artifacts'){state.artifactChoices=null;render();return;}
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
    if(action==='close-work-evidence'){state.workEvidence=null;state.workEvidenceError='';state.workEvidenceLoading=false;render();return;}
    if(action.startsWith('work-evidence|')){
      const [projectId,planId,taskId]=action.slice('work-evidence|'.length).split('|').map(decodeURIComponent);
      const item=state.workOrders.find(row=>String(row.project_id)===projectId&&String(row.plan_id)===planId&&String(row.task_id)===taskId);
      if(!item)return;
      state.workEvidence={title:item.title||'Canonical Work item',evidence:null};state.workEvidenceError='';state.workEvidenceLoading=true;render();
      try{
        const result=await bridge().api('/projects/'+encodeURIComponent(projectId)+'/work/'+encodeURIComponent(planId)+'/tasks/'+encodeURIComponent(taskId)+'/evidence');
        state.workEvidence={title:item.title||'Canonical Work item',evidence:result.evidence??[]};
      }catch(error){state.workEvidenceError=error.message||'Canonical Work evidence could not be loaded';}
      finally{state.workEvidenceLoading=false;render();}
      return;
    }
    if(action.startsWith('work-execute|')){
      const [rawProjectId,rawPlanId,rawTaskId]=action.slice('work-execute|'.length).split('|');
      const projectId=decodeURIComponent(rawProjectId||''),planId=decodeURIComponent(rawPlanId||''),taskId=decodeURIComponent(rawTaskId||'');
      const item=state.workOrders.find(row=>String(row.project_id)===projectId&&String(row.plan_id)===planId&&String(row.task_id)===taskId&&row.ready===true);
      const plan=(state.workProjects||[]).find(row=>String(row.project_id)===projectId&&String(row.plan_id)===planId);
      if(!item||!plan||state.workBusy||['PAUSED','BLOCKED','COMPLETED','FAILED','CANCELLED','UNCERTAIN'].includes(String(plan.state||'').toUpperCase()))return;
      state.workBusy=taskId;render();
      try{
        await bridge().api('/projects/'+encodeURIComponent(projectId)+'/work/'+encodeURIComponent(planId)+'/tasks/'+encodeURIComponent(taskId)+'/execute',{method:'POST',body:'{}'});
        state.workBusy='';
        await openWorkspace(state.workspace.id,'work');
      }catch(error){state.workBusy='';state.workError=error.message||'Governed work could not be started';render();}
      return;
    }
    if(action.startsWith('work-plan|')){
      const [operation,rawProjectId,rawPlanId]=action.slice('work-plan|'.length).split('|');
      const projectId=decodeURIComponent(rawProjectId||''),planId=decodeURIComponent(rawPlanId||'');
      if(!['pause','resume','cancel'].includes(operation)||
         !state.workProjects.some(plan=>String(plan.project_id)===projectId&&String(plan.plan_id)===planId))return;
      if(operation==='cancel'){
        const confirm=bridge()?.requestConfirmation;
        if(typeof confirm!=='function'||!(await confirm('Cancel this canonical Project Work plan? Completed evidence and history will remain recorded.')))return;
      }
      try{
        await bridge().api('/projects/'+encodeURIComponent(projectId)+'/work/'+encodeURIComponent(planId)+'/'+operation,{
          method:'POST',body:operation==='cancel'?JSON.stringify({reason:'owner cancelled project work from Workspace'}):'{}'
        });
        await openWorkspace(state.workspace.id,'work');
      }catch(error){state.workError=error.message||'Canonical Work plan could not be updated';render();}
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
      state.recommendationPrompt=text;state.recommendation=null;state.recommendationApplied=false;state.recommendationError='';state.recommendationBusy=true;state.error='';render();
      try{
        const result=await api('/recommend',{method:'POST',body:JSON.stringify({description:text})});
        state.recommendation=result.recommendation||null;
        if(!state.recommendation)throw new Error('The model returned no Workspace suggestion.');
      }catch(problem){state.recommendationError=problem.message||'Workspace suggestion is unavailable. Choose a template or try again.';}
      finally{state.recommendationBusy=false;render();}
      return;
    }
    if(action==='apply-recommendation'){
      const suggestion=state.recommendation;if(!suggestion)return;
      state.template=suggestion.template_id;
      state.enabledModules=[...suggestion.enabled_modules];
      if(!state.draft.name.trim())state.draft.name=suggestion.name_suggestion;
      if(!state.draft.description.trim())state.draft.description=suggestion.description_suggestion;
      state.recommendationApplied=true;state.createFormTouched=true;state.error='';void saveCreateDraft();render();
      return;
    }
    if(action.startsWith('retry-cover:')){
      const workspaceId=action.slice('retry-cover:'.length),pending=state.coverUploads[workspaceId];if(!pending||pending.busy||(pending.kind!=='workspace-cover-remove'&&!pending.file))return;
      pending.busy=true;pending.error='';render();
      try{
        if(pending.kind==='workspace-cover-remove')await api('/'+encodeURIComponent(workspaceId)+'/cover',{method:'DELETE'});
        else await uploadCover(workspaceId,pending.file);
        await removeProfileDraft(state.workspaceDraftScope,coverUploadStorageId(workspaceId));
        delete state.coverUploads[workspaceId];state.error='';await refresh();
      }catch(error){pending.busy=false;pending.error=error.message||(pending.kind==='workspace-cover-remove'?'Cover removal could not be confirmed. Retry or review the Workspace cover.':'Cover upload could not be confirmed. Retry or review the Workspace cover.');render();}
      return;
    }
    if(action.startsWith('discard-cover:')){
      const workspaceId=action.slice('discard-cover:'.length),pending=state.coverUploads[workspaceId];if(!pending||pending.busy)return;
      try{await removeProfileDraft(state.workspaceDraftScope,coverUploadStorageId(workspaceId));delete state.coverUploads[workspaceId];state.error='';}
      catch(error){pending.error=error.message||'The selected cover could not be removed from this device.';}
      render();return;
    }
    if(action.startsWith('choose-cover:')){
      const workspaceId=action.slice(13),input=[...root.querySelectorAll('[data-vos-cover]')].find(item=>item.dataset.vosCover==='workspace:'+workspaceId||item.dataset.vosCover==='selected:'+workspaceId);
      input?.click();return;
    }
    if(action.startsWith('clear-cover:')){
      const workspaceId=action.slice(12);if(!workspaceId)return;
      try{await api('/'+encodeURIComponent(workspaceId)+'/cover',{method:'DELETE'});await refresh();}
      catch(error){
        if((state.connectionStatus==='offline'||state.connectionStatus==='unavailable')&&state.workspaceDraftScope){
          try{await storeCoverRemovalDraft(workspaceId,error.message||'The local server is unavailable.');state.error='Cover removal saved on this device. The canonical cover remains until you reconnect and retry.';}
          catch(storageError){state.error=(error.message||'Cover image could not be removed')+' The pending removal could not be saved on this device: '+(storageError.message||'storage unavailable');}
        }else state.error=error.message||'Cover image could not be removed';
        render();
      }
      return;
    }
    if(action==='add-panel'||action==='add-knowledge-panel'||action==='add-note-panel'||action==='add-work-panel'||action==='add-agent-panel'||action==='add-file-panel'||action==='add-image-panel'||action==='add-artifact-panel'||action==='add-conversation-panel'||action==='add-product-panel'){
      const projects=state.summary?.projects||[];
      const panels=state.view?.layout?.panels||[];
      const kind=({'add-knowledge-panel':'knowledge','add-note-panel':'note','add-work-panel':'work','add-agent-panel':'agent','add-file-panel':'file','add-image-panel':'image','add-artifact-panel':'artifact','add-conversation-panel':'conversation','add-product-panel':'product'})[action]||'project';
      const choices=({project:projects,work:state.workOrders,knowledge:state.knowledgeDocuments,note:state.knowledgeDocuments,agent:state.agentRefs,file:state.workspaceFiles,image:state.workspaceFiles.filter(item=>String(item.media_type||item.kind||'').toLowerCase().startsWith('image/')),artifact:state.workspaceArtifacts,conversation:state.conversations,product:state.products})[kind]||[];
      const idOf=item=>String(kind==='work'?(item.work_order_id||item.id||''):item.id||'');
      const sameResource=(panel,item)=>panel.kind===kind&&String(panel.resource_id)===idOf(item)&&(!['file','image','artifact'].includes(kind)||String(panel.project_id||'')===String(item.project_id||''));
      const remaining=choices.find(item=>!panels.some(panel=>sameResource(panel,item)));
      if(!remaining){state.error=kind==='knowledge'?'Link a Knowledge record to this Workspace before adding a Knowledge panel.':kind==='work'?'Link a Work item to a linked Project before adding a Work panel.':kind==='project'?'Link a Project to this Workspace before adding a Project panel.':'Link an available '+kind+' to this Workspace before adding its panel.';render();return;}
      if(!state.view)state.view={name:'Default',layout:{panels:[]}};
      state.view.layout.panels.push({kind,resource_id:idOf(remaining),...(['file','image','artifact'].includes(kind)?{project_id:remaining.project_id}:{})});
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
    if(action==='apply-studio-draft'){
      const draft=state.studioDraft;if(!draft||!state.workspace)return;
      const latest=draft.view_id?state.views.find(view=>view.id===draft.view_id):null;
      state.view={...(latest||{}),name:draft.name||latest?.name||'Recovered Studio view',layout:draft.layout||{panels:[]}};
      state.layoutMode=['grid','list','split'].includes(draft.layout?.mode)?draft.layout.mode:'grid';
      state.splitRatio=Number.isInteger(draft.layout?.split_ratio)&&draft.layout.split_ratio>=30&&draft.layout.split_ratio<=70?draft.layout.split_ratio:50;
      state.focusPanel=null;state.studioDraftApplied=true;state.error='Local Studio draft loaded. Review it, then select Save View to send it to Vishnu.';render();return;
    }
    if(action==='discard-studio-draft'){
      if(!state.studioDraft||!state.workspace)return;
      try{await removeProfileDraft(state.workspaceDraftScope,'studio:'+state.workspace.id);state.studioDraft=null;state.studioDraftApplied=false;state.studioDraftConflict=false;state.studioDraftDurable=false;state.studioDraftStorageError='';state.error='Offline Studio draft discarded from this device.';}
      catch(error){state.studioDraftStorageError=error.message||'The saved Studio draft could not be removed.';}
      render();return;
    }
    if(action==='save-view'){
      if(!state.workspace)return;
      const body={name:state.view?.name||'Default',layout:{...(state.view?.layout||{panels:[]}),mode:state.layoutMode,split_ratio:state.splitRatio}};
      const path='/'+encodeURIComponent(state.workspace.id)+'/studio/views';
      const edit=Boolean(state.view?.id);
      try{
        if(edit&&state.view.updated_at)body.expected_updated_at=state.view.updated_at;
        const result=await api(path+(edit?'/'+encodeURIComponent(state.view.id):''),{
          method:edit?'PUT':'POST',body:JSON.stringify(body)});
        state.view=result.view;state.viewConflict=null;state.views=state.views.filter(v=>v.id!==result.view.id);state.views.unshift(result.view);state.error='';
        if(state.studioDraftApplied&&state.studioDraft){
          try{await removeProfileDraft(state.workspaceDraftScope,'studio:'+state.workspace.id);state.studioDraft=null;state.studioDraftConflict=false;state.studioDraftDurable=false;state.studioDraftStorageError='';}
          catch(storageError){state.studioDraftStorageError='The Studio view was saved, but its local draft could not be removed. Review and discard it after checking the saved view.';}
          state.studioDraftApplied=false;
        }
        render();
      }catch(error){
        if((state.connectionStatus==='offline'||state.connectionStatus==='unavailable')&&state.workspaceDraftScope){
          const draft={key:profileDraftKey(state.workspaceDraftScope,'studio:'+state.workspace.id),kind:'studio-layout',scope:state.workspaceDraftScope,
            workspace_id:state.workspace.id,view_id:edit?state.view.id:null,name:body.name,layout:body.layout,
            base_updated_at:String(state.view?.updated_at||''),saved_at:new Date().toISOString()};
          try{await writeProfileDraft(draft);state.studioDraft=draft;state.studioDraftDurable=true;state.studioDraftApplied=false;state.studioDraftConflict=false;state.studioDraftStorageError='';state.error='Your Studio layout is saved as a local draft. The canonical view has not changed. Reconnect, reopen Studio, review the draft, then select Save View.';}
          catch(storageError){state.studioDraftStorageError=storageError.message||'The Studio layout could not be saved on this device.';state.error='The server is unavailable and the Studio layout could not be saved locally. Your current layout remains open.';}
        }else if(error.status===409){
          try{const latest=await api('/'+encodeURIComponent(state.workspace.id)+'/studio/views');state.views=latest.views||[];state.viewConflict=state.views.find(view=>view.id===state.view?.id)||null;}
          catch(_refreshError){state.viewConflict=null;}
          state.error='Studio view save needs review. Your current layout was not discarded.';
        }else state.error=error.message;
        render();
      }
      return;
    }
    if(action==='view-conflict-latest'||action==='view-conflict-rebase'){
      const latest=state.viewConflict;
      if(!latest){state.error='The latest saved Studio view is unavailable. Retry Views before saving.';render();return;}
      if(action==='view-conflict-latest'){
        state.view=latest;state.layoutMode=['grid','list','split'].includes(latest.layout?.mode)?latest.layout.mode:'grid';
        state.splitRatio=Number.isInteger(latest.layout?.split_ratio)&&latest.layout.split_ratio>=30&&latest.layout.split_ratio<=70?latest.layout.split_ratio:50;
        state.focusPanel=null;await loadDiagramSources();await load3DPreviews();
      }else state.view={...state.view,updated_at:latest.updated_at};
      state.viewConflict=null;state.error='';render();return;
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
    if(action==='link-conversation'){
      try{
        const result=await api('/resources/conversations');
        state.conversationChoices=result.conversations||[];
        render();
      }catch(error){state.error=error.message||'Conversations could not be loaded';render();}
      return;
    }
    if(action.startsWith('link-conversation-id:')){
      const conversationId=action.slice(21);
      if(!state.conversationChoices?.some(item=>item.id===conversationId))return;
      state.conversationChoices=null;
      try{
        await api('/'+encodeURIComponent(state.workspace.id)+'/links',{method:'POST',body:JSON.stringify({kind:'conversation',resource_id:conversationId})});
        await openWorkspace(state.workspace.id,'conversations');
      }catch(error){state.error=error.message||'Conversation could not be linked';render();}
      return;
    }
    if(action.startsWith('unlink-conversation:')){
      const conversationId=action.slice(20);
      try{
        await api('/'+encodeURIComponent(state.workspace.id)+'/links/conversation/'+encodeURIComponent(conversationId),{method:'DELETE'});
        await openWorkspace(state.workspace.id,'conversations');
      }catch(error){state.error=error.message||'Conversation could not be unlinked';render();}
      return;
    }
    if(action.startsWith('open-conversation:')){
      const conversationId=action.slice(18);
      if(!state.conversations.some(item=>String(item.id)===conversationId&&!item.closed_at))return;
      hide();
      await bridge()?.openConversation?.(conversationId);
      return;
    }
    if(action==='close-conversations'){state.conversationChoices=null;render();return;}
    if(action==='link-product'){
      try{
        const result=await api('/resources/products');
        state.productChoices=result.products||[];
        render();
      }catch(error){state.productError=error.message||'Products could not be loaded';render();}
      return;
    }
    if(action.startsWith('choose-product-id:')){
      const productId=action.slice(18);
      if(!state.productChoices?.some(item=>item.id===productId))return;
      state.productChoices=null;
      try{
        await api('/'+encodeURIComponent(state.workspace.id)+'/links',{method:'POST',body:JSON.stringify({kind:'product',resource_id:productId})});
        await openWorkspace(state.workspace.id,'products');
      }catch(error){state.productError=error.message||'Product could not be linked';render();}
      return;
    }
    if(action.startsWith('unlink-product:')){
      const productId=action.slice(15);
      try{
        await api('/'+encodeURIComponent(state.workspace.id)+'/links/product/'+encodeURIComponent(productId),{method:'DELETE'});
        await openWorkspace(state.workspace.id,'products');
      }catch(error){state.productError=error.message||'Product could not be unlinked';render();}
      return;
    }
    if(action.startsWith('open-product:')){
      const productId=action.slice(13);
      if(!state.products.some(item=>String(item.id)===productId&&item.status!=='archived'))return;
      hide();
      await bridge()?.openProduct?.(productId);
      return;
    }
    if(action==='close-products'){state.productChoices=null;render();return;}
    if(action==='link-agent'){
      try{const result=await api('/resources/agents');state.agentChoices=result.agents||[];render();}
      catch(error){state.agentRefsError=error.message||'Agents could not be loaded';render();}
      return;
    }
    if(action.startsWith('choose-agent-id:')){
      const agentId=action.slice(16);
      if(!state.agentChoices?.some(item=>item.id===agentId))return;
      state.agentChoices=null;
      try{
        await api('/'+encodeURIComponent(state.workspace.id)+'/links',{method:'POST',body:JSON.stringify({kind:'agent',resource_id:agentId})});
        await openWorkspace(state.workspace.id,'agents');
      }catch(error){state.agentRefsError=error.message||'Agent could not be linked';render();}
      return;
    }
    if(action==='close-agents'){state.agentChoices=null;render();return;}
    if(action.startsWith('unlink-agent:')){
      const agentId=action.slice(13);
      try{
        await api('/'+encodeURIComponent(state.workspace.id)+'/links/agent/'+encodeURIComponent(agentId),{method:'DELETE'});
        await openWorkspace(state.workspace.id,'agents');
      }catch(error){state.agentRefsError=error.message||'Agent could not be unlinked';render();}
      return;
    }
    if(action.startsWith('open-agent:')){
      const agentId=action.slice(11);
      if(!state.agentRefs.some(item=>item.id===agentId))return;
      hide();
      await bridge()?.openAgent?.(agentId);
      return;
    }
    if(action.startsWith('agent-instance|')){
      const [,operation,rawId]=action.split('|'),instanceId=decodeURIComponent(rawId||'');
      if(!['pause','resume','stop'].includes(operation)||!instanceId||state.agentBusy)return;
      const member=state.agentTeams.flatMap(team=>team.members).find(item=>String(item.instance_id)===instanceId);
      if(!member||member.is_manager||member.current_work_order_id)return;
      const current=String(member.state||'').toLowerCase(),allowed=operation==='pause'?current==='idle':operation==='resume'?current==='paused':['idle','paused','completed','failed'].includes(current);
      if(!allowed)return;
      if(operation==='stop'){
        const confirm=bridge()?.requestConfirmation;
        if(typeof confirm!=='function'||!(await confirm('Stop this idle Agent worker? Its Project binding and history will remain.')))return;
      }
      state.agentBusy=instanceId;state.agentActionError='';render();
      try{
        await bridge().api('/agents/instances/'+encodeURIComponent(instanceId)+'/'+operation,{method:'POST',body:'{}'});
        state.agentBusy='';await openWorkspace(state.workspace.id,'agents');
      }catch(error){state.agentBusy='';state.agentActionError=error.message||'Agent worker could not be updated';render();}
      return;
    }
    if(action==='link-work'){
      try{
        const result=await api('/'+encodeURIComponent(state.workspace.id)+'/resources/work');
        state.workChoices=result.work_orders||[];
        render();
      }catch(error){state.workError=error.message||'Work items could not be loaded';render();}
      return;
    }
    if(action.startsWith('link-work-id:')){
      const workId=action.slice(13);
      if(!state.workOrders.some(item=>String(item.work_order_id||item.id||'')===workId))return;
      try{
        await api('/'+encodeURIComponent(state.workspace.id)+'/links',{method:'POST',body:JSON.stringify({kind:'work',resource_id:workId})});
        await openWorkspace(state.workspace.id,'work');
      }catch(error){state.workError=error.message||'Work item could not be linked';render();}
      return;
    }
    if(action.startsWith('choose-work-id:')){
      const workId=action.slice(15);
      if(!state.workChoices?.some(item=>String(item.work_order_id)===workId))return;
      state.workChoices=null;
      try{
        await api('/'+encodeURIComponent(state.workspace.id)+'/links',{method:'POST',body:JSON.stringify({kind:'work',resource_id:workId})});
        state.workChoices=null;
        await openWorkspace(state.workspace.id,'work');
      }catch(error){state.workError=error.message||'Work item could not be linked';state.workChoices=null;render();}
      return;
    }
    if(action.startsWith('unlink-work:')){
      const workId=action.slice(12);
      try{
        await api('/'+encodeURIComponent(state.workspace.id)+'/links/work/'+encodeURIComponent(workId),{method:'DELETE'});
        await openWorkspace(state.workspace.id,'work');
      }catch(error){state.workError=error.message||'Work item could not be unlinked';render();}
      return;
    }
    if(action==='close-work'){state.workChoices=null;render();return;}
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
          await bridge()?.openModule?.('home');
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
    if(action.startsWith('dock:')){
      const n=Number(action.slice(5)),panels=state.view?.layout?.panels||[],panel=panels[n];
      if(!Number.isInteger(n)||n<0||n>=panels.length||!panel)return;
      const current=['left','right'].includes(panel.dock)?panel.dock:'auto';
      const next={auto:'left',left:'right',right:'auto'}[current];
      if(next==='auto')delete panel.dock;else panel.dock=next;
      state.error='';render();return;
    }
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
      if(destination==='products'){location.assign('/iphone/our-products.html');return;}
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
    if(action.startsWith('template:')){state.template=action.slice(9);state.enabledModules=[...(templateModules[state.template]||templateModules.blank)];state.recommendationApplied=false;state.createFormTouched=true;void saveCreateDraft();render();return;}
    if(action.startsWith('command-filter:')){state.commandFilter=action.slice(15);render();return;}
    if(action.startsWith('pin:')||action.startsWith('archive:')){
      const pin=action.startsWith('pin:'),id=action.slice(pin?4:8);
      const ws=state.workspaces.find(w=>w.id===id);if(!ws)return;
      if(state.metadataDrafts[String(id)])return;
      const operation=pin?{type:'pin',value:!ws.pinned}:{type:'status',value:ws.status==='archived'?'active':'archived'};
      try{
        await api('/'+encodeURIComponent(id),{method:'PATCH',body:JSON.stringify(pin?{pinned:operation.value,expected_updated_at:ws.updated_at}:
          {status:operation.value,expected_updated_at:ws.updated_at})});
        await refresh();
      }catch(error){
        if(state.connectionStatus==='offline'||state.connectionStatus==='unavailable'){
          try{await saveOfflineMetadataDraft(ws,operation);}
          catch(storageError){state.error=storageError?.message||'The Workspace change could not be saved on this device.';}
        }else if(error.status===409){
          await refresh();
          state.error='This Workspace changed elsewhere. Its latest status is shown; review it before trying again.';
        }else state.error=error.message;
        render();
      }
    }
  }
  document.addEventListener('click',event=>{
    const navTarget=event.target.closest('[data-app-module="labs"]');
    if(navTarget&&!root.contains(navTarget)){
      event.preventDefault();event.stopImmediatePropagation();
      const open=window.openModule;
      if(typeof open==='function')open('labs').catch(error=>bridge()?.showToast?.(error.message||'Workspaces could not be opened.'));
      else{show('workspaces');refresh(true);}
      return;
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
      if(state.codeBusy)return;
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
      if(state.codeBusy)return;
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
      if(state.codeBusy)return;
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
    if(event.target.id==='vosWorkspaceProfileForm'){
      event.preventDefault();
      if(state.profileBusy||!state.workspace)return;
      const form=new FormData(event.target);
      const workspaceId=String(state.workspace.id);
      const profileValues={name:String(form.get('name')||'').trim(),
        description:String(form.get('description')||'').trim(),pinned:form.get('pinned')==='on'};
      const draft={key:profileDraftKey(state.workspaceDraftScope,workspaceId),scope:state.workspaceDraftScope,
        workspace_id:workspaceId,base_updated_at:String(state.profileDraft?.base_updated_at||state.workspace.updated_at||''),
        ...profileValues,saved_at:new Date().toISOString()};
      state.profileBusy=true;state.profileStatus='';state.error='';render();
      try{
        const result=await api('/'+encodeURIComponent(state.workspace.id),{method:'PATCH',body:JSON.stringify({
          ...profileValues,
          expected_updated_at:draft.base_updated_at
        })});
        if(!result?.workspace)throw new Error('The Workspace profile could not be confirmed.');
        state.workspace=result.workspace;state.selected=result.workspace.id;state.profileStatus='Workspace profile saved.';
        state.profileDraft=null;state.profileDraftConflict=false;state.profileDraftApplied=false;state.profileDraftDurable=false;state.profileDraftStorageError='';
        try{await removeProfileDraft(state.workspaceDraftScope,workspaceId);}
        catch(error){state.profileDraftStorageError='The profile was saved, but its older local draft could not be removed. Reopen Settings to review and discard it.';}
        await refresh();
      }catch(error){
        const conflict=error.status===409;
        const offline=state.connectionStatus==='offline'||state.connectionStatus==='unavailable';
        if(conflict||offline){
          state.profileDraft=draft;state.profileDraftConflict=conflict;state.profileDraftApplied=false;state.profileDraftDurable=false;
          try{if(draft.scope){await writeProfileDraft(draft);state.profileDraftDurable=true;state.profileDraftStorageError='';}
            else throw new Error('The owner’s local draft scope is unavailable.');}
          catch(storageError){state.profileDraftStorageError=storageError.message||'The draft remains on screen but was not saved on this device.';}
          if(conflict){
            state.error='This Workspace changed elsewhere. Your edits are kept in a local draft for review.';
            try{const latest=await api('/'+encodeURIComponent(workspaceId));if(latest?.workspace)state.workspace=latest.workspace;}
            catch{state.error='This Workspace changed elsewhere. Your local draft is preserved; reconnect and reopen it to review the latest version.';}
          }else{
            state.error='';state.profileStatus=state.profileDraftDurable?
              'Your edits are saved on this device and have not been sent. Reconnect, reopen this Workspace, review the draft, then save.':
              'Vishnu is unavailable. Your edits remain on screen but could not be saved locally.';
          }
        }else state.error=error.message||'Workspace profile could not be saved';
      }
      finally{state.profileBusy=false;render();}
      return;
    }
    if(event.target.id==='vosWorkspaceModulesForm'){
      event.preventDefault();
      if(!state.workspace)return;
      const workspaceId=String(state.workspace.id);
      const enabled=[...event.target.querySelectorAll('[data-vos-module-setting]:checked')].map(input=>input.dataset.vosModuleSetting);
      if(!enabled.length){state.sectionsStatus='Keep at least one Workspace section enabled.';render();return;}
      const draft={key:profileDraftKey(state.workspaceDraftScope,'sections:'+workspaceId),kind:'workspace-sections',scope:state.workspaceDraftScope,
        workspace_id:workspaceId,base_updated_at:String(state.sectionsDraft?.base_updated_at||state.workspace.updated_at||''),
        enabled_modules:enabled,saved_at:new Date().toISOString()};
      try{
        const result=await api('/'+encodeURIComponent(workspaceId),{method:'PATCH',body:JSON.stringify({
          enabled_modules:enabled,expected_updated_at:draft.base_updated_at
        })});
        if(!result?.workspace)throw new Error('Workspace sections could not be confirmed.');
        state.workspace=result.workspace;state.settingsModules=[...result.workspace.enabled_modules];
        state.sectionsDraft=null;state.sectionsDraftApplied=false;state.sectionsDraftConflict=false;state.sectionsDraftDurable=false;state.sectionsStatus='Workspace sections saved.';state.sectionsDraftStorageError='';
        try{await removeProfileDraft(state.workspaceDraftScope,'sections:'+workspaceId);}
        catch(storageError){state.sectionsDraftStorageError='Sections were saved, but an older local draft could not be removed. Reopen Settings to review and discard it.';}
        await refresh();render();
      }catch(error){
        const conflict=error.status===409;
        const offline=state.connectionStatus==='offline'||state.connectionStatus==='unavailable';
        if((conflict||offline)&&state.workspaceDraftScope){
          state.sectionsDraft=draft;state.sectionsDraftConflict=conflict;state.sectionsDraftApplied=false;state.sectionsDraftDurable=false;
          try{await writeProfileDraft(draft);state.sectionsDraftDurable=true;state.sectionsDraftStorageError='';}
          catch(storageError){state.sectionsDraftStorageError=storageError.message||'The section changes remain on screen but could not be saved on this device.';}
          if(conflict){
            try{const latest=await api('/'+encodeURIComponent(workspaceId));if(latest?.workspace){state.workspace=latest.workspace;state.settingsModules=[...latest.workspace.enabled_modules];}}
            catch{state.sectionsStatus='Workspace changed elsewhere. Your draft is preserved; reconnect and reopen Settings to review it.';}
            state.sectionsStatus=state.sectionsDraftDurable?'Workspace changed elsewhere. Your section choices are saved locally for review.':'Workspace changed elsewhere. Review the latest sections and try again.';
          }else{
            state.settingsModules=[...(state.workspace.enabled_modules||[])];
            state.sectionsStatus=state.sectionsDraftDurable?'Section choices are saved on this device and have not been sent. Reconnect, reopen Settings, review the draft, then save.':'Vishnu is unavailable. Section choices remain on screen but could not be saved locally.';
          }
        }else state.error=error.message||'Workspace sections could not be saved';
        render();
      }
      return;
    }
    if(event.target.id!=='vosWorkspaceForm')return;
    event.preventDefault();
    if(state.createBusy)return;
    const fd=new FormData(event.target);
    state.draft={name:String(fd.get('name')||''),description:String(fd.get('description')||'')};
    if(!state.createRequestId)state.createRequestId=newRequestId();
    state.createBusy=true;state.error='';render();
    try{
      await saveCreateDraft(true);
      const created=await api('',{method:'POST',body:JSON.stringify({
        name:state.draft.name,description:state.draft.description,
        template_id:state.template,enabled_modules:state.enabledModules,request_id:state.createRequestId
      })});
      state.createRequestId=null;
      let draftRemovalError='';
      try{await removeProfileDraft(state.workspaceDraftScope,CREATE_DRAFT_ID);state.createSavedDraft=null;state.createDraftApplied=false;state.createDraftDurable=false;}
      catch(error){draftRemovalError=error.message||'The local copy could not be removed';}
      let coverError='';
      if(state.pendingCover){try{await uploadCover(created.workspace.id,state.pendingCover);}catch(error){coverError=error.message||'Cover image could not be saved';}}
      state.pendingCover=null;await refresh();await openWorkspace(created.workspace.id);
      if(coverError){state.error='Workspace created, but its cover could not be saved: '+coverError;render();}
      if(draftRemovalError){state.error='Workspace created. Remove the saved local setup from this device manually: '+draftRemovalError;render();}
    }catch(error){
      const offline=state.connectionStatus==='offline'||state.connectionStatus==='unavailable';
      if(offline){
        const saved=await saveCreateDraft(true);
        state.error=saved?'Vishnu is unavailable. Your setup is saved on this device; reconnect, reopen Create a Workspace, review it, then submit.':'Vishnu is unavailable. '+(state.createDraftStorageError||'Your setup remains on screen but could not be saved locally.');
      }else state.error=error.message||'Workspace could not be created';
      state.createBusy=false;render();
    }
    finally{state.createBusy=false;}
  });
  root.addEventListener('input',event=>{
    if(event.target.matches('[data-vos-input="diagram-source"]')){updateDiagramPreview();return;}
    if(event.target.dataset.vosInput==='description-ai'){state.recommendationPrompt=event.target.value;state.createFormTouched=true;void saveCreateDraft();return;}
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
      state.createFormTouched=true;
      void saveCreateDraft();
    }
    if(event.target.dataset.vosInput==='command'){
      state.commandText=event.target.value;
      state.commandSuggestion=null;state.commandSuggestionError='';state.commandSuggestionBusy=false;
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
      state.recommendationApplied=false;
      state.createFormTouched=true;
      void saveCreateDraft();
      return;
    }
    const input=event.target.closest('[data-vos-cover]');
    if(!input)return;
    const file=input.files?.[0];if(!file)return;
    if(input.dataset.vosCover==='pending'){
      const status=root.querySelector('[data-vos-cover-status]');
      if(!['image/png','image/jpeg','image/webp'].includes(file.type)||!file.size||file.size>2*1024*1024){
        state.pendingCover=null;input.value='';if(status)status.textContent='Choose a PNG, JPEG or WebP image no larger than 2 MB.';
        state.error='The cover image was not accepted. Choose a supported image up to 2 MB.';return;
      }
      state.pendingCover=file;state.createFormTouched=true;
      if(status)status.textContent=file.name+' selected; saving on this device…';
      const saved=await saveCreateDraft(true);
      if(status)status.textContent=saved?file.name+' selected and saved on this device.':file.name+' selected, but the offline copy could not be saved.';
      return;
    }
    const workspaceId=input.dataset.vosCover.replace(/^(workspace|selected):/,'');
    if(!workspaceId)return;
    const status=root.querySelector('[data-vos-cover-status]');if(status)status.textContent='Saving cover…';
    const pending={file,name:file.name||'workspace-cover',type:file.type,busy:true,error:''};state.coverUploads[workspaceId]=pending;
    try{
      await uploadCover(workspaceId,file);
      await removeProfileDraft(state.workspaceDraftScope,coverUploadStorageId(workspaceId));
      delete state.coverUploads[workspaceId];await refresh();
      if(status)status.textContent='Cover image saved.';
    }catch(error){
      pending.busy=false;
      try{await storeCoverUploadDraft(workspaceId,file,error.message||'Cover upload could not be confirmed.');}
      catch(storageError){pending.error=(error.message||'Cover image could not be saved')+' The selected file could not be saved on this device: '+(storageError.message||'storage unavailable');}
      render();
    }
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
  window.addEventListener('offline',()=>{state.connectionStatus='offline';render();});
  window.addEventListener('online',()=>{if(state.connectionStatus==='offline'){state.connectionStatus='restored';render();}});
  window.vishnuOsWorkspaces={open:()=>{show('workspaces');return refresh(true);},openWorkspace,
    get current(){return !root.classList.contains('vos-hidden')&&state.page!=='workspaces'&&state.workspace?{id:state.workspace.id,name:state.workspace.name}:null;},
    command:()=>openCommand()};
  scheduleLegacyAutoSync(state.legacySyncIntervalSeconds);
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')runLegacyAutoSync();});
})();
