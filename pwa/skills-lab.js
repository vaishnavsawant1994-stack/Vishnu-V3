/* Direct Home, declarative Intelligence Lab skill workspace. */
(() => {
  const state = { data: null, error: '', selected: [], manualSelected: [] };
  let loadSequence = 0;
  const esc = value => window.escapeHtml(String(value ?? ''));
  const root = () => document.getElementById('moduleBody');
  const sampleInputs = schema => Object.fromEntries(Object.entries(schema||{}).map(([key,type])=>[key,type==='number'||type==='integer'?0:type==='boolean'?false:type==='object'?{}:type==='array'?[]:'']));
  function actionPickerMarkup(actions, legend, dataAttribute, ariaSuffix = '', selected = new Set()) {
    const items = actions.map(action =>
      '<label class="sl-check"><input type="checkbox" value="' + esc(action) +
      '" aria-label="Allow ' + esc(action) + esc(ariaSuffix) + '" ' + dataAttribute +
      (selected.has(action) ? ' checked' : '') + '><span>' + esc(action) + '</span></label>'
    ).join('');
    return '<fieldset class="sl-action-picker"><legend>' + esc(legend) +
      '</legend><label class="sl-action-search"><span>Filter actions</span><input type="search" data-sl-action-search aria-label="' +
      esc(legend) + ' action search" placeholder="Search registered actions" autocomplete="off"></label>' +
      '<p class="sl-action-count" data-sl-action-count role="status" aria-live="polite">' + actions.length +
      ' actions available</p><div class="sl-action-grid">' + (items || '<p>No registered actions are available.</p>') +
      '</div><p class="sl-action-empty" data-sl-action-empty hidden>No registered actions match this search.</p></fieldset>';
  }

  function renderDraft(item, data) {
    const selected = new Set((item.steps||[]).map(step=>step.action));
    const schema = JSON.stringify(item.input_schema||{},null,2);
    const steps = JSON.stringify(item.steps||[],null,2);
    return `<article class="sl-card"><span class="sl-badge">Draft · not qualified · v${esc(item.version||1)}</span>${item.revision_of?`<p class="sl-note">Revision of ${esc(item.revision_of)}; the source and any qualified evidence remain unchanged.</p>`:''}<h3>${esc(item.name)}</h3><p>${esc(item.description)}</p><small>${(item.steps||[]).length} steps · ${esc(item.id)}</small><details><summary>Review steps</summary><ol>${(item.steps||[]).map(step=>`<li><b>${esc(step.action)}</b> — ${esc(step.rationale)}<pre>${esc(JSON.stringify(step.parameters,null,2))}</pre></li>`).join('')}</ol></details><details data-sl-revise-form><summary>Create a revised draft</summary><p>Save your changes as a new draft. This keeps the current draft and any qualified package intact.</p><label>Skill name<input aria-label="Skill name" data-sl-revise-name maxlength="200" required value="${esc(item.name)}"></label><label>Description<textarea aria-label="Description" data-sl-revise-description maxlength="2000" required>${esc(item.description)}</textarea></label><label>Input schema (JSON)<textarea aria-label="Input schema (JSON)" data-sl-revise-schema>${esc(schema)}</textarea></label><label>Steps (JSON)<textarea aria-label="Steps (JSON)" data-sl-revise-steps>${esc(steps)}</textarea></label>${actionPickerMarkup(data.actions||[], 'Allowed registered actions', 'data-sl-revise-action', '', selected)}<button type="button" data-sl-revise="${esc(item.id)}" ${!data.actions?.length?'disabled':''}>Save as new revision</button><div data-sl-revise-result="${esc(item.id)}" role="status" aria-live="polite"></div></details><label>Test input (JSON)<textarea data-sl-input="${esc(item.id)}">{}</textarea></label><div class="sl-draft-actions"><button type="button" data-sl-qualify="${esc(item.id)}">Qualify in simulation</button><button type="button" class="sl-delete-draft" data-sl-delete="${esc(item.id)}">Delete draft</button></div><div data-sl-delete-result="${esc(item.id)}" role="status" aria-live="polite"></div></article>`;
  }

  function reauthMarkup(data) {
    if(data.execution!=='core_governed'||data.can_execute)return '';
    const methods=data.reauthentication||{};
    return `<article class="sl-card sl-reauth"><h2>Reauthenticate owner</h2><p>A governed run needs recent owner verification. Vishnu Core still reviews every action.</p>${methods.password?'<form data-sl-reauth-password><label>Owner password<input type="password" data-sl-reauth-password-value autocomplete="current-password" required maxlength="256"></label><button type="submit">Verify owner password</button></form>':''}${methods.passkey?'<button type="button" data-sl-reauth-passkey>Verify with owner passkey</button>':''}${!methods.password&&!methods.passkey?'<p class="sl-note">No owner password or passkey is configured for this session. Set one in Security settings to enable governed runs.</p>':''}<p data-sl-reauth-status role="status" aria-live="polite"></p></article>`;
  }
  function render() {
    const node = root(); if (!node) return;
    if (state.error) {
      node.innerHTML = `<section class="sl-page"><header><span>VISHNU · INTELLIGENCE LAB</span><h1>Skills Lab</h1></header><article class="sl-card sl-error" role="alert"><p>${esc(state.error)}</p><button type="button" data-sl-refresh>Retry</button></article></section>`;
      node.querySelector('[data-sl-refresh]').onclick = load; return;
    }
    if (!state.data) { node.innerHTML = '<div class="sl-empty" role="status">Loading Skills Lab…</div>'; return; }
    const data = state.data;
    const sampleAction = (data.actions || []).includes('system_info') ? 'system_info' : '';
    node.innerHTML = `<section class="sl-page"><header><div><span>VISHNU · LOCAL DEVELOPMENT · ${esc(data.level)}</span><h1>Skills Lab</h1><p>Create data-only skill plans and qualify them through simulation.</p></div><button type="button" data-sl-refresh>Refresh</button></header>
      <article class="sl-card"><h2>Draft a skill</h2><p>Vishnu proposes a declarative action sequence. Review it before qualification. Actions are limited to the tools selected here.</p>
      ${data.can_synthesize ? '' : '<p class="sl-note">No model provider is currently allowed for internal chat, so model synthesis is unavailable. Saved skills remain viewable. <button type="button" data-sl-model-settings>Open Models &amp; Intelligence settings</button> <span data-sl-model-settings-status role="status" aria-live="polite"></span></p>'}
      <label>Goal<textarea data-sl-goal maxlength="8000" placeholder="Describe a repeatable task"></textarea></label>
      ${actionPickerMarkup(data.actions||[], 'Allowed registered actions', 'data-sl-action', '', new Set(state.selected))}
      <button type="button" data-sl-synthesize ${!data.can_synthesize||!data.actions?.length||!state.selected.length?'disabled':''}>Create draft with model</button><small data-sl-synthesize-hint>${data.can_synthesize?'Enter a goal and select at least one action to create a draft.':'Model synthesis is unavailable until an allowed provider is ready.'}</small><div data-sl-result aria-live="polite"></div></article>
      <article class="sl-card"><h2>Create a draft manually</h2><p>Build a code-free action plan without a model. Each action must be registered and pass the Lab safety checks; no action runs while drafting.</p>
      <label>Skill name<input data-sl-manual-name maxlength="200" required></label><label>Description<textarea data-sl-manual-description maxlength="2000" required></textarea></label>
      <label>Input schema (JSON)<textarea data-sl-manual-schema>{}</textarea></label>
      <label>Steps (JSON)<textarea data-sl-manual-steps>${esc(JSON.stringify([{action:sampleAction,parameters:{},rationale:'Read the current system status.',risk:'low'}],null,2))}</textarea></label>
      ${actionPickerMarkup(data.actions||[], 'Allowed registered actions for this draft', 'data-sl-manual-action', ' for manual draft')}
      <button type="button" data-sl-manual-draft ${!data.actions?.length||!state.manualSelected.length?'disabled':''}>Save manual draft</button><div data-sl-manual-result aria-live="polite"></div></article>
      <h2>Saved drafts</h2>${(data.blueprints||[]).map(item=>renderDraft(item,data)).join('')||'<div class="sl-empty">No skill drafts yet. Drafts appear here after synthesis or manual creation.</div>'}
      <h2>Qualified packages</h2>${(data.packages||[]).map(item=>`<article class="sl-card"><span class="sl-badge">${esc(item.status)} · ${item.status==='verified'?'simulation evidence':'unavailable for execution'}</span><h3>${esc(item.blueprint?.name)}</h3><p>${esc(item.blueprint?.description)}</p><small>Package ${esc(item.id)} · SHA ${esc(item.package_hash)}</small><details><summary>Review ${(item.evidence||[]).length} simulation evidence records</summary><ul>${(item.evidence||[]).map(evidence=>`<li>${esc(evidence)}</li>`).join('')||'<li>No simulation evidence is recorded.</li>'}</ul></details><p>Executable code: no</p>${item.status==='verified'?`<label>Try with inputs (JSON)<textarea data-sl-run-input="${esc(item.id)}">${esc(JSON.stringify(sampleInputs(item.blueprint?.input_schema),null,2))}</textarea></label><button type="button" data-sl-run="${esc(item.id)}">Run in simulation</button>${data.can_execute?`<p class="sl-note">A real run is sent to Vishnu Core, which rechecks every step and may require separate approval.</p><button type="button" data-sl-execute="${esc(item.id)}">Request Core-governed run</button>`:''}<button type="button" data-sl-revoke="${esc(item.id)}">Revoke package</button>`:'<p class="sl-note">This package is revoked and cannot be run.</p>'}<div data-sl-run-result="${esc(item.id)}" aria-live="polite"></div></article>`).join('')||'<div class="sl-empty">No packages qualified yet.</div>'}
      ${reauthMarkup(data)}<p class="sl-foot">Local Direct Home only. Drafts are data-only. Simulation never acts. A real run appears only at GOVERNED_EXECUTION with an attached Core executor and recent owner reauthentication; Vishnu Core keeps final authority.</p></section>`;
    node.querySelector('[data-sl-refresh]').onclick = load;
    node.querySelectorAll('[data-sl-action-search]').forEach(search=>{
      const picker=search.closest('.sl-action-picker');
      const labels=[...picker.querySelectorAll('.sl-check')];
      const count=picker.querySelector('[data-sl-action-count]');
      const empty=picker.querySelector('[data-sl-action-empty]');
      const update=()=>{
        const query=search.value.trim().toLocaleLowerCase();
        let visible=0,selected=0;
        for(const label of labels){
          const match=label.textContent.toLocaleLowerCase().includes(query);
          label.hidden=!match;
          if(match)visible++;
          if(label.querySelector('input')?.checked)selected++;
        }
        count.textContent=visible+' of '+labels.length+' actions shown'+(selected?' · '+selected+' selected':'');
        empty.hidden=visible>0;
      };
      search.addEventListener('input',update);
      labels.forEach(label=>label.querySelector('input')?.addEventListener('change',update));
      update();
    });
    node.querySelector('[data-sl-model-settings]')?.addEventListener('click',async event=>{
      const button=event.currentTarget,status=node.querySelector('[data-sl-model-settings-status]');
      button.disabled=true;if(status)status.textContent='Opening Models & Intelligence settings…';
      try{
        const openSettings=window.vishnuChatBridge?.openAISettings;
        if(typeof openSettings!=='function')throw Error('Models & Intelligence settings are unavailable in this shell.');
        await openSettings();
      }catch(error){
        button.disabled=false;if(status)status.textContent=error?.message||'Models & Intelligence settings could not be opened.';
      }
    });
    const synthesizeButton=node.querySelector('[data-sl-synthesize]');
    const goalInput=node.querySelector('[data-sl-goal]');
    const updateSynthesisAvailability=()=>{
      state.selected=[...node.querySelectorAll('[data-sl-action]:checked')].map(input=>input.value);
      if(synthesizeButton)synthesizeButton.disabled=!data.can_synthesize||!data.actions?.length||!state.selected.length||!goalInput?.value.trim();
    };
    node.querySelectorAll('[data-sl-action]').forEach(input=>input.onchange=updateSynthesisAvailability);
    goalInput?.addEventListener('input',updateSynthesisAvailability);
    node.querySelectorAll('[data-sl-manual-action]').forEach(input=>input.onchange=()=>{state.manualSelected=[...node.querySelectorAll('[data-sl-manual-action]:checked')].map(item=>item.value);const button=node.querySelector('[data-sl-manual-draft]');if(button)button.disabled=!data.actions?.length||!state.manualSelected.length;});
    node.querySelector('[data-sl-synthesize]')?.addEventListener('click',async event=>{
      const button=event.currentTarget, result=node.querySelector('[data-sl-result]');button.disabled=true;result.textContent='Creating draft…';
      try { const response=await window.api('/owner/intelligence-lab/skills/synthesize',{method:'POST',body:JSON.stringify({goal:node.querySelector('[data-sl-goal]').value,allowed_actions:state.selected})});result.innerHTML=`<div class="sl-result"><b>Draft created: ${esc(response.blueprint.name)}</b><p>${esc(response.blueprint.description)}</p><p>${(response.blueprint.steps||[]).length} proposed step(s). Review under Saved drafts.</p></div>`;await load(); }
      catch(error){result.innerHTML=`<p class="sl-error" role="alert">${esc(error.message||'Draft creation failed.')}</p>`;button.disabled=false;}
    });
    node.querySelector('[data-sl-manual-draft]')?.addEventListener('click',async event=>{
      const button=event.currentTarget,result=node.querySelector('[data-sl-manual-result]');button.disabled=true;result.textContent='Validating draft…';
      try {
        const parseObject=(selector,label)=>{const value=JSON.parse(node.querySelector(selector).value);if(!value||typeof value!=='object'||Array.isArray(value))throw Error(`${label} must be a JSON object.`);return value};
        const input_schema=parseObject('[data-sl-manual-schema]','Input schema');
        const steps=JSON.parse(node.querySelector('[data-sl-manual-steps]').value);if(!Array.isArray(steps))throw Error('Steps must be a JSON array.');
        const allowed_actions=[...node.querySelectorAll('[data-sl-manual-action]:checked')].map(input=>input.value);if(!allowed_actions.length)throw Error('Select at least one registered action for this manual draft.');
        const response=await window.api('/owner/intelligence-lab/skills/draft',{method:'POST',body:JSON.stringify({name:node.querySelector('[data-sl-manual-name]').value,description:node.querySelector('[data-sl-manual-description]').value,input_schema,steps,allowed_actions})});
        result.textContent=`Draft saved: ${response.blueprint.name}`;await load();
      } catch(error){result.innerHTML=`<p class="sl-error" role="alert">${esc(error.message||'Draft validation failed.')}</p>`;button.disabled=false;}
    });
    node.querySelectorAll('[data-sl-revise]').forEach(button=>button.addEventListener('click',async()=>{
      const id=button.dataset.slRevise,form=button.closest('[data-sl-revise-form]');
      const result=form?.querySelector(`[data-sl-revise-result="${CSS.escape(id)}"]`);
      button.disabled=true;if(result)result.textContent='Validating and saving a new revision…';
      try{
        const parseObject=(selector,label)=>{const value=JSON.parse(form.querySelector(selector).value);if(!value||typeof value!=='object'||Array.isArray(value))throw Error(`${label} must be a JSON object.`);return value};
        const steps=JSON.parse(form.querySelector('[data-sl-revise-steps]').value);if(!Array.isArray(steps))throw Error('Steps must be a JSON array.');
        const allowed_actions=[...form.querySelectorAll('[data-sl-revise-action]:checked')].map(input=>input.value);if(!allowed_actions.length)throw Error('Select at least one registered action for this revision.');
        const response=await window.api(`/owner/intelligence-lab/skills/draft/${encodeURIComponent(id)}/revise`,{method:'POST',body:JSON.stringify({name:form.querySelector('[data-sl-revise-name]').value,description:form.querySelector('[data-sl-revise-description]').value,input_schema:parseObject('[data-sl-revise-schema]','Input schema'),steps,allowed_actions})});
        window.showToast?.(`Saved revision ${response.blueprint.version}: ${response.blueprint.name}`);await load();
      }catch(error){if(result){result.innerHTML=`<p class="sl-error" role="alert">${esc(error.message||'Draft revision failed.')}</p>`;}button.disabled=false;}
    }));
    node.querySelectorAll('[data-sl-qualify]').forEach(button=>button.onclick=async()=>{
      button.disabled=true;try{const raw=node.querySelector(`[data-sl-input="${CSS.escape(button.dataset.slQualify)}"]`).value;const inputs=JSON.parse(raw);if(!inputs||typeof inputs!=='object'||Array.isArray(inputs))throw Error('Test input must be a JSON object.');const blueprint=state.data.blueprints.find(x=>x.id===button.dataset.slQualify);if(!blueprint)throw Error('The saved skill draft is no longer available. Refresh and try again.');const allowed_actions=[...new Set((blueprint.steps||[]).map(x=>x.action).filter(action=>typeof action==='string'&&action))];if(!allowed_actions.length)throw Error('This draft has no registered actions to qualify.');const response=await window.api('/owner/intelligence-lab/skills/qualify',{method:'POST',body:JSON.stringify({blueprint_id:button.dataset.slQualify,allowed_actions,test_cases:[{inputs}]})});window.showToast?.(`Qualified with simulation evidence. Package ${response.package.package_hash.slice(0,12)}…`);await load();}catch(error){window.showToast?.(error.message||'Qualification failed.');button.disabled=false;}
    });
    node.querySelectorAll('[data-sl-delete]').forEach(button=>button.onclick=async()=>{
      const id=button.dataset.slDelete;
      if(!window.confirm('Delete this saved skill draft? Any qualified package and simulation evidence will be kept.'))return;
      const result=node.querySelector(`[data-sl-delete-result="${CSS.escape(id)}"]`);button.disabled=true;if(result)result.textContent='Deleting draft…';
      try{await window.api(`/owner/intelligence-lab/skills/draft/${encodeURIComponent(id)}?confirm=true`,{method:'DELETE'});await load();}
      catch(error){if(result){result.textContent=error?.message||'Draft could not be deleted.';result.setAttribute('role','alert')}button.disabled=false;}
    });
    node.querySelectorAll('[data-sl-revoke]').forEach(button=>button.onclick=async()=>{
      const id=button.dataset.slRevoke;
      if(!window.confirm('Revoke this qualified skill package? Its package and simulation evidence will be kept, but future simulation and governed-run requests will be refused.'))return;
      button.disabled=true;
      try{await window.api(`/owner/intelligence-lab/skills/${encodeURIComponent(id)}?confirm=true`,{method:'DELETE'});await load();}
      catch(error){button.disabled=false;const result=node.querySelector(`[data-sl-run-result="${CSS.escape(id)}"]`);if(result){result.innerHTML=`<p class="sl-error" role="alert">${esc(error.message||'Package revocation failed.')}</p>`;}}
    });
    node.querySelectorAll('[data-sl-run]').forEach(button=>button.onclick=async()=>{
      const id=button.dataset.slRun,result=node.querySelector(`[data-sl-run-result="${CSS.escape(id)}"]`);button.disabled=true;result.textContent='Simulating…';
      try{const raw=node.querySelector(`[data-sl-run-input="${CSS.escape(id)}"]`).value,inputs=JSON.parse(raw);if(!inputs||typeof inputs!=='object'||Array.isArray(inputs))throw Error('Inputs must be a JSON object.');const response=await window.api(`/owner/intelligence-lab/skills/${encodeURIComponent(id)}/simulate`,{method:'POST',body:JSON.stringify({inputs})});if(response.executed!==false)throw Error('Simulation boundary check failed.');result.innerHTML=`<div class="sl-result"><b>Simulation complete · no actions executed</b><p>${(response.steps||[]).length} planned step(s) were simulated. Package ${esc(response.package_hash)}</p><ol>${(response.steps||[]).map(step=>`<li>${esc(step.proposal?.action||'Unknown action')}: ${esc(step.simulation?.summary||step.simulation?.result||'No execution occurred.')}</li>`).join('')}</ol></div>`;}
      catch(error){result.innerHTML=`<p class="sl-error" role="alert">${esc(error.message||'Simulation failed.')}</p>`;}
      finally{button.disabled=false;}
    });
    node.querySelector('[data-sl-reauth-password]')?.addEventListener('submit',reauthenticateWithPassword);
    node.querySelector('[data-sl-reauth-passkey]')?.addEventListener('click',reauthenticateWithPasskey);
    node.querySelectorAll('[data-sl-execute]').forEach(button=>button.onclick=async()=>{
      const id=button.dataset.slExecute,result=node.querySelector(`[data-sl-run-result="${CSS.escape(id)}"]`);
      if(!window.confirm('Ask Vishnu Core to evaluate every step in this skill now? Core may perform an allowed action, change the plan, request approval, or decline. Continue?'))return;
      button.disabled=true;result.textContent='Submitting to Vishnu Core…';
      try{
        const raw=node.querySelector(`[data-sl-run-input="${CSS.escape(id)}"]`).value,inputs=JSON.parse(raw);
        if(!inputs||typeof inputs!=='object'||Array.isArray(inputs))throw Error('Inputs must be a JSON object.');
        const response=await window.api(`/owner/intelligence-lab/skills/${encodeURIComponent(id)}/run`,{method:'POST',body:JSON.stringify({inputs,confirm_execution:true})});
        if(response.status==='approval_required'&&typeof response.approval_id==='string'){
          result.innerHTML=`<div class="sl-result"><b>Vishnu Core requested owner approval.</b><p>Approval ${esc(response.approval_id)} is bound to this device and session. Review it in the existing Approvals and Activities views before it expires.</p><button type="button" data-sl-review-approval>Review approvals</button></div>`;
          result.querySelector('[data-sl-review-approval]')?.addEventListener('click',()=>window.openTimelineAttention?.());
          return;
        }
        if(response.executed!==true)throw Error('Vishnu Core did not accept the governed run request.');
        result.innerHTML='<div class="sl-result"><b>Vishnu Core returned from the governed request.</b><p>Core independently evaluated the proposal. Check Approvals and Activities for any requested or completed action; this Lab does not verify external outcomes.</p><button type="button" data-sl-review-activity>Review Activities</button></div>';
        result.querySelector('[data-sl-review-activity]')?.addEventListener('click',async event=>{
          const review=event.currentTarget;review.disabled=true;
          try{if(typeof window.openModule!=='function')throw Error('Activities is unavailable in this shell.');await window.openModule('activities');}
          catch(error){review.disabled=false;result.querySelector('[data-sl-review-activity-status]')?.remove();const status=document.createElement('p');status.dataset.slReviewActivityStatus='';status.className='sl-error';status.setAttribute('role','alert');status.textContent=error?.message||'Activities could not be opened.';review.after(status);}
        });
      }catch(error){result.innerHTML=`<p class="sl-error" role="alert">${esc(error.message||'Core-governed run failed.')}</p>`;}
      finally{button.disabled=false;}
    });
  }
  async function reauthenticateWithPassword(event) {
    event.preventDefault();
    const form=event.currentTarget,input=form.querySelector('[data-sl-reauth-password-value]'),button=form.querySelector('button[type="submit"]');
    const status=root()?.querySelector('[data-sl-reauth-status]'),password=input?.value||'';
    if(!password)return;
    input.value='';button.disabled=true;if(status)status.textContent='Verifying owner password…';
    try{await window.api('/access/reauth/password',{method:'POST',body:JSON.stringify({password})});if(status)status.textContent='Owner verified. Refreshing governed-run access…';await load();}
    catch(error){if(status){status.textContent=error?.message||'Owner verification failed.';status.setAttribute('role','alert')}button.disabled=false;}
  }
  function decodePasskeyValue(value) {
    const base64=String(value||'').replace(/-/g,'+').replace(/_/g,'/'),padded=base64+'='.repeat((4-base64.length%4)%4);
    return Uint8Array.from(atob(padded),character=>character.charCodeAt(0));
  }
  function encodePasskeyValue(value) {
    return btoa(String.fromCharCode(...new Uint8Array(value))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
  }
  function serializePasskeyCredential(credential) {
    const response={};
    for(const key of ['clientDataJSON','authenticatorData','signature','userHandle'])if(credential.response[key])response[key]=encodePasskeyValue(credential.response[key]);
    return {id:credential.id,rawId:encodePasskeyValue(credential.rawId),type:credential.type,response,clientExtensionResults:credential.getClientExtensionResults()};
  }
  async function reauthenticateWithPasskey(event) {
    const button=event.currentTarget,status=root()?.querySelector('[data-sl-reauth-status]');button.disabled=true;if(status)status.textContent='Waiting for owner passkey verification…';
    try{
      const start=await window.api('/access/passkey/reauth/options',{method:'POST',body:'{}'}),options=start.public_key;
      options.challenge=decodePasskeyValue(options.challenge);options.allowCredentials=(options.allowCredentials||[]).map(item=>({...item,id:decodePasskeyValue(item.id)}));
      const credential=await navigator.credentials.get({publicKey:options});
      if(!credential)throw Error('Passkey verification was cancelled.');
      await window.api('/access/passkey/reauth/complete',{method:'POST',body:JSON.stringify({challenge_id:start.challenge_id,credential:serializePasskeyCredential(credential)})});
      if(status)status.textContent='Owner verified. Refreshing governed-run access…';await load();
    }catch(error){if(status){status.textContent=error?.message||'Passkey verification failed.';status.setAttribute('role','alert')}button.disabled=false;}
  }
  async function load() { const sequence=++loadSequence;state.error='';state.data=null;render();try{const data=await window.api('/owner/intelligence-lab/skills');if(sequence!==loadSequence)return;state.data=data;state.selected=[];state.manualSelected=[];}catch(error){if(sequence!==loadSequence)return;state.error=error?.status===404?'Skills Lab is disabled for this runtime. It is available only in local Direct Home SIMULATE sessions.':error?.status===401?'A trusted owner session is required.':error?.message||'Skills Lab could not load.';}render(); }
  const priorLoadLabs=window.loadLabs;
  if(typeof priorLoadLabs==='function')window.loadLabs=function(...args){const result=priorLoadLabs.apply(this,args);const advanced=document.querySelector('#moduleBody [aria-labelledby="labAdvancedHeading"]');if(advanced&&!advanced.querySelector('[data-skills-lab-entry]')){advanced.insertAdjacentHTML('beforeend','<article class="data-card" data-skills-lab-entry><strong>Skills Lab</strong><p>Draft and simulation-qualify declarative skills against registered Vishnu actions.</p><div class="data-actions"><button type="button" data-open-skills-lab>Open Skills Lab</button></div></article>');advanced.querySelector('[data-open-skills-lab]')?.addEventListener('click',()=>window.vishnuOpenSkillsLab?.());}return result;};
  window.vishnuSkillsLab={load};
})();
