/* Owner-facing Sensorium policy and privacy-zone controls. No sensor sampling occurs here. */
(() => {
  const prefix = '/owner/ai/sensorium/console';
  const sensors = ['camera','microphone','screen','location','motion','clipboard','network','environment','spatial','document','wearable','iot','biometric'];
  const labels = {camera:'Camera',microphone:'Microphone',screen:'Screen',location:'Location',motion:'Motion',clipboard:'Clipboard',network:'Network',environment:'Environment',spatial:'Spatial',document:'Documents',wearable:'Wearables',iot:'Connected sensors',biometric:'Biometric'};
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const state = { overview: null, world: null, message: '', error: '', busy: false };
  let root;

  async function api(path, options) {
    const bridge = window.vishnuChatBridge;
    if (!bridge?.api) throw new Error('Vishnu is not ready to load Sensorium controls.');
    return bridge.api(`${prefix}${path}`, options);
  }
  function date(value) {
    const number = Number(value);
    if (!Number.isFinite(number) || number <= 0) return 'Time unavailable';
    return new Date(number * 1000).toLocaleString();
  }
  function header() {
    return `<header class="section-page-header"><button class="section-round" type="button" data-sensorium-back aria-label="Back to Labs and modules">‹</button><div class="section-page-heading"><h1>Sensorium</h1><p>Permissions, temporary access and privacy rules for this trusted device.</p></div><button class="section-round" type="button" data-sensorium-refresh aria-label="Refresh Sensorium">↻</button></header>`;
  }
  function permissionCard(row) {
    const sensor = esc(row.sensor), mode = String(row.mode || 'ask');
    const active = mode === 'session';
    const expires = active ? `<small>Temporary access ends ${esc(date(row.expires_at))}.</small>` : `<small>${row.default ? 'Using Vishnu’s fail-closed default.' : 'Owner policy saved for this device.'}</small>`;
    const action = active
      ? `<button type="button" class="sc-button danger" data-sensor-revoke="${sensor}" data-resource="${esc(row.resource_id || '*')}">Revoke temporary access</button>`
      : `<button type="button" class="sc-button" data-sensor-grant="${sensor}" data-resource="${esc(row.resource_id || '*')}" ${mode === 'never' ? 'disabled' : ''}>Request 5-minute access</button>`;
    return `<article class="sc-permission"><div class="sc-permission-copy"><strong>${esc(labels[row.sensor] || row.sensor)}</strong><span class="sc-mode ${active?'active':mode==='never'?'blocked':''}">${esc(active?'Temporary access active':mode==='never'?'Blocked':'Ask each time')}</span>${expires}</div><label class="sc-policy"><span>Future requests</span><select aria-label="${esc(labels[row.sensor] || row.sensor)} future sensor policy" data-sensor-policy="${sensor}" data-resource="${esc(row.resource_id || '*')}"><option value="ask" ${mode!=='never'?'selected':''}>Ask each time</option><option value="never" ${mode==='never'?'selected':''}>Never allow</option></select></label><button type="button" class="sc-button" data-sensor-save="${sensor}" data-resource="${esc(row.resource_id || '*')}">Save policy</button>${action}</article>`;
  }
  function zoneCard(zone) {
    const rule = zone.rule || {};
    const restrictions = [
      ...(rule.deny_sensors || []).map(item => `Blocks ${labels[item] || item}`),
      ...(rule.context_tags || []).map(item => `Context: ${item}`),
      rule.require_local_processing ? 'Local processing required' : '',
      rule.require_bystander_redaction ? 'Bystander redaction required' : '',
      rule.forbid_media_retention ? 'Media retention blocked' : '',
      rule.private_screen ? 'Private screen' : '',
      rule.meeting_mode ? 'Meeting mode' : '',
      rule.latitude != null && rule.longitude != null ? `Location radius: ${rule.radius_m || 100} m` : '',
    ].filter(Boolean);
    return `<article class="sc-zone"><div><strong>${esc(zone.label)}</strong><span class="sc-mode ${zone.enabled?'active':'blocked'}">${zone.enabled?'Active restriction':'Disabled'}</span><ul>${restrictions.map(item=>`<li>${esc(item)}</li>`).join('') || '<li>No restrictions configured.</li>'}</ul></div><button type="button" class="sc-button danger" data-zone-delete="${esc(zone.zone_id)}">Remove zone</button></article>`;
  }
  function render() {
    if (!root) return;
    const data = state.overview;
    const rows = data?.permissions || [];
    const active = data?.active_sessions || [];
    const zones = data?.privacy_zones || [];
    const audit = data?.recent_audit || [];
    root.innerHTML = `<main class="section-page sc-page">${header()}
      <div class="sc-notice" role="note"><strong>Privacy boundary</strong><span>This page manages permission rules and saved context only. It does not capture camera, microphone, screen, location or other sensor data, and it cannot execute actions.</span></div>
      ${state.error?`<div class="sc-message error" role="alert">${esc(state.error)}</div>`:''}${state.message?`<div class="sc-message" role="status">${esc(state.message)}</div>`:''}
      <section class="sc-panel"><div class="sc-panel-head"><div><h2>Sensor permissions</h2><p>Persistent policy can be Ask or Never. Access grants expire and require fresh owner verification and explicit consent.</p></div><span class="sc-count">${rows.length} sensors</span></div><div class="sc-permission-list">${rows.length?rows.map(permissionCard).join(''):'<p role="status">No sensor policies are available.</p>'}</div>
      <div class="sc-session-summary"><span>${active.length} temporary session${active.length===1?'':'s'} active</span>${active.length?'<button type="button" class="sc-button danger" data-sensor-revoke-all>Revoke all temporary sessions</button>':''}</div></section>
      <section class="sc-panel"><div class="sc-panel-head"><div><h2>Privacy zones</h2><p>Zones only add restrictions. Their rules are encrypted in Vishnu’s vault.</p></div><span class="sc-count">${zones.length} saved</span></div><div class="sc-zone-list">${zones.length?zones.map(zoneCard).join(''):'<p role="status">No privacy zones yet. Add a context-tag rule below.</p>'}</div>
      <form class="sc-zone-form" data-zone-form><h3>Add a restrictive privacy zone</h3><label>Zone name<input name="label" required maxlength="160" placeholder="e.g. Quiet room"></label><label>Context tags<input name="context_tags" maxlength="1000" placeholder="meeting, private"></label><fieldset><legend>Block sensors in this zone</legend>${sensors.filter(item=>item!=='biometric').map(sensor=>`<label class="sc-check"><input type="checkbox" name="deny_sensors" value="${sensor}"><span>${esc(labels[sensor])}</span></label>`).join('')}</fieldset><div class="sc-check-grid"><label class="sc-check"><input type="checkbox" name="require_local_processing"><span>Require local processing</span></label><label class="sc-check"><input type="checkbox" name="require_bystander_redaction"><span>Require bystander redaction</span></label><label class="sc-check"><input type="checkbox" name="forbid_media_retention"><span>Forbid media retention</span></label><label class="sc-check"><input type="checkbox" name="private_screen"><span>Mark screen private</span></label><label class="sc-check"><input type="checkbox" name="meeting_mode"><span>Enable meeting mode</span></label></div><details><summary>Optional location boundary</summary><div class="sc-location-grid"><label>Latitude<input name="latitude" type="number" step="any" min="-90" max="90"></label><label>Longitude<input name="longitude" type="number" step="any" min="-180" max="180"></label><label>Radius in metres<input name="radius_m" type="number" min="1" max="100000" value="100"></label></div><small>Location is used only when you explicitly evaluate a privacy zone. This form never reads device location.</small></details><button type="submit" class="sc-button primary">Save privacy zone</button></form></section>
      <section class="sc-panel"><div class="sc-panel-head"><div><h2>Evaluate privacy rules</h2><p>Test saved zones using context you enter here. No live sensor or location lookup occurs.</p></div></div><form data-zone-evaluate class="sc-evaluate"><label>Context tags<input name="context_tags" placeholder="meeting, private"></label><details><summary>Use a test location</summary><div class="sc-location-grid"><label>Latitude<input name="latitude" type="number" step="any" min="-90" max="90"></label><label>Longitude<input name="longitude" type="number" step="any" min="-180" max="180"></label></div></details><button type="submit" class="sc-button">Evaluate rules</button></form><pre class="sc-evaluation" data-zone-result aria-live="polite">${state.evaluation?esc(JSON.stringify(state.evaluation,null,2)):'No evaluation run yet.'}</pre></section>
      <section class="sc-panel"><div class="sc-panel-head"><div><h2>Saved world context</h2><p>Read-only, permission-scoped observations. No sensors are queried from this page.</p></div><button type="button" class="sc-button" data-world-load>Load world context</button></div><div class="sc-world" data-world-state>${state.world?`<pre>${esc(JSON.stringify(state.world,null,2))}</pre>`:'<p role="status">World context has not been loaded.</p>'}</div></section>
      <section class="sc-panel"><div class="sc-panel-head"><div><h2>Recent permission history</h2><p>Changes and temporary access events for this trusted device.</p></div></div><ol class="sc-audit">${audit.length?audit.map(item=>`<li><strong>${esc(item.action || 'Permission event')}</strong><span>${esc(item.sensor || '')} · ${esc(item.mode || '')}</span><time>${esc(date(item.created_at))}</time></li>`).join(''):'<li>No permission changes recorded.</li>'}</ol></section>
      </main>`;
    bind();
  }
  function tags(value) { return [...new Set(String(value||'').split(',').map(item=>item.trim().toLowerCase()).filter(Boolean))].slice(0,64); }
  function fail(error) { state.error = error?.message || 'Sensorium action failed.'; state.message = ''; render(); }
  async function refresh(message='') {
    state.error='';
    try { state.overview=await api('/overview');state.message=message;render(); }
    catch(error) { state.error=error?.message||'Sensorium permissions could not be loaded.';render(); }
  }
  function bind() {
    root.querySelector('[data-sensorium-back]')?.addEventListener('click',()=>window.openModule('labs-directory'));
    root.querySelector('[data-sensorium-refresh]')?.addEventListener('click',()=>refresh());
    root.querySelectorAll('[data-sensor-save]').forEach(button=>button.addEventListener('click',async()=>{
      const select=root.querySelector(`[data-sensor-policy="${CSS.escape(button.dataset.sensorSave)}"][data-resource="${CSS.escape(button.dataset.resource)}"]`);
      button.disabled=true;
      try { await api('/policies',{method:'POST',body:JSON.stringify({sensor:button.dataset.sensorSave,resource_id:button.dataset.resource,mode:select.value})});await refresh('Sensor policy saved.'); }
      catch(error) { fail(error); }
    }));
    root.querySelectorAll('[data-sensor-grant]').forEach(button=>button.addEventListener('click',async()=>{
      const sensor=button.dataset.sensorGrant, resource=button.dataset.resource;
      if(!await window.vishnuChatBridge.requestConfirmation(`Grant ${labels[sensor]||sensor} access for five minutes? This records temporary consent; it does not start capture.`))return;
      button.disabled=true;
      try { await window.vishnuChatBridge.reauthenticateOwner(`grant temporary ${labels[sensor]||sensor} access`);await api('/sessions',{method:'POST',body:JSON.stringify({sensor,resource_id:resource,ttl_seconds:300,explicit_consent:true,reason:'Owner approved temporary access in Sensorium'})});await refresh('Temporary sensor access granted for five minutes. No capture was started.'); }
      catch(error) { fail(error); }
    }));
    root.querySelectorAll('[data-sensor-revoke]').forEach(button=>button.addEventListener('click',async()=>{
      if(!await window.vishnuChatBridge.requestConfirmation(`Revoke temporary ${labels[button.dataset.sensorRevoke]||button.dataset.sensorRevoke} access?`))return;
      button.disabled=true;
      try { await api('/sessions/revoke',{method:'POST',body:JSON.stringify({sensor:button.dataset.sensorRevoke,resource_id:button.dataset.resource})});await refresh('Temporary sensor access revoked.'); }
      catch(error) { fail(error); }
    }));
    root.querySelector('[data-sensor-revoke-all]')?.addEventListener('click',async()=>{
      if(!await window.vishnuChatBridge.requestConfirmation('Revoke every temporary sensor grant for this device? This does not control hardware.'))return;
      try {const result=await api('/sessions/revoke-all',{method:'POST',body:'{}'});await refresh(`${result.sessions_revoked} temporary sensor grant(s) revoked. Hardware control was not requested.`);}
      catch(error) { fail(error); }
    });
    root.querySelector('[data-zone-form]')?.addEventListener('submit',async event=>{
      event.preventDefault();const form=event.currentTarget,button=form.querySelector('[type="submit"]');button.disabled=true;
      const number=name=>form.elements[name].value.trim()===''?null:Number(form.elements[name].value);
      const body={label:form.elements.label.value.trim(),context_tags:tags(form.elements.context_tags.value),deny_sensors:[...form.querySelectorAll('[name="deny_sensors"]:checked')].map(input=>input.value),require_local_processing:form.elements.require_local_processing.checked,require_bystander_redaction:form.elements.require_bystander_redaction.checked,forbid_media_retention:form.elements.forbid_media_retention.checked,private_screen:form.elements.private_screen.checked,meeting_mode:form.elements.meeting_mode.checked,latitude:number('latitude'),longitude:number('longitude'),radius_m:number('radius_m')};
      try {await api('/privacy-zones',{method:'POST',body:JSON.stringify(body)});await refresh('Restrictive privacy zone saved in the encrypted vault.');}
      catch(error) {fail(error);}
      finally {button.disabled=false;}
    });
    root.querySelectorAll('[data-zone-delete]').forEach(button=>button.addEventListener('click',async()=>{
      if(!await window.vishnuChatBridge.requestConfirmation(`Remove privacy zone “${button.closest('.sc-zone').querySelector('strong').textContent}”? This can lift its restrictions.`))return;
      try {await window.vishnuChatBridge.reauthenticateOwner('remove a Sensorium privacy restriction');await api('/privacy-zones/'+encodeURIComponent(button.dataset.zoneDelete),{method:'DELETE'});await refresh('Privacy zone removed.');}
      catch(error) {fail(error);}
    }));
    root.querySelector('[data-zone-evaluate]')?.addEventListener('submit',async event=>{
      event.preventDefault();const form=event.currentTarget,number=name=>form.elements[name].value.trim()===''?null:Number(form.elements[name].value);
      try {state.evaluation=await api('/privacy-zones/evaluate',{method:'POST',body:JSON.stringify({context_tags:tags(form.elements.context_tags.value),latitude:number('latitude'),longitude:number('longitude')})});state.error='';render();}
      catch(error) {fail(error);}
    });
    root.querySelector('[data-world-load]')?.addEventListener('click',async event=>{
      const button=event.currentTarget;button.disabled=true;
      try {state.world=await api('/world?limit=100');state.error='';render();}
      catch(error) {fail(error);}
    });
  }
  window.vishnuRenderSensoriumConsole = async () => {
    root=document.querySelector('#moduleBody');state.overview=null;state.world=null;state.evaluation=null;state.error='';state.message='';
    root.innerHTML='<div class="section-page"><p role="status">Loading Sensorium permissions…</p></div>';
    await refresh();
  };
})();
