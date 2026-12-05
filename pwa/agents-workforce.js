(()=>{
  'use strict';
  const API='/iphone/api/agents';
  const TEAM_ROLES=['coding','research','browser','data','qa','reviewer','security','design'];
  const state={agents:[],projects:[],selected:null,detail:null,tab:'chat',catalog:'all',conversation:null,chatProject:null,chatSensitivity:'internal',loading:false,view:'grid',summary:{},skillPackages:[],chatFailure:null,chatSending:false};
  const $=(q,r=document)=>r.querySelector(q), $$=(q,r=document)=>[...r.querySelectorAll(q)];
  const esc=v=>String(v??'').replace(/[&<>'"]/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[ch]));
  const fmtTime=v=>{try{return typeof window.formatUserDateTime==='function'?window.formatUserDateTime(v):new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'}).format(new Date(v))}catch{return String(v||'')}};
  const short=v=>String(v||'').replace(/^agent(ver|chat|msg)?_/,'').slice(0,10);
  const toast=(m,e=false)=>{const x=$('#toast');if(!x)return;x.textContent=m;x.className='aw-toast show'+(e?' error':'');x.setAttribute('role',e?'alert':'status');x.setAttribute('aria-live',e?'assertive':'polite');x.setAttribute('aria-atomic','true');clearTimeout(toast.t);toast.t=setTimeout(()=>x.className='aw-toast',3200)};
  const errorText=async r=>{try{const b=await r.json();const d=b?.detail;return typeof d==='string'?d:(d?.message||d?.code||b?.message||`Request failed (${r.status})`)}catch{return `Request failed (${r.status})`}};
  async function api(path,opt={}){const init={credentials:'same-origin',headers:{Accept:'application/json',...(opt.body?{'Content-Type':'application/json'}:{}),...(opt.headers||{})},...opt};const r=await fetch(API+path,init);if(!r.ok)throw new Error(await errorText(r));return r.status===204?null:r.json()}
  async function projectApi(path=''){const r=await fetch('/iphone/api/projects'+path,{credentials:'same-origin',headers:{Accept:'application/json'}});if(!r.ok)throw new Error(await errorText(r));return r.json()}
  const projectName=id=>state.projects.find(p=>p.id===id)?.name||id||'Unassigned';
  const preferred=d=>d?.versions?.find(v=>v.state==='preferred')||d?.versions?.find(v=>v.state==='stable')||d?.versions?.[0]||d?.preferred_version||null;
  const iconFor=a=>({coding:'</>',research:'Q',browser:'◎',data:'DB',reviewer:'✓',qa:'QA',security:'◇',design:'✦',project_manager:'PM',files:'F',communications:'C',knowledge:'K'}[a?.role]||'V');
  const stateBadge=v=>`<span class="aw-badge ${esc(v)}">${esc(v||'unknown')}</span>`;
  const empty=(t,c)=>`<div class="aw-empty-state"><div class="aw-empty-orb">V</div><h2>${esc(t)}</h2><p>${esc(c)}</p></div>`;
  const activeInstances=d=>(d?.instances||[]).filter(i=>!['idle','completed','failed','stopped'].includes(i.state));
  const agentProjects=d=>[...new Set((d?.instances||[]).map(i=>i.project_id).filter(Boolean))];
  const averageScore=d=>{const s=(d?.observations||[]).map(o=>Number(o.score)).filter(Number.isFinite);return s.length?s.reduce((a,b)=>a+b,0)/s.length:null};

  function renderKpis(summary={}){
    state.summary=summary;
    const values={...summary,success_rate:summary.success_rate==null?'—':`${summary.success_rate}%`};
    $$('[data-kpi]').forEach(el=>{el.textContent=values[el.dataset.kpi]??'—'});
    const total=Number(summary.total_instances||0), active=Number(summary.active_instances||0), pct=total?Math.round(active/total*100):0;
    const meter=$('#capacityMeter'), text=$('#capacityText');if(meter)meter.style.width=`${Math.max(0,Math.min(100,pct))}%`;if(text)text.textContent=`${pct}%`;
  }

  function filteredAgents(){
    const q=($('#agentSearch')?.value||$('#globalSearch')?.value||'').trim().toLowerCase();
    const status=$('#statusFilter')?.value||'all', type=$('#typeFilter')?.value||'all', version=$('#versionFilter')?.value||'all', sort=$('#sortFilter')?.value||'usage';
    let rows=state.agents.filter(a=>{
      if(state.catalog==='system'&&!a.system_owned)return false;
      if(state.catalog==='custom'&&a.system_owned)return false;
      if(state.catalog==='active'&&!a.active_instance_count)return false;
      if(state.catalog==='templates'&&a.instance_count)return false;
      if(status==='active'&&!a.active_instance_count)return false;
      if(status==='idle'&&a.active_instance_count)return false;
      if(type!=='all'&&a.role!==type)return false;
      if(version!=='all'&&a.preferred_version?.state!==version)return false;
      if(q&&!`${a.name} ${a.role} ${a.description} ${(a.preferred_version?.capabilities||[]).join(' ')}`.toLowerCase().includes(q))return false;
      return true;
    });
    rows.sort((a,b)=>sort==='name'?a.name.localeCompare(b.name):sort==='versions'?(b.version_count-a.version_count):(b.instance_count-a.instance_count||a.name.localeCompare(b.name)));
    return rows;
  }

  function renderCounts(){
    $('#allAgentCount')?.replaceChildren(document.createTextNode(String(state.agents.length)));
    $('#myAgentCount')?.replaceChildren(document.createTextNode(String(state.agents.filter(a=>!a.system_owned).length)));
    $('#coreAgentCount')?.replaceChildren(document.createTextNode(String(state.agents.filter(a=>a.system_owned).length)));
    $('#navProjectCount')?.replaceChildren(document.createTextNode(String(state.projects.length)));
  }

  function renderAgentList(){
    const root=$('#agentList');if(!root)return;root.classList.toggle('aw-list-view',state.view==='list');root.classList.toggle('aw-grid-view',state.view==='grid');
    const rows=filteredAgents();
    if(!rows.length){root.innerHTML='<div class="aw-loading">No agents match these filters.</div>';return}
    root.innerHTML=rows.map(a=>{
      const v=a.preferred_version, status=a.active_instance_count?'Active':'Ready';
      return `<article class="aw-agent-card ${state.selected===a.id?'active':''}" data-agent-id="${esc(a.id)}" data-role="${esc(a.role)}" tabindex="0">
        <span class="aw-agent-icon">${esc(iconFor(a))}</span>
        <span class="aw-agent-copy"><strong>${esc(a.name)} ${v?`<span class="aw-badge ${esc(v.state)}">${esc(v.version)}</span>`:''}</strong><small>${esc(a.description||a.role)}</small></span>
        <span class="aw-agent-status">${status}</span>
        <div class="aw-agent-metrics"><span><small>Instances</small><b>${a.instance_count||0}</b></span><span><small>Active</small><b>${a.active_instance_count||0}</b></span><span><small>Versions</small><b>${a.version_count||0}</b></span></div>
        <button class="aw-agent-chat" type="button" data-card-chat>◯ Chat</button>
      </article>`;
    }).join('');
    $$('[data-agent-id]',root).forEach(card=>{
      card.addEventListener('click',e=>{if(e.target.closest('[data-card-chat]'))return;selectAgent(card.dataset.agentId)});
      card.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();selectAgent(card.dataset.agentId)}});
      card.querySelector('[data-card-chat]')?.addEventListener('click',e=>{e.stopPropagation();selectAgent(card.dataset.agentId,'chat')});
    });
  }

  async function selectAgent(id,tab='chat'){
    state.selected=id;state.tab=tab;state.conversation=null;renderAgentList();
    const root=$('#agentDetail');root.innerHTML='<div class="aw-loading">Loading agent…</div>';
    try{state.detail=await api('/'+encodeURIComponent(id));renderDetail();root.scrollIntoView({block:'nearest',behavior:'smooth'})}catch(error){root.innerHTML=`<div class="aw-error">${esc(error.message)}</div>`;toast(error.message,true)}
  }

  function renderDetail(){
    const d=state.detail,root=$('#agentDetail');if(!d){root.innerHTML=empty('Select an agent','Open a specialist to inspect its workers, Projects and direct work chat.');return}
    const p=preferred(d),active=activeInstances(d).length,projects=agentProjects(d).length,score=averageScore(d);
    root.innerHTML=`<div class="aw-detail-head">
      <span class="aw-agent-icon">${esc(iconFor(d))}</span>
      <div class="aw-detail-title"><h2>${esc(d.name)} ${p?stateBadge(p.state):''}</h2><p>${esc(d.description||d.role)} · v${esc(p?.version||'—')}</p><div class="aw-detail-meta"><span><b>${(d.instances||[]).length}</b> instances</span><span><b>${active}</b> active</span><span><b>${projects}</b> projects</span><span><b>${score==null?'—':score.toFixed(1)}</b> evidence score</span></div></div>
      <div class="aw-detail-actions"><button class="aw-btn primary" data-detail-action="chat">◯ Chat</button><button class="aw-btn" data-detail-action="instance">＋ Create Instance</button><button class="aw-btn" data-detail-action="version">＋ New Version</button></div>
    </div>
    <div class="aw-detail-tabs">${['chat','overview','instances','projects','versions','skills','tools','memory','performance','activity','settings'].map(t=>`<button class="${state.tab===t?'active':''}" data-detail-tab="${t}">${t[0].toUpperCase()+t.slice(1)}${t==='instances'?` (${(d.instances||[]).length})`:t==='projects'?` (${projects})`:''}</button>`).join('')}</div>
    <div class="aw-detail-body" id="detailBody"></div>`;
    $$('[data-detail-tab]',root).forEach(btn=>btn.addEventListener('click',()=>{state.tab=btn.dataset.detailTab;state.conversation=null;renderDetail()}));
    $$('[data-detail-action]',root).forEach(btn=>btn.addEventListener('click',()=>{const a=btn.dataset.detailAction;if(a==='chat'){state.tab='chat';renderDetail()}else if(a==='instance')openInstanceDialog();else if(a==='version')openVersionDialog()}));
    ({chat:renderChat,overview:renderOverview,instances:renderInstances,projects:renderProjects,versions:renderVersions,skills:renderSkills,tools:renderTools,memory:renderMemory,performance:renderPerformance,activity:renderActivity,settings:renderSettings}[state.tab]||renderOverview)();
  }

  function renderOverview(){
    const d=state.detail,p=preferred(d),projects=agentProjects(d),score=averageScore(d),body=$('#detailBody');
    body.innerHTML=`<div class="aw-grid"><div class="aw-stat"><small>Total Instances</small><strong>${(d.instances||[]).length}</strong></div><div class="aw-stat"><small>Active Now</small><strong>${activeInstances(d).length}</strong></div><div class="aw-stat"><small>Projects</small><strong>${projects.length}</strong></div><div class="aw-stat"><small>Evidence Score</small><strong>${score==null?'—':score.toFixed(2)}</strong></div></div>
      <section class="aw-section"><div class="aw-section-head"><h3>About & Capabilities</h3><span class="aw-meta">v${esc(p?.version||'—')}</span></div><p class="aw-meta">${esc(d.description||'Specialized Vishnu agent.')}</p><div class="aw-chip-row">${(p?.capabilities||[]).map(x=>`<span class="aw-chip">${esc(x)}</span>`).join('')||'<span class="aw-muted">No capabilities declared.</span>'}</div></section>
      <section class="aw-section"><h3>Governance</h3><div class="aw-note">This specialist provides intelligence inside its Project. Vishnu still controls tools, approvals, receipts, Evidence, recovery and canonical completion.</div></section>`;
  }

  function renderProjectMini(d){const ids=agentProjects(d);return ids.slice(0,3).map(id=>{const instances=(d.instances||[]).filter(x=>x.project_id===id),working=instances.filter(x=>x.state==='working').length,idle=instances.filter(x=>x.state==='idle').length;return `<div class="aw-project-mini"><strong>${esc(projectName(id))}</strong><small>${instances.length} instance(s) · ${working} working · ${idle} idle</small></div>`}).join('')||'<span class="aw-muted">No Projects yet.</span>'}
  function renderEvidenceSnapshot(d){const rows=d?.observations||[],scores=rows.map(o=>Number(o.score)).filter(Number.isFinite),mean=scores.length?(scores.reduce((a,b)=>a+b,0)/scores.length).toFixed(2):'—',latest=rows.filter(o=>o.created_at).slice().sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)))[0];return `<div class="aw-evidence-snapshot"><div><small>Recorded observations</small><strong>${rows.length}</strong></div><div><small>Mean score</small><strong>${mean}</strong></div><div><small>Latest evidence</small><strong>${latest?esc(fmtTime(latest.created_at)):'None recorded'}</strong></div></div>`}
  function renderTaskTypes(p){const caps=[...new Set((p?.capabilities||[]).map(x=>String(x).trim()).filter(Boolean))].slice(0,8);return `<div class="aw-capability-list">${caps.map(x=>`<span class="aw-chip">${esc(x)}</span>`).join('')||'<span class="aw-muted">No skills or capabilities are declared for this version.</span>'}</div>`}

  async function renderChat(){
    const body=$('#detailBody'),d=state.detail,p=preferred(d),projectIds=agentProjects(d),candidates=projectIds.length?state.projects.filter(x=>projectIds.includes(x.id)):state.projects;
    if(!candidates.length){body.innerHTML=empty('Create a Project first','Specialist chat is always bound to one Project so context cannot silently mix.');return}
    if(!state.chatProject||!candidates.some(x=>x.id===state.chatProject))state.chatProject=candidates[0].id;
    body.innerHTML=`<div class="aw-chat-dashboard"><div class="aw-chat-primary"><div class="aw-chat-main"><div class="aw-chat-controls"><select id="chatProjectSelect" aria-label="Project for Agent chat">${candidates.map(x=>`<option value="${esc(x.id)}" ${x.id===state.chatProject?'selected':''}>Project: ${esc(x.name)}</option>`).join('')}</select><select id="chatThreadSelect" aria-label="Saved Agent chats"><option value="">Loading saved chats…</option></select><button class="aw-btn small" id="newAgentChat">＋ New Chat</button><label class="aw-chat-privacy"><span>Message privacy</span><select id="agentChatSensitivity" aria-describedby="agentChatPrivacyHelp"><option value="public" ${state.chatSensitivity==='public'?'selected':''}>Public</option><option value="internal" ${state.chatSensitivity==='internal'?'selected':''}>Internal</option><option value="sensitive" ${state.chatSensitivity==='sensitive'?'selected':''}>Sensitive · local only</option><option value="private_local" ${state.chatSensitivity==='private_local'?'selected':''}>Private local · local only</option></select></label><span class="aw-meta">Project-only context · governed work</span><span id="agentChatPrivacyHelp" class="aw-chat-privacy-help">Sensitive and private-local messages use only eligible local models; the turn fails if none are available.</span></div><div class="aw-messages" id="chatMessages"><div class="aw-chat-empty">Message ${esc(d.name)} directly, or use Create Work for governed execution.</div></div><form class="aw-chat-composer" id="agentChatForm"><textarea id="agentChatInput" placeholder="Message ${esc(d.name)}…" required></textarea><button class="aw-btn primary" type="submit">➤</button></form></div>
      <div class="aw-dashboard-lower"><section class="aw-mini-panel"><div class="aw-mini-panel-head"><h3>Current Projects (${agentProjects(d).length})</h3><button data-detail-jump="projects">View All →</button></div>${renderProjectMini(d)}</section><section class="aw-mini-panel"><div class="aw-mini-panel-head"><h3>Recorded Performance</h3><span class="aw-meta">Saved evidence</span></div>${renderEvidenceSnapshot(d)}</section><section class="aw-mini-panel"><div class="aw-mini-panel-head"><h3>Skills &amp; Capabilities</h3><button data-detail-jump="skills">View All →</button></div>${renderTaskTypes(p)}</section></div></div>
      <aside class="aw-side-stack"><section class="aw-side-panel"><div class="aw-mini-panel-head"><h3>Instances (${(d.instances||[]).length})</h3><button id="createInstanceSide">＋ Create Instance</button></div><div class="aw-side-list">${(d.instances||[]).slice(0,6).map(i=>`<div class="aw-instance-row"><i></i><div><strong>${esc(short(i.id))}</strong><small>${esc(projectName(i.project_id))} · ${esc(i.current_work_order_id?short(i.current_work_order_id):'Idle')}</small></div><b>${esc(i.state)}</b></div>`).join('')||'<span class="aw-muted">No instances yet.</span>'}</div></section><section class="aw-side-panel"><div class="aw-mini-panel-head"><h3>Versions</h3><button data-detail-jump="versions">View All →</button></div><div class="aw-side-list">${(d.versions||[]).slice(0,5).map(v=>`<div class="aw-version-row"><span>◆</span><div><strong>v${esc(v.version)}</strong><small>${esc(v.state)} · ${esc(fmtTime(v.created_at))}</small></div><b>${esc(v.state==='preferred'?'Preferred':'')}</b></div>`).join('')}</div></section><section class="aw-side-panel"><div class="aw-mini-panel-head"><h3>Tools & Capabilities</h3><button data-detail-jump="tools">View All →</button></div><div class="aw-tools-mini">${[...(p?.tools||[]),...(p?.capabilities||[])].slice(0,12).map(x=>`<span>${esc(x)}</span>`).join('')||'<span>Project scoped</span>'}</div></section></aside></div>`;
    $('#chatProjectSelect').addEventListener('change',e=>{state.chatProject=e.target.value;state.conversation=null;state.chatFailure=null;loadChatThreads()});
    $('#agentChatSensitivity').addEventListener('change',e=>{state.chatSensitivity=e.target.value});
    $('#chatThreadSelect').addEventListener('change',e=>{if(e.target.value){state.chatFailure=null;loadConversation(e.target.value)}});
    $('#newAgentChat').addEventListener('click',createAgentChat);$('#agentChatForm').addEventListener('submit',sendAgentChat);$('#agentChatInput').addEventListener('input',e=>{if(state.chatFailure&&e.currentTarget.value!==state.chatFailure.prompt){state.chatFailure=null;renderMessages()}});$('#createInstanceSide')?.addEventListener('click',openInstanceDialog);
    $$('[data-detail-jump]').forEach(b=>b.addEventListener('click',()=>{state.tab=b.dataset.detailJump;renderDetail()}));
    await loadChatThreads();
  }

  async function loadChatThreads(){const root=$('#chatThreadSelect');if(!root)return;try{const data=await api(`/${encodeURIComponent(state.detail.id)}/conversations?project_id=${encodeURIComponent(state.chatProject)}&limit=100`);const rows=data.conversations||[];const selected=rows.some(row=>row.id===state.conversation?.id)?state.conversation.id:(rows[0]?.id||'');root.innerHTML=`<option value="">${rows.length?'Choose a saved chat':'No saved chats yet'}</option>`+rows.map(row=>`<option value="${esc(row.id)}">${esc(row.title||'Agent chat')}</option>`).join('');root.disabled=!rows.length;root.value=selected;if(!selected){state.conversation=null;renderMessages()}else if(state.conversation?.id!==selected)await loadConversation(selected)}catch(e){toast(e.message,true)}}
  async function createAgentChat(){state.chatFailure=null;try{const matching=(state.detail.instances||[]).find(i=>i.project_id===state.chatProject&&i.state!=='stopped');const data=await api(`/${encodeURIComponent(state.detail.id)}/conversations`,{method:'POST',body:JSON.stringify({project_id:state.chatProject,instance_id:matching?.id||null,title:`${state.detail.name} · ${projectName(state.chatProject)}`})});state.conversation={...data.conversation,messages:[]};await loadChatThreads();await loadConversation(data.conversation.id);toast('Agent chat created')}catch(e){toast(e.message,true)}}
  async function loadConversation(id){try{state.conversation=await api(`/conversations/${encodeURIComponent(id)}?project_id=${encodeURIComponent(state.chatProject)}`);const selector=$('#chatThreadSelect');if(selector)selector.value=id;renderMessages()}catch(e){toast(e.message,true)}}
  function renderMessages(){
    const root=$('#chatMessages');if(!root)return;
    const rows=state.conversation?.messages||[];
    const messages=rows.length?rows.map(r=>`<div class="aw-message ${r.role==='user'?'user':'assistant'}"><div class="bubble">${esc(r.content)}</div><small>${esc(r.role==='assistant'?[r.provider,r.model_id].filter(Boolean).join(' · '):fmtTime(r.created_at))}</small></div>`).join(''):`<div class="aw-chat-empty">Start a project-scoped conversation with ${esc(state.detail?.name||'this agent')}.</div>`;
    const failure=state.chatFailure?`<div class="aw-error aw-chat-failure" id="agentChatSendFailure" role="alert"><span>Message wasn’t sent. ${esc(state.chatFailure.message||'The model provider could not reply.')}</span><button class="aw-btn small" type="button" data-chat-retry>Try again</button></div>`:'';
    root.innerHTML=messages+failure;
    root.querySelector('[data-chat-retry]')?.addEventListener('click',()=>$('#agentChatForm')?.requestSubmit());
    root.scrollTop=root.scrollHeight;
  }
  async function sendAgentChat(e){
    e.preventDefault();
    const input=$('#agentChatInput'),prompt=input.value.trim();if(!prompt||state.chatSending)return;
    if(!state.conversation){await createAgentChat();if(!state.conversation)return}
    const conversationId=state.conversation.id,projectId=state.chatProject,sensitivity=$('#agentChatSensitivity')?.value||state.chatSensitivity||'internal';
    state.chatSensitivity=sensitivity;
    state.chatFailure=null;state.chatSending=true;input.disabled=true;input.value='';
    const projectSelect=$('#chatProjectSelect'),threadSelect=$('#chatThreadSelect'),newChat=$('#newAgentChat');
    const sensitivitySelect=$('#agentChatSensitivity');
    [projectSelect,threadSelect,newChat,sensitivitySelect].forEach(control=>{if(control)control.disabled=true});
    renderMessages();
    try{
      const data=await api(`/conversations/${encodeURIComponent(conversationId)}/messages`,{method:'POST',body:JSON.stringify({project_id:projectId,prompt,sensitivity})});
      if(state.conversation?.id===conversationId&&state.chatProject===projectId){state.conversation={...data.conversation,messages:[...(state.conversation.messages||[]),data.user_message,data.assistant_message]};state.chatFailure=null;renderMessages()}
    }catch(err){
      if(state.conversation?.id===conversationId&&state.chatProject===projectId){input.value=prompt;state.chatFailure={prompt,message:err.message||'The model provider could not reply.'};renderMessages()}
      toast(err.message||'Agent reply failed',true);
    }finally{
      state.chatSending=false;
      if(input.isConnected){input.disabled=false;input.focus()}
      if(projectSelect?.isConnected)projectSelect.disabled=false;
      if(threadSelect?.isConnected)threadSelect.disabled=threadSelect.options.length<=1;
      if(newChat?.isConnected)newChat.disabled=false;
      if(sensitivitySelect?.isConnected)sensitivitySelect.disabled=false;
    }
  }

  function renderInstances(){
    const body=$('#detailBody'),rows=state.detail.instances||[];
    body.innerHTML=`<div class="aw-section-head"><div><h3>Runtime instances</h3><span class="aw-meta">Workers stay bound to one Project. Pause, resume and stop affect idle registry state only; canonical WorkOrder controls own active work.</span></div><button class="aw-btn primary" id="createInstanceInline">＋ Create Instance</button></div><section class="aw-section"><table class="aw-table"><thead><tr><th>ID</th><th>Project</th><th>Version</th><th>Status</th><th>Current Work</th><th>Model</th><th>Action</th></tr></thead><tbody>${rows.map(i=>{const manager=state.detail.role==='project_manager';const idle=i.state==='idle'&&!i.current_work_order_id;const paused=i.state==='paused'&&!i.current_work_order_id;const assignable=['idle','completed'].includes(i.state)&&!i.current_work_order_id;const stopEligible=['idle','paused','completed','failed'].includes(i.state)&&!i.current_work_order_id;const buttons=i.state==='stopped'?'<span class="aw-meta">Stopped</span>':manager?'<span class="aw-meta">Project Manager anchor</span>':`${assignable?`<button class="aw-btn" type="button" data-instance-action="assign" data-instance-id="${esc(i.id)}" data-project-id="${esc(i.project_id)}">Assign Work</button>`:''}${idle?`<button class="aw-btn" type="button" data-instance-action="pause" data-instance-id="${esc(i.id)}">Pause</button>`:''}${paused?`<button class="aw-btn" type="button" data-instance-action="resume" data-instance-id="${esc(i.id)}">Resume</button>`:''}${stopEligible?`<button class="aw-btn" type="button" data-instance-action="stop" data-instance-id="${esc(i.id)}">Stop</button>`:'<span class="aw-meta">Manage active Work</span>'}`;return `<tr><td class="aw-code">${esc(short(i.id))}</td><td>${esc(projectName(i.project_id))}</td><td class="aw-code">${esc(short(i.version_id))}</td><td><span class="aw-state ${esc(i.state)}">${esc(i.state)}</span></td><td class="aw-code">${esc(i.current_work_order_id?short(i.current_work_order_id):'—')}</td><td>${esc([i.model_provider,i.model_id].filter(Boolean).join(' / ')||'Auto')}</td><td>${buttons}</td></tr>`}).join('')||'<tr><td colspan="7" class="aw-muted">No instances yet.</td></tr>'}</tbody></table></section>`;
    $('#createInstanceInline').addEventListener('click',openInstanceDialog);
    $$('[data-instance-action]',body).forEach(button=>button.addEventListener('click',async()=>{
      const action=button.dataset.instanceAction,id=button.dataset.instanceId;
      if(button.disabled)return;
      if(action==='assign'){await assignToWorkOrder(button);return}
      if(action==='stop'&&!window.confirm('Stop this idle Agent worker? Its Project binding and history will remain.'))return;
      button.disabled=true;
      try{await api(`/instances/${encodeURIComponent(id)}/${action}`,{method:'POST',body:'{}'});toast(`Agent worker ${action==='stop'?'stopped':action==='pause'?'paused':'resumed'}`);await selectAgent(state.detail.id,'instances')}
      catch(error){toast(error.message,true);button.disabled=false}
    }));
  }
  async function assignToWorkOrder(button){
    button.disabled=true;
    try{
      const instanceId=button.dataset.instanceId,projectId=button.dataset.projectId;
      const result=await api(`/instances/${encodeURIComponent(instanceId)}/assignable-work?project_id=${encodeURIComponent(projectId)}`);
      const orders=result.work_orders||[];
      if(!orders.length){toast('No unassigned draft or queued Work in this Project is eligible for this specialist.');return}
      const dialog=document.createElement('dialog');dialog.className='aw-dialog';
      dialog.innerHTML=`<form method="dialog"><div class="aw-dialog-head"><div><h2>Assign to Project Work</h2><p>This records routing only. Existing execution, approval, evidence, and completion checks remain in force.</p></div><button type="button" class="aw-icon-btn" data-assign-cancel aria-label="Close">×</button></div><label>Unassigned eligible Work<select name="work_order_id" required>${orders.map(order=>`<option value="${esc(order.id)}">${esc(order.title)} · ${esc(order.status)} · ${esc(short(order.id))}</option>`).join('')}</select></label><div class="aw-dialog-actions"><button type="button" class="aw-btn" data-assign-cancel>Cancel</button><button type="submit" class="aw-btn primary">Assign Work</button></div></form>`;
      document.body.append(dialog);dialog.showModal();dialog.querySelectorAll('[data-assign-cancel]').forEach(control=>control.addEventListener('click',()=>dialog.close()));
      dialog.addEventListener('close',()=>dialog.remove(),{once:true});
      dialog.querySelector('form').onsubmit=async event=>{
        event.preventDefault();const submit=dialog.querySelector('[type="submit"]');submit.disabled=true;
        try{
          const workOrderId=new FormData(dialog.querySelector('form')).get('work_order_id');
          const order=orders.find(item=>item.id===workOrderId);
          if(!order||!window.confirm(`Assign this specialist to “${order.title}”? This routes the Work only; it does not start execution.`)){submit.disabled=false;return}
          await api(`/instances/${encodeURIComponent(instanceId)}/assign`,{method:'POST',body:JSON.stringify({project_id:projectId,work_order_id:workOrderId})});
          dialog.close();toast('Specialist assigned to Project Work');await selectAgent(state.detail.id,'instances');
        }catch(error){toast(error.message,true);submit.disabled=false}
      };
    }catch(error){toast(error.message,true)}
    finally{button.disabled=false}
  }
  function renderProjects(){const body=$('#detailBody'),d=state.detail,ids=agentProjects(d);body.innerHTML=`<div class="aw-section-head"><div><h3>Project assignments</h3><span class="aw-meta">Teams stay isolated by Project.</span></div><button class="aw-btn primary" id="buildTeam">Deploy Team</button></div>${ids.map(id=>`<div class="aw-project-card"><div class="aw-section-head"><div><strong>${esc(projectName(id))}</strong><small>${(d.instances||[]).filter(i=>i.project_id===id).length} ${esc(d.name)} instance(s)</small></div><button class="aw-btn small" type="button" data-team-refresh="${esc(id)}" aria-label="Refresh ${esc(projectName(id))} team roster">Refresh roster</button></div><div class="aw-project-roster" data-team-roster="${esc(id)}" aria-live="polite"><span class="aw-muted">Loading Project team…</span></div></div>`).join('')||'<section class="aw-section"><span class="aw-muted">No Project instances yet.</span></section>'}<section class="aw-section"><div class="aw-note">Creating a team always includes a Project Manager. Existing instances cannot silently move across Projects. Team workers remain idle until assigned canonical Work.</div></section>`;$('#buildTeam').addEventListener('click',openTeamDialog);$$('[data-team-refresh]',body).forEach(button=>button.addEventListener('click',()=>loadProjectTeam(button.dataset.teamRefresh,body)));ids.forEach(id=>loadProjectTeam(id,body))}
  async function loadProjectTeam(projectId,body){const roster=$(`[data-team-roster="${CSS.escape(projectId)}"]`,body);if(!roster)return;roster.innerHTML='<span class="aw-muted">Loading Project team…</span>';try{const data=await api(`/projects/${encodeURIComponent(projectId)}/team`);if(body!==$('#detailBody')||!roster.isConnected)return;const members=data.members||[];roster.innerHTML=members.map(member=>{const agent=state.agents.find(row=>row.id===member.template_id);const stateName=String(member.state||'unknown');const stoppable=!member.is_manager&&!member.current_work_order_id&&['idle','paused','completed','failed'].includes(stateName);const replaceable=stateName==='stopped'&&!member.is_manager&&!!agent?.slug&&agent.slug!=='project-manager';const action=member.is_manager?'<span class="aw-meta">Protected team anchor</span>':stoppable?`<button class="aw-btn small" type="button" data-team-stop="${esc(member.instance_id)}" aria-label="Stop ${esc(member.role||'Agent')} worker">Stop worker</button>`:replaceable?`<button class="aw-btn small" type="button" data-team-replace="${esc(agent.slug)}" aria-label="Replace stopped ${esc(agent.name||member.role||'Agent')} worker">Replace stopped worker</button>`:member.current_work_order_id?'<span class="aw-meta">Manage assigned Work in Project Work</span>':'';return `<div class="aw-team-member"><div><strong>${esc(agent?.name||member.role||'Agent')}</strong><small>${esc(String(member.role||'specialist').replaceAll('_',' '))}${member.is_manager?' · Project Manager anchor':''} · ${esc(short(member.instance_id))}${member.current_work_order_id?' · Work '+esc(short(member.current_work_order_id)):''}</small></div><span class="aw-state ${esc(stateName)}">${esc(stateName)}</span>${action}</div>`}).join('')||'<span class="aw-muted">No team members are assigned to this Project.</span>';$$('[data-team-stop]',roster).forEach(button=>button.addEventListener('click',async()=>{if(button.disabled||!window.confirm('Stop this idle Agent worker? Its Project binding and history will remain.'))return;button.disabled=true;try{await api(`/instances/${encodeURIComponent(button.dataset.teamStop)}/stop`,{method:'POST',body:'{}'});toast('Agent worker stopped');await loadProjectTeam(projectId,body)}catch(error){toast(error.message,true);button.disabled=false}}));$$('[data-team-replace]',roster).forEach(button=>button.addEventListener('click',()=>openTeamDialog({projectId,roleSlug:button.dataset.teamReplace})))}catch(error){if(body!==$('#detailBody')||!roster.isConnected)return;roster.innerHTML=`<div class="aw-error">Could not load this Project team: ${esc(error.message)} <button class="aw-btn small" type="button" data-team-retry="${esc(projectId)}">Retry</button></div>`;roster.querySelector('[data-team-retry]')?.addEventListener('click',()=>loadProjectTeam(projectId,body))}}
  function renderVersions(){const body=$('#detailBody');body.innerHTML=`<div class="aw-section-head"><div><h3>Agent Versions</h3><span class="aw-meta">Version history, performance and deployment.</span></div><button class="aw-btn primary" id="createVersionInline">＋ New Candidate</button></div>${(state.detail.versions||[]).map(v=>{const q=v.qualification||{},qualified=q.method==='server_governance_v1'&&q.status==='passed'&&q.passed===true&&q.authority===false&&typeof q.qualified_by==='string'&&q.qualified_by.trim().length>0&&/^agentqual_[a-f0-9]+$/i.test(String(q.qualification_run_id||''))&&typeof q.version_fingerprint==='string'&&q.version_fingerprint.length===64&&Array.isArray(q.checks)&&q.checks.length>0&&q.checks.every(check=>check&&check.passed===true);return `<article class="aw-version" data-version-id="${esc(v.id)}"><div class="aw-version-top"><h4>v${esc(v.version)} ${stateBadge(v.state)}</h4><span class="aw-code">${esc(short(v.id))}</span></div><div class="aw-version-meta"><span>${(v.capabilities||[]).length} capabilities</span><span>${(v.tools||[]).length} tools</span><span>memory: ${esc(v.memory_policy)}</span><span>${esc(fmtTime(v.created_at))}</span></div><p>${esc(v.instructions||'No version-specific instructions.')}</p>${qualified?'<p class="aw-meta">Server governance checks passed. Model output quality was not evaluated.</p>':''}<div class="aw-version-actions">${['candidate','experimental'].includes(v.state)?`<button class="aw-btn small" type="button" data-version-state="${v.state==='candidate'?'experimental':'candidate'}" data-version-id="${esc(v.id)}">${v.state==='candidate'?'Mark experimental':'Return to candidate'}</button><button class="aw-btn small" type="button" data-version-qualify="${esc(v.id)}">Run governance checks</button>`:''}${qualified&&v.state!=='stable'&&v.state!=='preferred'?`<button class="aw-btn small" type="button" data-version-state="stable" data-version-id="${esc(v.id)}">Mark stable</button>`:''}${qualified&&v.state!=='preferred'?`<button class="aw-btn small primary" type="button" data-version-state="preferred" data-version-id="${esc(v.id)}">Make preferred</button>`:''}</div></article>`}).join('')||'<span class="aw-muted">No versions.</span>'}<section class="aw-section"><div class="aw-note">Governance qualification checks version integrity, Project-only memory, verified declarative skills, and the model-only/no-authority boundary. It does not evaluate model behavior or grant execution authority. Candidate and experimental changes can be reversed here.</div></section>`;$('#createVersionInline').addEventListener('click',openVersionDialog);$$('[data-version-state],[data-version-qualify]',body).forEach(button=>button.addEventListener('click',async()=>{const target=button.dataset.versionState;if((target==='stable'||target==='preferred')&&!window.confirm(`${target==='preferred'?'Make this the preferred Agent version':'Mark this Agent version stable'}? Governance qualification is already recorded. This does not grant execution authority or start work.`))return;button.disabled=true;try{if(button.hasAttribute('data-version-qualify')){const run=await api(`/versions/${encodeURIComponent(button.dataset.versionQualify)}/qualification`,{method:'POST'});toast(`Governance checks ${run.passed?'passed':'failed'}`)}else{await api(`/versions/${encodeURIComponent(button.dataset.versionId)}/state`,{method:'POST',body:JSON.stringify({state:target})});toast(`Version moved to ${target}`)}await selectAgent(state.detail.id,'versions')}catch(error){toast(error.message,true);button.disabled=false}}))}
  async function renderSkills(){
    const d=state.detail,p=preferred(d),body=$('#detailBody'),versionId=p?.id;
    body.innerHTML=`<section class="aw-section"><h3>Declared Skills & Capabilities · v${esc(p?.version||'—')}</h3><div class="aw-chip-row">${(p?.capabilities||[]).map(x=>`<span class="aw-chip">${esc(x)}</span>`).join('')||'<span class="aw-muted">No capabilities declared.</span>'}</div></section><section class="aw-section"><div class="aw-section-head"><div><h3>Assigned Intelligence Lab packages</h3><span class="aw-meta">Assignments are versioned and provide planning guidance only.</span></div><button class="aw-btn primary" id="assignSkillPackages">＋ Assign in candidate version</button></div><div id="assignedSkillPackages" class="aw-list"><span class="aw-muted">Loading qualified packages…</span></div><div class="aw-note">A package assignment does not grant tool access. Agents remain model-only; real actions still require canonical Work, registered tools, approvals and Evidence.</div></section>`;
    $('#assignSkillPackages').onclick=()=>openVersionDialog();
    try{
      const result=await fetch('/iphone/api/owner/intelligence-lab/skills',{credentials:'same-origin',headers:{Accept:'application/json'}});
      if(!result.ok)throw new Error(result.status===404?'Skills Lab is disabled for this runtime. Use local Direct Home with Intelligence Lab enabled.':`Skills Lab request failed (${result.status}).`);
      const data=await result.json();
      if(state.detail?.id!==d.id||preferred(state.detail)?.id!==versionId)return;
      state.skillPackages=data.packages||[];const byId=new Map(state.skillPackages.map(item=>[item.id,item]));
      $('#assignedSkillPackages').innerHTML=(d.versions||[]).map(version=>{const ids=version.skill_package_ids||[];const names=ids.map(id=>byId.get(id)?.blueprint?.name||id);return `<article class="aw-row"><div class="aw-row-main"><strong>v${esc(version.version)} · ${esc(version.state)}</strong><small>${names.length?names.map(esc).join(', '):'No assigned packages'}</small></div><span class="aw-meta">${ids.length} package(s)</span></article>`}).join('')||'<span class="aw-muted">No Agent versions.</span>';
    }catch(error){
      state.skillPackages=[];const host=$('#assignedSkillPackages');
      host.innerHTML=`<div class="aw-error" role="alert"><span>${esc(error.message||'Skills Lab is unavailable.')}</span> <button type="button" data-retry-skill-packages>Retry</button></div>`;
      host.querySelector('[data-retry-skill-packages]')?.addEventListener('click',()=>renderSkills());
    }
  }
  function renderTools(){
    const p=preferred(state.detail),requested=[...(p?.tools||[])],body=$('#detailBody');
    body.innerHTML=`<section class="aw-section"><h3>Tools requested by this Agent version</h3><div class="aw-chip-row">${requested.map(x=>`<span class="aw-chip">${esc(x)}</span>`).join('')||'<span class="aw-muted">No version-specific tool requests.</span>'}</div><div class="aw-note" style="margin-top:8px">A request is not permission. ToolRegistry, current device scope, Vishnu policy, approvals and Evidence remain authoritative at execution time.</div></section><section class="aw-section"><div class="aw-section-head"><div><h3>Registered Vishnu tool catalog <span class="aw-meta" id="toolCatalogCount"></span></h3><span class="aw-meta">Live metadata from the canonical Apps &amp; Tools authority</span></div><button class="aw-btn" id="refreshToolCatalog" type="button">Refresh</button></div><label class="aw-filter-search"><span>⌕</span><input id="toolCatalogSearch" type="search" placeholder="Search tools by name, category, or description…" /></label><div class="aw-list" id="toolCatalogList" role="list" aria-live="polite"><span class="aw-muted">Loading registered tools…</span></div></section>`;
    const list=$('#toolCatalogList',body),search=$('#toolCatalogSearch',body),count=$('#toolCatalogCount',body),refresh=$('#refreshToolCatalog',body);
    let catalog=[];
    const draw=()=>{
      if(body!==$('#detailBody')||state.tab!=='tools')return;
      const query=(search.value||'').trim().toLowerCase();
      const rows=catalog.filter(item=>`${item.name} ${item.category} ${item.description} ${item.capability||''}`.toLowerCase().includes(query));
      count.textContent=`(${catalog.length})`;
      list.innerHTML=rows.map(item=>{
        const isRequested=requested.includes(item.tool_id);
        return `<article class="aw-row" role="listitem"><span class="aw-state ${esc(item.availability)}">${esc(item.availability||'UNKNOWN')}</span><div class="aw-row-main"><strong>${esc(item.name)}${isRequested?' · requested':''}</strong><small>${esc(item.category)}${item.capability?` · ${esc(item.capability)}`:''}${item.description?` · ${esc(item.description)}`:''}</small></div><span class="aw-meta">${esc(item.risk||'unknown risk')} · ${esc(item.approval_policy||'policy checked at use')}</span></article>`;
      }).join('')||`<span class="aw-muted">${catalog.length?'No registered tools match this search.':'No Vishnu tools are registered.'}</span>`;
    };
    search.addEventListener('input',draw);
    const load=async()=>{
      list.innerHTML='<span class="aw-muted">Loading registered tools…</span>';
      try{
        const response=await fetch('/iphone/api/apps-tools/tools',{credentials:'same-origin',headers:{Accept:'application/json'}});
        if(!response.ok)throw new Error(await errorText(response));
        const data=await response.json();catalog=Array.isArray(data.tools)?data.tools:[];draw();
      }catch(error){if(body!==$('#detailBody')||state.tab!=='tools')return;list.innerHTML=`<div class="aw-error" role="alert">${esc(error.message)}<button class="aw-btn" id="retryToolCatalog" type="button">Retry</button></div>`;$('#retryToolCatalog',body)?.addEventListener('click',load)}
    };
    refresh.addEventListener('click',load);load();
  }
  function renderMemory(){const v=state.detail.versions||[];$('#detailBody').innerHTML=`<section class="aw-section"><h3>Memory policy by version</h3><div class="aw-list">${v.map(x=>`<div class="aw-row"><div class="aw-row-main"><strong>v${esc(x.version)}</strong><small>${esc(x.memory_policy)} · ${esc(x.state)}</small></div></div>`).join('')}</div></section><section class="aw-section"><div class="aw-note">Project-only is the default. Verified reusable lessons must be promoted through governed evolution; chats never read another Project automatically.</div></section>`}
  function renderPerformance(){const rows=state.detail.observations||[],score=averageScore(state.detail);$('#detailBody').innerHTML=`<div class="aw-grid"><div class="aw-stat"><small>Evidence observations</small><strong>${rows.length}</strong></div><div class="aw-stat"><small>Mean score</small><strong>${score==null?'—':score.toFixed(2)}</strong></div><div class="aw-stat"><small>Versions</small><strong>${(state.detail.versions||[]).length}</strong></div><div class="aw-stat"><small>Instances</small><strong>${(state.detail.instances||[]).length}</strong></div></div><section class="aw-section"><h3>Evidence-backed learning</h3>${rows.map(o=>`<div class="aw-observation"><strong>${esc(o.kind)} ${Number.isFinite(Number(o.score))?`<span class="aw-score">${esc(o.score)}</span>`:''}</strong><p>${esc(o.summary)}</p><span class="aw-meta">${esc(projectName(o.project_id))} · ${esc(fmtTime(o.created_at))}</span></div>`).join('')||'<span class="aw-muted">No learning observations yet.</span>'}</section>`}
  function renderActivity(){const obs=state.detail.observations||[],ins=state.detail.instances||[];$('#detailBody').innerHTML=`<section class="aw-section"><h3>Current instance activity</h3>${ins.map(i=>`<div class="aw-row"><span class="aw-state ${esc(i.state)}">${esc(i.state)}</span><div class="aw-row-main"><strong>${esc(projectName(i.project_id))}</strong><small>${esc(short(i.id))}${i.current_work_order_id?` · Work ${esc(short(i.current_work_order_id))}`:''}</small></div></div>`).join('')||'<span class="aw-muted">No activity.</span>'}</section><section class="aw-section"><h3>Learning activity</h3>${obs.slice(0,30).map(o=>`<div class="aw-observation"><strong>${esc(o.kind)}</strong><p>${esc(o.summary)}</p><span class="aw-meta">${esc(fmtTime(o.created_at))}</span></div>`).join('')||'<span class="aw-muted">No observations.</span>'}</section>`}
  function renderSettings(){const d=state.detail;$('#detailBody').innerHTML=`<section class="aw-section"><h3>Agent Identity</h3><div class="aw-row"><div class="aw-row-main"><strong>${esc(d.name)}</strong><small>${esc(d.slug)} · ${esc(d.role)}</small></div><span class="aw-meta">${d.system_owned?'System agent':'Custom agent'}</span></div></section><section class="aw-section"><h3>Safety boundary</h3><div class="aw-note">Agent settings may shape reasoning, routing and declared capabilities. They cannot override owner authority, approval rules, Emergency Stop, Evidence or Completion Judge.</div></section>`}

  function openInstanceDialog(){const dialog=$('#instanceDialog'),form=$('#instanceForm'),versions=state.detail.versions||[];form.innerHTML=`<div class="aw-dialog-head"><div><h2>Create ${esc(state.detail.name)} Instance</h2><p>The worker is permanently scoped to the selected Project.</p></div><button value="cancel" class="aw-icon-btn">×</button></div><label>Project<select name="project_id" required>${state.projects.map(p=>`<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select></label><label>Version<select name="version_id"><option value="">Preferred stable version</option>${versions.filter(v=>v.state!=='archived').map(v=>`<option value="${esc(v.id)}">v${esc(v.version)} · ${esc(v.state)}</option>`).join('')}</select></label><div class="aw-two"><label>Provider override<input name="model_provider" placeholder="Auto" /></label><label>Model override<input name="model_id" placeholder="Auto" /></label></div><div class="aw-dialog-actions"><button value="cancel" class="aw-btn">Cancel</button><button type="submit" class="aw-btn primary">Create Instance</button></div>`;form.onsubmit=async e=>{e.preventDefault();const submit=e.submitter||form.querySelector('[type="submit"]');if(submit?.disabled)return;submit.disabled=true;const fd=new FormData(form);try{await api(`/${encodeURIComponent(state.detail.id)}/instances`,{method:'POST',body:JSON.stringify({project_id:fd.get('project_id'),version_id:fd.get('version_id')||null,model_provider:fd.get('model_provider')||null,model_id:fd.get('model_id')||null})});dialog.close();toast('Agent instance created');await selectAgent(state.detail.id,state.tab)}catch(err){toast(err.message,true);submit.disabled=false}};dialog.showModal()}
  function openTeamDialog(prefill={}){const dialog=$('#instanceDialog'),form=$('#instanceForm'),roles=prefill.roleSlug&&!TEAM_ROLES.includes(prefill.roleSlug)?[...TEAM_ROLES,prefill.roleSlug]:TEAM_ROLES;form.innerHTML=`<div class="aw-dialog-head"><div><h2>${prefill.roleSlug?'Replace stopped worker':'Deploy Agent Team'}</h2><p>${prefill.roleSlug?'Add one new idle worker of the same role. The stopped worker and its history remain. Vishnu automatically includes a Project Manager.':'Vishnu automatically includes a Project Manager.'}</p></div><button value="cancel" class="aw-icon-btn">×</button></div><label>Project<select name="project_id" required>${state.projects.map(p=>`<option value="${esc(p.id)}" ${p.id===prefill.projectId?'selected':''}>${esc(p.name)}</option>`).join('')}</select></label><div class="aw-two">${roles.map((s,i)=>`<label>${esc(state.agents.find(item=>item.slug===s)?.name||s.replaceAll('_',' ').replaceAll('-',' '))}<input type="number" name="${esc(s)}" min="0" max="100" value="${prefill.roleSlug?s===prefill.roleSlug?1:0:i<2?1:0}" /></label>`).join('')}</div><div class="aw-dialog-actions"><button value="cancel" class="aw-btn">Cancel</button><button type="submit" class="aw-btn primary">${prefill.roleSlug?'Add replacement worker':'Deploy Team'}</button></div>`;form.onsubmit=async e=>{e.preventDefault();const fd=new FormData(form),requirements={};roles.forEach(s=>{const n=Number(fd.get(s)||0);if(n>0)requirements[s]=n});const requested=Object.values(requirements).reduce((sum,count)=>sum+count,0),projectId=String(fd.get('project_id')||'');const action=prefill.roleSlug?`Replace the stopped worker by adding ${requested} new idle ${String(prefill.roleSlug).replaceAll('-',' ')} specialist${requested===1?'':'s'}`:requested?`Add ${requested} new idle specialist${requested===1?'':'s'}`:'Ensure the Project Manager anchor exists';if(!window.confirm(`${action} for ${projectName(projectId)}? This does not start Work.`))return;const submit=e.submitter||form.querySelector('[type=submit]');if(submit)submit.disabled=true;try{await api(`/projects/${encodeURIComponent(projectId)}/team`,{method:'POST',body:JSON.stringify({requirements})});dialog.close();toast(prefill.roleSlug?'Replacement worker added':'Project agent team deployed');await loadCatalog();if(state.selected)await selectAgent(state.selected,state.tab)}catch(err){toast(err.message,true)}finally{if(submit)submit.disabled=false}};if(prefill.projectId)form.elements.project_id.value=prefill.projectId;dialog.showModal()}
  async function openVersionDialog(){
    const dialog=$('#versionDialog'),form=$('#versionForm'),versions=state.detail.versions||[],parent=preferred(state.detail)||versions[0];
    if(!state.skillPackages.length){
      try{
        const response=await fetch('/iphone/api/owner/intelligence-lab/skills',{credentials:'same-origin',headers:{Accept:'application/json'}});
        if(!response.ok)throw new Error(response.status===404?'Skills Lab is disabled for this runtime.':`Skills Lab request failed (${response.status}).`);
        state.skillPackages=(await response.json()).packages||[];
      }catch(error){toast(`Skills Lab packages could not be loaded: ${error.message||'request failed'}`,true);return;}
    }
    const packages=state.skillPackages,assigned=new Set(parent?.skill_package_ids||[]);form.innerHTML=`<div class="aw-dialog-head"><div><h2>Create Agent Version</h2><p>New versions start as candidates and require qualification.</p></div><button value="cancel" class="aw-icon-btn">×</button></div><div class="aw-two"><label>Version<input name="version" required placeholder="1.1" /></label><label>Parent<select name="parent_version_id" required>${versions.map(v=>`<option value="${esc(v.id)}" ${v.id===parent?.id?'selected':''}>v${esc(v.version)} · ${esc(v.state)}</option>`).join('')}</select></label></div><label>Instructions<textarea name="instructions" maxlength="32000">${esc(parent?.instructions||'')}</textarea></label><div class="aw-two"><label>Capabilities<input name="capabilities" value="${esc((parent?.capabilities||[]).join(', '))}" /></label><label>Tools<input name="tools" value="${esc((parent?.tools||[]).join(', '))}" /></label></div><label>Verified Intelligence Lab packages<select name="skill_package_ids" multiple size="${Math.max(2,Math.min(6,packages.length||2))}" ${packages.length?'':'disabled'}>${packages.map(item=>`<option value="${esc(item.id)}" ${assigned.has(item.id)?'selected':''}>${esc(item.blueprint?.name||item.id)}</option>`).join('')}</select><small>${packages.length?'Choose zero or more qualified declarative packages.':'No packages available. Enable the local Skills Lab and qualify a package first.'}</small></label><div class="aw-dialog-actions"><button value="cancel" class="aw-btn">Cancel</button><button type="submit" class="aw-btn primary">Create Candidate</button></div>`;form.onsubmit=async e=>{e.preventDefault();const submit=e.submitter||form.querySelector('[type="submit"]');if(submit?.disabled)return;submit.disabled=true;const fd=new FormData(form),split=v=>String(v||'').split(',').map(x=>x.trim()).filter(Boolean),skill_package_ids=[...form.querySelector('[name="skill_package_ids"]').selectedOptions].map(option=>option.value);try{await api(`/${encodeURIComponent(state.detail.id)}/versions`,{method:'POST',body:JSON.stringify({version:fd.get('version'),parent_version_id:fd.get('parent_version_id'),instructions:fd.get('instructions')||'',capabilities:split(fd.get('capabilities')),tools:split(fd.get('tools')),skill_package_ids,model_policy:{routing:'auto',authority:false}})});dialog.close();toast('Candidate version created');await selectAgent(state.detail.id,'versions')}catch(err){toast(err.message,true);submit.disabled=false}};dialog.showModal()}

  function bindCreateAgent(){const dialog=$('#createAgentDialog'),form=$('#createAgentForm');$('#createAgentButton')?.addEventListener('click',()=>dialog.showModal());form?.addEventListener('submit',async e=>{e.preventDefault();const submit=e.submitter||form.querySelector('[type="submit"]');if(submit?.disabled)return;const fd=new FormData(form),split=v=>String(v||'').split(',').map(x=>x.trim()).filter(Boolean);if(submit)submit.disabled=true;try{const data=await api('',{method:'POST',body:JSON.stringify({name:fd.get('name'),role:fd.get('role'),description:fd.get('description')||'',instructions:fd.get('instructions')||'',capabilities:split(fd.get('capabilities')),tools:split(fd.get('tools')),model_policy:{routing:'auto',authority:false}})});dialog.close();form.reset();toast('Custom agent candidate created');await loadCatalog();if(data?.template?.id)await selectAgent(data.template.id,'overview')}catch(err){toast(err.message,true)}finally{if(submit)submit.disabled=false}})}
  function parseImportedAgent(raw){
    const isRecord=value=>Boolean(value)&&typeof value==='object'&&!Array.isArray(value);
    if(!isRecord(raw))throw new Error('Agent JSON must contain an object.');
    if(raw.template!==undefined&&!isRecord(raw.template))throw new Error('Agent template must be an object.');
    if(raw.version!==undefined&&!isRecord(raw.version))throw new Error('Agent version must be an object.');
    const template=raw.template||{},version=raw.version||{};
    const text=(value,label,max,required=false)=>{if(value===undefined||value===null)value='';if(typeof value!=='string')throw new Error(`${label} must be text.`);const result=value.trim();if(required&&!result)throw new Error(`${label} is required.`);if(result.length>max)throw new Error(`${label} must be ${max} characters or fewer.`);return result};
    const list=(value,label,max)=>{if(value===undefined||value===null)return[];if(!Array.isArray(value)||value.length>max)throw new Error(`${label} must be a list of at most ${max} items.`);const result=value.map((item,index)=>text(item,`${label} item ${index+1}`,200,true));return [...new Set(result)]};
    const name=text(raw.name??template.name,'Agent name',160,true),role=text(raw.role??template.role,'Agent role',100,true);
    const description=text(raw.description??template.description,'Agent description',4000),instructions=text(raw.instructions??version.instructions,'Agent instructions',32000);
    const capabilities=list(raw.capabilities??version.capabilities,'Capabilities',100),tools=list(raw.tools??version.tools,'Tools',100),skill_package_ids=list(raw.skill_package_ids??version.skill_package_ids,'Skill packages',50);
    const policySource=raw.model_policy??version.model_policy??{routing:'auto'};
    if(!isRecord(policySource))throw new Error('Model policy must be an object.');
    const model_policy={...policySource,authority:false,execution_authority:false,tool_authority:false,completion_authority:false};
    return{name,role,description,instructions,capabilities,tools,skill_package_ids,model_policy};
  }
  function bindImport(){const input=$('#importAgentFile');$('#importAgentButton')?.addEventListener('click',()=>input?.click());input?.addEventListener('change',async()=>{const file=input.files?.[0];if(!file)return;try{const raw=JSON.parse(await file.text());const payload=parseImportedAgent(raw);const data=await api('',{method:'POST',body:JSON.stringify(payload)});toast('Agent imported as governed candidate');await loadCatalog();if(data?.template?.id)await selectAgent(data.template.id,'overview')}catch(err){toast(`Import failed: ${err.message}`,true)}finally{input.value=''}})}
  function bindChrome(){
    const menuButton=$('#menuButton'),closeMenuButton=$('#closeMenuButton');const closeSidebar=()=>{document.body.classList.remove('sidebar-open');menuButton?.setAttribute('aria-expanded','false')};menuButton?.setAttribute('aria-expanded','false');menuButton?.addEventListener('click',()=>{const isOpen=document.body.classList.toggle('sidebar-open');menuButton.setAttribute('aria-expanded',String(isOpen))});closeMenuButton?.addEventListener('click',closeSidebar);$('.aw-sidebar')?.addEventListener('click',e=>{if(e.target.closest('a')&&matchMedia('(max-width:820px)').matches)closeSidebar()});
    $('[data-action="new-project"]')?.addEventListener('click',()=>location.href='/iphone/#projects');$('[data-action="settings"]')?.addEventListener('click',()=>location.href='/iphone/#settings');$('[data-action="notifications"]')?.addEventListener('click',()=>location.href='/iphone/#notifications');$('[data-action="owner-settings"]')?.addEventListener('click',()=>location.href='/iphone/#settings');$('#documentationButton')?.addEventListener('click',()=>location.href='/iphone/#knowledge');$('#deployTeamButton')?.addEventListener('click',()=>state.projects.length?openTeamDialog():toast('Create a Project first.',true));$('#marketplaceButton')?.addEventListener('click',()=>{state.catalog='templates';$$('#catalogTabs [data-filter]').forEach(x=>x.classList.toggle('active',x.dataset.filter==='templates'));renderAgentList();toast('Showing available agent templates')});
    ['agentSearch','globalSearch'].forEach(id=>$('#'+id)?.addEventListener('input',renderAgentList));['statusFilter','typeFilter','versionFilter','sortFilter'].forEach(id=>$('#'+id)?.addEventListener('change',renderAgentList));
    $$('#catalogTabs [data-filter]').forEach(btn=>btn.addEventListener('click',()=>{$$('#catalogTabs [data-filter]').forEach(x=>x.classList.remove('active'));btn.classList.add('active');state.catalog=btn.dataset.filter;renderAgentList()}));
    $$('[data-view]').forEach(btn=>btn.addEventListener('click',()=>{$$('[data-view]').forEach(x=>x.classList.remove('active'));btn.classList.add('active');state.view=btn.dataset.view;renderAgentList()}));
    $('[data-side-action="teams"]')?.addEventListener('click',e=>{e.preventDefault();if(state.projects.length)openTeamDialog();else toast('Create a Project first.',true)});
    window.addEventListener('keydown',e=>{if(e.key==='Escape')closeSidebar();if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();$('#globalSearch')?.focus()}})
  }
  async function loadProjects(){try{const data=await projectApi('');state.projects=data.projects||[];renderCounts()}catch{state.projects=[]}}
  async function loadCatalog(){const [summary,catalog]=await Promise.all([api('/summary'),api('')]);state.agents=catalog.agents||[];renderKpis(summary);renderCounts();renderAgentList()}
  async function initialLoad(){state.loading=true;$('#agentList').innerHTML='<div class="aw-loading">Loading workforce…</div>';try{await Promise.all([loadProjects(),loadCatalog()]);const requested=new URLSearchParams(location.search).get('agent');const agent=requested&&state.agents.find(a=>String(a.id)===requested);const coding=agent||state.agents.find(a=>a.role==='coding')||filteredAgents()[0];if(coding)await selectAgent(coding.id,'overview');else renderDetail()}catch(err){$('#agentList').innerHTML=`<div class="aw-error">${esc(err.message)}</div>`;$('#agentDetail').innerHTML=empty('Workforce unavailable',err.message);toast(err.message,true)}finally{state.loading=false}}
  document.addEventListener('DOMContentLoaded',()=>{bindChrome();bindCreateAgent();bindImport();initialLoad()});
})();
