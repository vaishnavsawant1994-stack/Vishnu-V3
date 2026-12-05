/* Read-only, authenticated Voice Lab projection for the PWA. */
(() => {
  const sections = ['Overview','Conversation','STT','TTS','Voice Profiles','Voice Intelligence','Multilingual','Realtime','Audio / Sensorium','Devices','Providers & Models','Telephony','Experiments','Benchmarks','Qualification','Release'];
  const groups = {
    Conversation:['conversation','authority'], STT:['speech-recognition'], TTS:['speech-synthesis'],
    'Voice Profiles':['identity','voice-conversion'], 'Voice Intelligence':['intelligence'],
    Multilingual:['language'], Realtime:['providers','conversation'],
    'Audio / Sensorium':['sensorium','content'], Devices:['devices','qualification'],
    'Providers & Models':['providers','governance','runtime'],
  };
  const state = { active:'Overview', overview:null, capabilities:[], evidence:[], error:'', simulationNotice:'' };
  let loadSequence = 0;
  const root = () => document.getElementById('moduleBody');
  const esc = value => window.escapeHtml(String(value ?? ''));

  function overviewMarkup() {
    const item = state.overview || {};
    const tiles = [
      ['Capabilities',item.capabilities],['Known gaps',item.known_gaps],
      ['Qualification required',item.qualification_required],['Evidence records',item.evidence_records],
      ['Experiments',item.experiments],['Lab adapters',item.registered_lab_adapters?.length || 0],
    ];
    return `<div class="vhl-grid">${tiles.map(([label,value])=>`<article class="vhl-stat"><strong>${esc(value ?? '—')}</strong><span>${esc(label)}</span></article>`).join('')}</div>
      <section class="vhl-card"><h2>Voice Lab sections</h2><div class="vhl-chips">${(item.sections||sections).map(section=>`<span>${esc(section)}</span>`).join('')}</div></section>
      <section class="vhl-card"><h2>Runtime boundary</h2><p>Voice Lab is isolated research and qualification. ${item.local_fixture_simulation_available?'Direct Home permits one text-fixture simulation that stores unqualified evidence only; this PWA does not process audio, call providers, change canonical voice behavior, approve releases, or start calls.':'This PWA view is read-only; it does not run providers, change canonical voice behavior, approve releases, or start calls.'}</p><p>${item.registered_lab_adapters?.length ? `${item.registered_lab_adapters.length} explicitly registered Lab adapter(s) are reported by this runtime.` : 'No Lab adapters are registered in this runtime.'}</p><p>Telephony providers: ${esc(item.registered_telephony_adapters?.length ? item.registered_telephony_adapters.join(', ') : 'none')}. Raw audio retained by the evidence store: no.</p></section>`;
  }

  function capabilityRows(items) {
    if (!items.length) return '<div class="vhl-empty">No capability entries are available for this section.</div>';
    return `<div class="vhl-list">${items.map(item=>`<article class="vhl-card"><div class="vhl-card-head"><div><span class="vhl-state ${esc(item.state)}">${esc(String(item.state||'unknown').replaceAll('_',' '))}</span><h3>${esc(item.title)}</h3><small>${esc(item.capability_id)} · ${esc(item.category)}</small></div></div>${item.qualification_notes?.length?`<ul>${item.qualification_notes.map(note=>`<li>${esc(note)}</li>`).join('')}</ul>`:'<p>No additional qualification note is recorded.</p>'}<small>Evidence sources: ${esc(item.evidence_paths?.join(', ') || 'not listed')}</small></article>`).join('')}</div>`;
  }

  function evidenceRows() {
    if (!state.evidence.length) return '<div class="vhl-empty">No saved Voice Lab evidence is available in this local data directory.</div>';
    return `<div class="vhl-list">${state.evidence.map(item=>`<article class="vhl-card"><div class="vhl-card-head"><div><span class="vhl-state ${esc(item.status)}">${esc(item.status)}</span><h3>${esc(item.provider)} · ${esc(item.model)}</h3><small>${esc(item.evidence_id)} · ${esc(item.created_at)}</small></div></div><p>${esc(item.device)} · ${esc(item.language)} · ${esc(item.route)}</p><div class="vhl-metrics">${Object.entries(item.metrics||{}).map(([key,value])=>`<span>${esc(key)}: <b>${esc(value)}</b></span>`).join('')||'<span>No metrics recorded</span>'}</div><small>${(item.gates||[]).filter(gate=>gate.status!=='pass').length} of ${(item.gates||[]).length} recorded gates are not passing.</small></article>`).join('')}</div>`;
  }

  function bodyMarkup() {
    if (state.error) return `<section class="vhl-card vhl-error" role="alert"><p>${esc(state.error)}</p><button type="button" data-vhl-retry>Retry</button></section>`;
    if (!state.overview) return '<div class="vhl-empty" role="status">Loading authorized Voice Lab records…</div>';
    if (state.active === 'Overview') return overviewMarkup();
    if (state.active === 'Experiments') return `${state.overview.local_fixture_simulation_available?`<section class="vhl-card"><h3>Local text fixture simulation</h3><p>This checks fixture and evidence storage only. It does not process audio, call a provider, measure recognition quality, qualify a device, or approve a release.</p><button type="button" data-vhl-simulate>Save simulation evidence</button>${state.simulationNotice?`<p role="status">${esc(state.simulationNotice)}</p>`:''}</section>`:''}${evidenceRows()}`;
    if (state.active === 'Benchmarks') return evidenceRows();
    if (state.active === 'Telephony') return `<section class="vhl-card"><h2>Governed telephony</h2><p>Calls and recording are default-off. The PWA does not start calls. A registered provider, explicit policy, destination review, owner approval and consent evidence are required in the desktop Voice Lab.</p><p>Registered providers: ${esc(state.overview.registered_telephony_adapters?.join(', ') || 'none')}</p></section>`;
    if (state.active === 'Qualification') {
      const required = new Set(state.capabilitiesData?.qualification_required_ids || []);
      const gaps = new Set(state.capabilitiesData?.gap_ids || []);
      return `<section class="vhl-card"><h2>Fail-closed qualification</h2><p>Missing or blocked evidence never becomes PASS. Simulator evidence is not physical acoustic qualification. Production voice remains unchanged by Voice Lab.</p><p>Qualification-required capabilities: ${esc([...required].join(', ') || 'none reported')}</p><p>Known gaps: ${esc([...gaps].join(', ') || 'none reported')}</p></section>${capabilityRows(state.capabilities.filter(item=>required.has(item.capability_id)||gaps.has(item.capability_id)))}`;
    }
    if (state.active === 'Release') return '<section class="vhl-card"><h2>Release authority boundary</h2><p>The web view cannot approve or promote a release. Desktop Voice Lab can prepare a candidate; promotion remains a separate, explicitly governed owner action. Voice Lab never changes production configuration or Git references.</p></section>';
    return capabilityRows(state.capabilities.filter(item=>(groups[state.active]||[]).includes(item.category)));
  }

  function render() {
    const node=root(); if(!node)return;
    const footnote=state.overview?.local_fixture_simulation_available?'Owner-only, authenticated PWA view. Direct Home offers a text-only fixture simulation that saves unqualified evidence; it does not execute speech, provider, telephony, or release actions.':'Owner-only, authenticated, read-only PWA projection. Experiment execution and release approval remain unavailable here.';
    node.innerHTML=`<section class="vhl-page"><header class="vhl-header"><div><span>VISHNU · QUALIFICATION LAB</span><h1>Voice Lab</h1><p>Isolated voice research, capability inventory and evidence review.</p></div><button type="button" data-vhl-refresh>Refresh</button></header><nav class="vhl-tabs" aria-label="Voice Lab sections">${sections.map(section=>`<button type="button" data-vhl-section="${esc(section)}" aria-current="${state.active===section?'page':'false'}">${esc(section)}</button>`).join('')}</nav><div class="vhl-content"><h2>${esc(state.active)}</h2>${bodyMarkup()}</div><p class="vhl-footnote">${footnote}</p></section>`;
    node.querySelectorAll('[data-vhl-section]').forEach(button=>button.onclick=()=>{state.active=button.dataset.vhlSection;render()});
    node.querySelector('[data-vhl-refresh]')?.addEventListener('click',load);
    node.querySelector('[data-vhl-retry]')?.addEventListener('click',load);
    node.querySelector('[data-vhl-simulate]')?.addEventListener('click',async event=>{
      event.currentTarget.disabled=true;state.simulationNotice='Saving text-only evidence…';render();
      try { const result=await window.api('/owner/voice-lab/experiments/simulate-fixtures',{method:'POST',body:JSON.stringify({fixture_ids:['clean-short','noise-metadata']})}); state.simulationNotice=`Saved ${result.evidence_id}. Status: not qualified; this was a text-only simulation.`; await load();state.active='Experiments'; }
      catch(error){state.simulationNotice=error?.message||'Simulation could not be saved.';}
      render();
    });
  }

  async function load() {
    const sequence = ++loadSequence;
    state.error='';state.overview=null;render();
    try {
      const [overview,capabilities,evidence]=await Promise.all([
        window.api('/owner/voice-lab/overview'),window.api('/owner/voice-lab/capabilities'),window.api('/owner/voice-lab/evidence?limit=100'),
      ]);
      if (sequence !== loadSequence) return;
      state.overview=overview;state.capabilitiesData=capabilities;state.capabilities=capabilities.items||[];state.evidence=evidence.items||[];
    } catch(error) {
      if (sequence !== loadSequence) return;
      state.error=error?.status===401?'Sign in with a trusted owner device to view Voice Lab.':error?.status===403?'This device is not permitted to view Voice Lab.':error?.message||'Voice Lab data is unavailable.';
    }
    render();
  }

  const priorLoadLabs=window.loadLabs;
  if(typeof priorLoadLabs==='function') window.loadLabs=function(...args){
    const result=priorLoadLabs.apply(this,args);
    const advanced=document.querySelector('#moduleBody [aria-labelledby="labAdvancedHeading"]');
    if(advanced&&!advanced.querySelector('[data-voice-lab-entry]')){
      advanced.insertAdjacentHTML('beforeend','<article class="data-card" data-voice-lab-entry><strong>Voice Lab</strong><p>Review the isolated voice capability inventory and saved qualification evidence. Provider execution and release approval remain separately governed.</p><div class="data-actions"><button type="button" data-open-voice-lab>Open Voice Lab</button></div></article>');
      advanced.querySelector('[data-open-voice-lab]')?.addEventListener('click',()=>window.openModule('voice-lab'));
    }
    return result;
  };

  const priorOpenModule=window.openModule;
  window.openModule=async function(name){
    const result=await priorOpenModule.call(this,name);
    if(name==='voice-lab'){
      document.body.classList.add('focused-module');
      document.getElementById('moduleTitle').textContent='Voice Lab';
      document.getElementById('moduleText').textContent='Read-only capability and qualification evidence from the isolated Voice Lab.';
      await load();
    }
    return result;
  };
  window.vishnuVoiceLab={load};
})();
