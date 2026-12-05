/* Unified owner Attention Center over canonical Work attention and notifications.
 * Work decisions stay with their authorities; notification reads use NotificationService.
 */
(()=>{
  if(window.__vishnuWorkAttentionCenter?.installed)return;
  const esc=value=>{const node=document.createElement('span');node.textContent=String(value??'');return node.innerHTML};
  const label=value=>String(value||'').replaceAll('_',' ').toLowerCase().replace(/\b\w/g,c=>c.toUpperCase());
  const FILTERS={
    all:{label:'All',kinds:null},
    approvals:{label:'Approvals',kinds:new Set(['approval_required','owner_decision_required','reauthentication_required'])},
    recovery:{label:'Recovery',kinds:new Set(['recovery_required','uncertain_effect'])},
    blocked:{label:'Blocked',kinds:new Set(['blocked','capability_unavailable'])},
    verification:{label:'Verification',kinds:new Set(['verification_failed','retest_required'])},
    review:{label:'Review',kinds:new Set(['review_failed','replan_required'])},
    claims:{label:'Claims',kinds:new Set(['claim_unsupported'])},
    notifications:{label:'Notifications',kinds:new Set(['notification'])},
    health:{label:'Devices & Providers',kinds:new Set(['device_health','provider_health','integration_health','runtime_health'])},
  };
  const FAILED_HEALTH_STATES=new Set(['unavailable','degraded','error','failed','timeout','authentication_failed','invalid_credentials','expired','revoked','insufficient_scope','disconnected']);
  let shell=null,currentFilter='all',snapshot={authority:'combined_owner_view',items:[],counts:{}},requestSeq=0,lastFocus=null,coverageNotice='',workNextOffset=null,notificationNextOffset=null,notificationPageLoading=false;

  function injectStyles(){
    if(document.getElementById('workAttentionCenterStyles'))return;
    const style=document.createElement('style');style.id='workAttentionCenterStyles';style.textContent=`
      .wac-shell{position:fixed;inset:0;z-index:1850;display:grid;place-items:center;padding:clamp(14px,3vw,34px);background:rgba(2,7,13,.66);backdrop-filter:blur(8px)}.wac-shell[hidden]{display:none}
      .wac-panel{width:min(1040px,96vw);max-height:min(860px,92dvh);display:flex;flex-direction:column;overflow:hidden;border:1px solid rgba(131,165,218,.2);border-radius:22px;background:rgba(6,13,23,.98);box-shadow:0 36px 110px rgba(0,0,0,.52)}
      .wac-head{display:flex;align-items:flex-start;justify-content:space-between;gap:18px;padding:20px 22px 14px;border-bottom:1px solid rgba(131,165,218,.12)}.wac-head h2{margin:0;font-size:1.24rem}.wac-head p{margin:5px 0 0;color:#8b9cb1;font-size:.76rem;line-height:1.45}.wac-close{width:38px;height:38px;border-radius:12px;border:1px solid rgba(130,164,216,.15);background:rgba(18,30,48,.7);color:#e8f1fd;font-size:1.2rem}
      .wac-toolbar{display:flex;gap:7px;flex-wrap:wrap;padding:12px 22px;border-bottom:1px solid rgba(131,165,218,.1)}.wac-filter{border:1px solid rgba(130,164,216,.14);background:rgba(16,28,45,.55);color:#9daec1;border-radius:999px;padding:7px 10px;font-size:.69rem}.wac-filter[aria-pressed=true]{color:#eaf4ff;border-color:rgba(91,181,255,.45);background:rgba(29,66,101,.55)}.wac-filter b{margin-left:5px;color:#7dc8ff;font-weight:600}.wac-coverage{margin:0;padding:8px 22px;color:#8294aa;font-size:.68rem}.wac-coverage:empty{display:none}.wac-more-wrap{display:flex;justify-content:center;padding:14px}.wac-more{border:1px solid rgba(89,180,255,.28);background:rgba(30,69,106,.52);color:#dff2ff;border-radius:11px;padding:10px 16px;cursor:pointer}.wac-more:disabled{opacity:.7;cursor:wait}
      .wac-scroll{overflow:auto;padding:15px 22px 30px}.wac-list{display:grid;gap:10px}.wac-card{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:9px 14px;padding:14px;border:1px solid rgba(130,164,216,.13);border-radius:16px;background:rgba(10,19,32,.66)}.wac-card-head{min-width:0}.wac-card h3{margin:0;font-size:.86rem}.wac-project{margin-top:4px;color:#8294aa;font-size:.68rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.wac-severity{align-self:start;border:1px solid rgba(130,164,216,.16);border-radius:999px;padding:5px 8px;font-size:.63rem;color:#a5b5c8}.wac-severity.critical,.wac-severity.urgent{color:#ff9caf;border-color:rgba(255,113,141,.28)}.wac-severity.attention{color:#ffd07b}.wac-reason{grid-column:1/-1;margin:0;color:#b1bfd0;font-size:.74rem;line-height:1.5}.wac-meta{grid-column:1/-1;display:flex;gap:7px;flex-wrap:wrap}.wac-meta span{font-size:.63rem;color:#7f90a6;border:1px solid rgba(130,164,216,.1);border-radius:999px;padding:4px 7px}.wac-action{grid-column:1/-1;display:flex;justify-content:space-between;align-items:center;gap:12px;margin-top:2px;padding-top:10px;border-top:1px solid rgba(130,164,216,.09)}.wac-action small{color:#75879f;font-size:.64rem;line-height:1.4}.wac-action button{border:1px solid rgba(89,180,255,.28);background:rgba(30,69,106,.52);color:#dff2ff;border-radius:11px;padding:8px 10px;font-size:.69rem;white-space:nowrap}.wac-empty,.wac-loading,.wac-error{text-align:center;padding:44px 20px;color:#8798ad}.wac-error{color:#ffc0cc}.wac-open-button{border:1px solid rgba(105,184,255,.25);background:rgba(24,54,83,.5);color:#a8d9ff;border-radius:999px;padding:6px 9px;font-size:.67rem;cursor:pointer}
      body.wac-open{overflow:hidden}
      @media(max-width:760px){.wac-shell{display:block;padding:0;background:#06101b;backdrop-filter:none}.wac-panel{width:100%;height:100dvh;max-height:none;border:0;border-radius:0;box-shadow:none}.wac-head{padding:16px 15px 12px}.wac-toolbar{padding:10px 14px;flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none}.wac-scroll{padding:12px 14px 28px}.wac-card{grid-template-columns:minmax(0,1fr)}.wac-severity{justify-self:start}.wac-action{display:grid}.wac-action button{min-height:42px;width:100%}}
    `;document.head.append(style);
  }
  const countsByFilter=()=>{const items=snapshot.items||[];return Object.fromEntries(Object.entries(FILTERS).map(([key,filter])=>[key,filter.kinds?items.filter(item=>filter.kinds.has(String(item.kind||''))).length:items.length]))};
  function filtered(){const f=FILTERS[currentFilter]||FILTERS.all;return f.kinds?(snapshot.items||[]).filter(item=>f.kinds.has(String(item.kind||''))):snapshot.items||[]}
  function projectNotifications(rows){return (Array.isArray(rows)?rows:[]).filter(item=>!item.read_at||item.pinned_at).map(item=>({
    id:'notification:'+String(item.id),notification_id:String(item.id),kind:'notification',
    severity:['critical','urgent'].includes(String(item.priority||'').toLowerCase())?'urgent':String(item.priority||'').toLowerCase()==='high'?'attention':'info',
    title:item.title||'Notification',summary:item.category||'Notification',
    reason:item.body||'A notification needs your attention.',authority:item.source_authority||'notification_service',
    action_type:'open_notification',deep_link:'/iphone/#notifications/'+encodeURIComponent(String(item.id)),
    created_at:item.created_at,updated_at:item.created_at,read_at:item.read_at,category:item.category,
    project_id:item.project_id||'',work_order_title:item.source_type||'',requires_owner_action:!item.read_at,
  }))}
  function timeLabel(value){if(!value)return 'Time unavailable';const when=typeof value==='number'?new Date(value*1000):new Date(value);if(Number.isNaN(when.getTime()))return String(value);const delta=Date.now()-when.getTime(),mins=Math.max(0,Math.floor(delta/60000));if(mins<1)return 'Just now';if(mins<60)return `${mins}m ago`;const hours=Math.floor(mins/60);if(hours<24)return `${hours}h ago`;return `${Math.floor(hours/24)}d ago`}
  function actionLabel(item){const map={review_approval:'Review approval',reconcile_recovery:'Review recovery',inspect_evidence:'Inspect evidence',inspect_plan:'Inspect plan',inspect_work:'Inspect WorkOrder',open_notification:'Open notification',open_health:'Review status'};return map[item.action_type]||'Open safe next action'}
  function safeDeepLink(value){if(!value)return '';try{const url=new URL(String(value),location.origin);if(url.origin!==location.origin||!(url.pathname==='/iphone/'||url.pathname.startsWith('/iphone/')))return '';return url.pathname+url.search+url.hash}catch{return ''}}
  function projectHealth(system,devices){
    const items=[],model=system?.model||{};
    for(const provider of (Array.isArray(model.providers)?model.providers:[]).slice(0,50)){
      const state=String(provider?.health?.state||'unknown').toLowerCase();if(!provider?.configured||!FAILED_HEALTH_STATES.has(state))continue;
      const name=String(provider.id||'AI provider').slice(0,120);
      items.push({id:`provider-health:${name}`,kind:'provider_health',severity:['unavailable','failed','authentication_failed','invalid_credentials'].includes(state)?'urgent':'attention',title:'Configured AI provider needs attention',summary:name,category:'AI provider',reason:`Vishnu reports this configured provider as ${label(state)}. Review the provider status and connection settings.`,authority:'system_status_projection',action_type:'open_health',deep_link:'/iphone/#settings/models',updated_at:provider.health?.checked_at||null});
    }
    for(const integration of (Array.isArray(system?.integrations)?system.integrations:[]).slice(0,100)){
      const state=String(integration?.state||'unknown').toLowerCase();if(!integration?.configured||integration?.healthy===true||state==='healthy'||!FAILED_HEALTH_STATES.has(state)&&integration?.healthy!==false)continue;
      const name=String(integration.name||integration.id||'Connected service').slice(0,120),detail=FAILED_HEALTH_STATES.has(state)?state:'unhealthy';
      items.push({id:`integration-health:${String(integration.id||name).slice(0,120)}`,kind:'integration_health',severity:['expired','revoked','insufficient_scope','authentication_failed'].includes(state)?'urgent':'attention',title:'Connected service needs attention',summary:name,category:'Integration',reason:`Vishnu reports this configured service as ${label(detail)}. Review its connection and permissions.`,authority:'system_status_projection',action_type:'open_health',deep_link:'/iphone/#tools',updated_at:integration.updated_at||null});
    }
    for(const device of (Array.isArray(devices)?devices:[]).slice(0,200)){
      const trust=String(device?.trust_state||'').toLowerCase(),presence=String(device?.presence_state||'').toLowerCase();if(trust==='revoked')items.push({id:`device-health:${String(device.device_id||'').slice(0,200)}`,kind:'device_health',severity:'attention',title:'Trusted device was revoked',summary:String(device.display_name||'Device').slice(0,120),category:'Device',reason:'This device is no longer trusted. Review the device list if the revocation was unexpected.',authority:'device_registry',action_type:'open_health',deep_link:'/iphone/#settings/devices',updated_at:device.last_seen_at||null});else if(trust==='trusted'&&presence==='unknown')items.push({id:`device-health:${String(device.device_id||'').slice(0,200)}`,kind:'device_health',severity:'info',title:'Device has no live connection',summary:String(device.display_name||'Device').slice(0,120),category:'Device',reason:`No live connection is currently reported for this trusted ${String(device.platform||'device').slice(0,80)}. This does not change its trust or permissions.`,authority:'device_presence_projection',action_type:'open_health',deep_link:'/iphone/#settings/devices',updated_at:device.last_seen_at||null});
    }
    if(system?.emergency_stop===true)items.push({id:'runtime-health:emergency-stop',kind:'runtime_health',severity:'urgent',title:'Emergency Stop is active',summary:'Tool and autonomy execution is stopped',category:'Runtime',reason:'The canonical tool registry reports Emergency Stop active. Review the system and security status before changing this state.',authority:'tool_registry',action_type:'open_health',deep_link:'/iphone/#settings/security'});
    return items;
  }
  function ensureShell(){
    if(shell?.isConnected)return shell;
    shell=document.createElement('div');shell.className='wac-shell';shell.hidden=true;shell.innerHTML='<section class="wac-panel" role="dialog" aria-modal="true" aria-labelledby="wacTitle"><header class="wac-head"><div><h2 id="wacTitle">Attention Center</h2><p>One owner queue for approvals, recovery, blockers, verification, review, claims, notifications, devices and providers. Decisions stay with their existing authorities.</p></div><button type="button" class="wac-close" aria-label="Close Attention Center">×</button></header><div class="wac-toolbar" role="group" aria-label="Attention filters"></div><p class="wac-coverage" role="status" aria-live="polite"></p><div class="wac-scroll"><div class="wac-loading">Loading canonical owner attention…</div></div></section>';
    document.body.append(shell);shell.querySelector('.wac-close').addEventListener('click',close);shell.addEventListener('click',event=>{if(event.target===shell)close()});return shell;
  }
  function render(){
    const root=ensureShell(),counts=countsByFilter();root.querySelector('.wac-toolbar').innerHTML=Object.entries(FILTERS).map(([key,f])=>`<button type="button" class="wac-filter" data-wac-filter="${key}" aria-pressed="${currentFilter===key?'true':'false'}">${esc(f.label)} <b>${counts[key]}</b></button>`).join('');
    root.querySelectorAll('[data-wac-filter]').forEach(button=>button.addEventListener('click',()=>{currentFilter=button.dataset.wacFilter;render()}));
    root.querySelector('.wac-coverage').textContent=coverageNotice;const items=filtered(),host=root.querySelector('.wac-scroll');
    const workFilter=['all','approvals','recovery','blocked','verification','review','claims'].includes(currentFilter),canLoadMore=workFilter&&workNextOffset!==null||['all','notifications'].includes(currentFilter)&&notificationNextOffset!==null;
    if(!items.length&&!canLoadMore){host.innerHTML='<div class="wac-empty">No attention items in this filter.</div>';return}
    host.innerHTML=`${items.length?`<div class="wac-list">${items.map(item=>`<article class="wac-card" data-attention-id="${esc(item.id)}"><div class="wac-card-head"><h3>${esc(item.title||label(item.kind))}</h3><div class="wac-project">${esc(item.project_name||item.category||'Project')} · ${esc(item.work_order_title||item.summary||'Work')}</div></div><span class="wac-severity ${esc(String(item.severity||'info').toLowerCase())}">${esc(label(item.severity||'info'))}</span><p class="wac-reason">${esc(item.reason||item.summary||'This governed work needs owner attention.')}</p><div class="wac-meta"><span>Authority · ${esc(label(item.authority||'unknown'))}</span><span>${esc(timeLabel(item.updated_at||item.created_at))}</span>${item.kind==='notification'?`<span>${item.read_at?'Read':'Unread'} notification</span>`:''}${item.expected_effect?`<span>Effect · ${esc(item.expected_effect)}</span>`:''}${item.requires_reauthentication?'<span>Fresh authentication required</span>':''}</div><div class="wac-action"><small>${item.kind==='notification'?'Notification state is saved by the trusted-device notification service.':`Safe next action follows the existing ${esc(label(item.authority||'governed'))} authority. This screen never approves, retries or reconciles work itself.`}</small><span><button type="button" data-wac-action="${esc(item.id)}">${esc(actionLabel(item))} →</button>${item.kind==='notification'&&!item.read_at?` <button type="button" data-wac-mark-read="${esc(item.notification_id)}">Mark as read</button>`:''}</span></div></article>`).join('')}</div>`:canLoadMore?'<div class="wac-empty">No attention items on this page yet.</div>':''}${canLoadMore?`<div class="wac-more-wrap"><button type="button" class="wac-more" data-wac-load-more ${notificationPageLoading?'disabled':''}>${notificationPageLoading?'Loading attention…':'Load more attention'}</button></div>`:''}`;
    host.querySelectorAll('[data-wac-action]').forEach(button=>button.addEventListener('click',()=>{const item=(snapshot.items||[]).find(row=>String(row.id)===button.dataset.wacAction);if(!item)return;close();const target=safeDeepLink(item.deep_link);if(target){location.assign(target);return}if(item.project_id&&typeof openProject==='function'){openProject(item.project_id,'live');return}location.assign('/iphone/')}));
    host.querySelectorAll('[data-wac-mark-read]').forEach(button=>button.addEventListener('click',()=>markNotificationRead(button)));
    host.querySelector('[data-wac-load-more]')?.addEventListener('click',loadMoreAttention);
  }
  async function load(){
    const seq=++requestSeq;
    const [workResult,notificationsResult,systemResult,devicesResult]=await Promise.allSettled([
      fetch('/iphone/api/work/attention?limit=200',{credentials:'same-origin'}),
      fetch('/iphone/api/notifications-center?limit=80',{credentials:'same-origin'}),
      fetch('/iphone/api/system/status',{credentials:'same-origin'}),
      fetch('/iphone/api/devices-presence',{credentials:'same-origin'}),
    ]);
    if(workResult.status!=='fulfilled')throw workResult.reason;
    const response=workResult.value;
    if(!response.ok)throw new Error(`Attention Center read failed (${response.status})`);
    const data=await response.json();
    if(seq!==requestSeq)return;
    if(data?.authority!=='read_only_projection')throw new Error('Unexpected Attention Center authority');
    workNextOffset=Number.isInteger(data.next_offset)?data.next_offset:null;
    let notificationItems=[],notificationCoverage='available',notificationNotice='';
    if(notificationsResult.status==='fulfilled'&&notificationsResult.value.ok){
      try{
        const inbox=await notificationsResult.value.json();
        notificationItems=projectNotifications(inbox.notifications);
        notificationNextOffset=Number.isInteger(inbox.next_offset)?inbox.next_offset:null;
        const coverage=Object.values(inbox.coverage||{});
        notificationCoverage=inbox.count_is_lower_bound||coverage.some(value=>value!=='available')?'partial':'available';
        notificationNotice=[notificationNextOffset!==null?'More notifications are available.':'',notificationCoverage!=='available'?'Notification coverage is partial; use Notifications & Alerts to inspect the complete inbox.':''].filter(Boolean).join(' ');
      }catch{notificationNextOffset=null;notificationCoverage='unavailable';notificationNotice='Notifications are unavailable; showing the other current attention sources.'}
    }else{notificationNextOffset=null;notificationCoverage='unavailable';notificationNotice='Notifications are unavailable; showing the other current attention sources.'}
    let system=null,devices=[],providerCoverage='available',deviceCoverage='available';
    if(systemResult.status==='fulfilled'&&systemResult.value.ok){try{system=await systemResult.value.json()}catch{providerCoverage='unavailable'}}else providerCoverage='unavailable';
    if(devicesResult.status==='fulfilled'&&devicesResult.value.ok){try{const result=await devicesResult.value.json();devices=Array.isArray(result?.devices)?result.devices:[]}catch{deviceCoverage='unavailable'}}else deviceCoverage='unavailable';
    const healthItems=projectHealth(system,devices),notices=[notificationNotice];
    if(workNextOffset!==null)notices.push('More Work attention is available.');
    if(data.count_is_lower_bound)notices.push('The Work attention source reached its configured limit; its displayed total is a lower bound.');
    if(providerCoverage!=='available'||deviceCoverage!=='available')notices.push('Device/provider health coverage is partial; some current status sources could not be read.');
    coverageNotice=notices.filter(Boolean).join(' ');
    snapshot={...data,authority:'combined_owner_view',work_attention_authority:data.authority,notification_authority:'notification_service',next_offset:workNextOffset,notification_next_offset:notificationNextOffset,items:[...(data.items||[]),...notificationItems,...healthItems],coverage:{...(data.coverage||{}),notifications:notificationCoverage,providers:providerCoverage,devices:deviceCoverage,work:data.count_is_lower_bound?'partial':'available'}};
    window.__vishnuWorkAttentionCenter.snapshot=snapshot;render();
  }
  async function loadMoreAttention(){
    if(notificationPageLoading||workNextOffset===null&&notificationNextOffset===null)return;
    const workOffset=workNextOffset,notificationOffset=notificationNextOffset,seq=requestSeq;notificationPageLoading=true;render();
    try{
      const pages=await Promise.allSettled([
        workOffset===null?Promise.resolve(null):fetch('/iphone/api/work/attention?limit=200&offset='+encodeURIComponent(String(workOffset)),{credentials:'same-origin'}),
        notificationOffset===null?Promise.resolve(null):fetch('/iphone/api/notifications-center?limit=80&offset='+encodeURIComponent(String(notificationOffset)),{credentials:'same-origin'}),
      ]);
      if(seq!==requestSeq)return;
      let notices=coverageNotice.split(/(?<=\.)\s+/).filter(Boolean);
      if(workOffset!==null){
        const result=pages[0];
        if(result.status==='fulfilled'&&result.value?.ok){
          const page=await result.value.json();if(page?.authority!=='read_only_projection'||!Array.isArray(page.items))throw new Error('The Work attention service returned an invalid page.');
          const healthKinds=new Set(['device_health','provider_health','integration_health','runtime_health']);
          const current=(snapshot.items||[]).filter(item=>item.kind==='notification'||healthKinds.has(item.kind));
          const workItems=(snapshot.items||[]).filter(item=>item.kind!=='notification'&&!healthKinds.has(item.kind));
          const byId=new Map(workItems.map(item=>[item.id,item]));for(const item of page.items)byId.set(item.id,item);
          workNextOffset=Number.isInteger(page.next_offset)?page.next_offset:null;
          snapshot={...snapshot,...page,authority:'combined_owner_view',work_attention_authority:page.authority,next_offset:workNextOffset,items:[...byId.values(),...current],coverage:{...(snapshot.coverage||{}),work:page.count_is_lower_bound?'partial':'available'}};
          if(workNextOffset===null)notices=notices.filter(notice=>notice!=='More Work attention is available.');
          if(page.count_is_lower_bound&&!notices.some(notice=>notice.startsWith('The Work attention source reached')))notices.push('The Work attention source reached its configured limit; its displayed total is a lower bound.');
        }else notices.push(`More Work attention could not be loaded${result.status==='fulfilled'?` (${result.value?.status||'unavailable'})`:''}.`);
      }
      if(notificationOffset!==null){
        const result=pages[1];
        if(result.status==='fulfilled'&&result.value?.ok){
          const inbox=await result.value.json();if(!Array.isArray(inbox.notifications))throw new Error('The notification service returned an invalid page.');
          const oldItems=(snapshot.items||[]).filter(item=>item.kind==='notification'),otherItems=(snapshot.items||[]).filter(item=>item.kind!=='notification');
          const byId=new Map(oldItems.map(item=>[item.id,item]));for(const item of projectNotifications(inbox.notifications))byId.set(item.id,item);
          notificationNextOffset=Number.isInteger(inbox.next_offset)?inbox.next_offset:null;
          const incomplete=inbox.count_is_lower_bound||Object.values(inbox.coverage||{}).some(value=>value!=='available');
          snapshot={...snapshot,notification_next_offset:notificationNextOffset,items:[...otherItems,...byId.values()],coverage:{...(snapshot.coverage||{}),notifications:incomplete?'partial':'available'}};
          if(notificationNextOffset===null)notices=notices.filter(notice=>notice!=='More notifications are available.');
        }else notices.push(`More notifications could not be loaded${result.status==='fulfilled'?` (${result.value?.status||'unavailable'})`:''}.`);
      }
      coverageNotice=notices.join(' ');
    }catch(error){coverageNotice=[coverageNotice,error.message||'Could not load more attention.'].filter(Boolean).join(' ')}
    finally{notificationPageLoading=false;if(seq===requestSeq){window.__vishnuWorkAttentionCenter.snapshot=snapshot;render()}}
  }
  async function markNotificationRead(button){
    const id=button.dataset.wacMarkRead;if(!id)return;button.disabled=true;
    try{const response=await fetch('/iphone/api/notifications-center/'+encodeURIComponent(id)+'/read',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:'{}'});if(!response.ok)throw new Error(`Mark as read failed (${response.status})`);await load()}
    catch(error){button.disabled=false;coverageNotice=error.message||'Could not update notification state.';render()}
  }
  async function open(filter='all'){currentFilter=FILTERS[filter]?filter:'all';lastFocus=document.activeElement;const root=ensureShell();root.hidden=false;document.body.classList.add('wac-open');root.querySelector('.wac-scroll').innerHTML='<div class="wac-loading">Loading canonical owner attention…</div>';root.querySelector('.wac-close').focus();try{await load()}catch(error){root.querySelector('.wac-scroll').innerHTML=`<div class="wac-error">${esc(error.message||'Attention Center could not be loaded.')}</div>`}}
  function close(){if(!shell)return;shell.hidden=true;document.body.classList.remove('wac-open');lastFocus?.focus?.()}
  function injectEntryPoints(){
    const projects=document.getElementById('homeProjectsSection'),homeHead=projects?.querySelector('.v-recent-head');if(homeHead&&!homeHead.querySelector('[data-open-work-attention]')){const button=document.createElement('button');button.type='button';button.className='wac-open-button';button.dataset.openWorkAttention='all';button.textContent='Attention Center';homeHead.append(button)}
    const pulse=document.getElementById('globalWorkPulse');if(pulse&&!pulse.querySelector('[data-open-work-attention]')){const head=pulse.querySelector('.gwa-head');if(head){const button=document.createElement('button');button.type='button';button.className='wac-open-button';button.dataset.openWorkAttention='all';button.textContent='Attention Center';head.append(button)}}
    const today=document.getElementById('globalWorkTodaySection');if(today&&!today.querySelector('[data-open-work-attention]')){const head=today.querySelector('.today-section-head');if(head){const button=document.createElement('button');button.type='button';button.className='wac-open-button';button.dataset.openWorkAttention='all';button.textContent='Open Attention';head.append(button)}}
  }
  document.addEventListener('click',event=>{const trigger=event.target.closest?.('[data-open-work-attention]');if(trigger){event.preventDefault();open(trigger.dataset.openWorkAttention||'all')}});
  document.addEventListener('keydown',event=>{if(event.key==='Escape'&&shell&&!shell.hidden){event.preventDefault();close()}});
  const observer=new MutationObserver(()=>queueMicrotask(injectEntryPoints));observer.observe(document.body,{childList:true,subtree:true});
  injectStyles();queueMicrotask(injectEntryPoints);window.__vishnuWorkAttentionCenter={installed:true,authority:'combined_owner_view',open,close,get snapshot(){return snapshot}};
})();
