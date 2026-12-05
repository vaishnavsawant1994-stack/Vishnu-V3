/* P3-06: source details over authenticated Knowledge records and version API. */
(() => {
  const api = (path, options) => window.api(path, options);
  const esc = value => window.escapeHtml(String(value ?? ''));
  const state = { id: '', item: null, tab: 'content', versions: null, analysis: {}, analysisLoading: '', analysisError: '', loading: false, error: '', epoch: 0 };
  const host = () => document.getElementById('moduleBody');
  const meta = () => state.item?.metadata && typeof state.item.metadata === 'object' ? state.item.metadata : {};
  const title = () => state.item?.title || state.item?.filename || 'Knowledge source';
  const attachmentName = () => {
    const raw = String(state.item?.filename || title()).replace(/[\\/\u0000-\u001f]/g, '-').replace(/\s+/g, ' ').trim() || 'knowledge-source';
    const match = raw.match(/\.(txt|md|csv|json)$/i);
    const extension = match?.[0] || '.txt';
    const base = match ? raw.slice(0, -extension.length) : raw;
    return `${base.slice(0, 180 - extension.length)}${extension}`;
  };
  function render() {
    const node = host(); if (!node) return;
    const item = state.item, m = meta();
    const canSync = ['google-drive','google-sheets'].includes(m.source_type) && Boolean(m.knowledge_source_id) && item && item.current !== false;
    const canReingest = item && item.current !== false && m.knowledge_kind !== 'link';
    const canAnalyze = m.available_to_vishnu !== false;
    node.innerHTML = `<section class="p3kd-page"><header class="p3kd-head"><div><span>KNOWLEDGE SOURCE</span><h1>Knowledge Source Details</h1><p>Review this authorized source, its content, metadata and recorded versions.</p></div><div class="p3kd-head-actions"><button type="button" data-kd-back>Back to Knowledge</button><button type="button" data-kd-refresh ${state.loading ? 'disabled' : ''}>Refresh</button>${canReingest?'<button type="button" data-kd-reingest>Rebuild index from stored copy</button>':''}${canSync?'<button type="button" data-kd-provider-sync>Refresh from provider</button>':''}</div></header>${state.error ? `<p class="p3kd-error" role="alert">${esc(state.error)} <button type="button" data-kd-refresh>Retry</button></p>` : ''}${state.loading ? '<p class="p3kd-unavailable" role="status">Loading authorized source…</p>' : item ? `<article class="p3kd-source"><span class="p3kd-type" aria-hidden="true">${esc((item.media_type || item.source || 'K').toUpperCase().slice(0,3))}</span><div class="p3kd-source-main"><h2>${esc(title())}</h2><p>${esc(m.description || 'No description is stored for this source.')}</p><div class="p3kd-badges">${[item.media_type, item.access_class, m.collection_id ? `Collection ${m.collection_id}` : '', m.project_id ? `Project ${m.project_id}` : ''].filter(Boolean).map(value => `<span>${esc(value)}</span>`).join('')}</div></div><button type="button" data-kd-edit-title>Edit title</button></article>${canSync||canReingest?'<p class="p3kd-muted" data-kd-sync-status role="status" aria-live="polite">Rebuild reprocesses the retained copy into a new version without contacting its provider.</p>':''}<nav class="p3kd-tabs" aria-label="Knowledge source sections">${[['content','Content'],['summary','AI Summary'],['points','Key Points'],['citations','Citations'],['related','Related'],['versions','Versions'],['access','Access & Privacy']].map(([key,label]) => `<button type="button" data-kd-tab="${key}" aria-current="${state.tab === key ? 'page' : 'false'}" ${['summary','points','citations','related'].includes(key) && !canAnalyze ? 'disabled title="Enable this source for Vishnu to request analysis."' : ''}>${label}</button>`).join('')}</nav><div class="p3kd-layout"><main class="p3kd-card">${tabContent(item,m)}</main><aside class="p3kd-card"><h3>Source Information</h3><dl class="p3kd-info"><dt>Type</dt><dd>${esc(item.media_type || 'Unavailable')}</dd><dt>Source</dt><dd>${esc(item.source || 'Unavailable')}</dd><dt>Access</dt><dd>${esc(item.access_class || 'Unavailable')}</dd><dt>Collection</dt><dd>${esc(m.collection_id || 'Unavailable')}</dd><dt>Project</dt><dd>${esc(m.project_id || 'Unavailable')}</dd><dt>Created</dt><dd>${esc(fmt(item.created_at))}</dd><dt>Updated</dt><dd>${esc(fmt(item.updated_at))}</dd><dt>Processing</dt><dd>${esc(item.status || item.processing_status || 'Not reported')}</dd></dl><p class="p3kd-muted">Permissions are enforced by the Knowledge service. This view does not broaden source access.</p><div class="p3kd-actions"><button type="button" data-kd-edit-title>Edit title</button><button type="button" class="danger" data-kd-delete>Delete source</button></div></aside></div>` : '<p class="p3kd-unavailable">This source is unavailable, removed, or not accessible to this device.</p>'}</section>`;
     node.querySelectorAll('[data-kd-tab]').forEach(button => button.onclick = () => { state.tab = button.dataset.kdTab; if (state.tab === 'versions') loadVersions(); else if (['summary','points','citations','related'].includes(state.tab)) loadAnalysis(state.id,state.tab); else render(); });
     node.querySelector('[data-kd-analysis-retry]')?.addEventListener('click',()=>loadAnalysis(state.id,state.tab));
     node.querySelector('[data-kd-ask]')?.addEventListener('submit', async event => {
       event.preventDefault();
       const form = event.currentTarget, question = String(new FormData(form).get('question') || '').trim();
       const status = form.querySelector('[data-kd-ask-status]'), button = form.querySelector('button[type="submit"]');
       if (!question || !state.item) return;
       if (meta().available_to_vishnu === false) { status.textContent = 'Enable this source for Vishnu in Knowledge before asking about it.'; return; }
       const sourceText = state.item.content || state.item.text || state.item.extracted_text || state.item.body || (Array.isArray(state.item.chunks) ? state.item.chunks.map(chunk => chunk.content || '').filter(Boolean).join('\n\n') : '');
       if (!sourceText.trim()) { status.textContent = 'This source has no readable text to include in a question.'; return; }
       const bridge = window.vishnuChatBridge;
       if (bridge?.turnInFlight) { status.textContent = 'Finish the current Vishnu response before asking about this source.'; return; }
       if (typeof bridge?.askWithAttachment !== 'function') { status.textContent = 'Source questions are unavailable in this runtime.'; return; }
       button.disabled = true; status.textContent = 'Opening a Vishnu conversation…';
       try {
         const clipped = sourceText.slice(0, 12000);
         await bridge.askWithAttachment(`Answer this question using only the attached Knowledge source. If the source does not contain the answer, say so. Cite a short exact passage when useful.\n\nQuestion: ${question}`, {name: attachmentName(), text: clipped});
         status.textContent = sourceText.length > 12000 ? 'Question opened in Vishnu chat with the first 12,000 characters of this source. Check the conversation for the response or any delivery error.' : 'Question opened in Vishnu chat with this source attached. Check the conversation for the response or any delivery error.';
       } catch (error) { status.textContent = error?.message || 'The source question could not be sent.'; button.disabled = false; }
     });
     node.querySelector('[data-kd-provider-sync]')?.addEventListener('click', async event => {
       const button=event.currentTarget,status=node.querySelector('[data-kd-sync-status]'),bridge=window.vishnuChatBridge;
       const message='Refresh this saved Drive or Sheets source now? Vishnu will read this selected provider item and add a new Knowledge version.';
       const confirmed=typeof bridge?.requestConfirmation==='function'?await bridge.requestConfirmation(message):window.confirm(message);
       if(!confirmed)return;
       button.disabled=true;status.textContent='Refreshing this source from its provider…';
       try{const updated=await api(`/connectors/knowledge/sources/${encodeURIComponent(meta().knowledge_source_id)}/sync`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({approved:true})});await load(updated.id||state.id);window.showToast?.('Knowledge source refreshed from its provider.');}
       catch(error){status.textContent=error?.message||'Provider refresh failed.';button.disabled=false;}
     });
     node.querySelector('[data-kd-reingest]')?.addEventListener('click', async event => {
       const button=event.currentTarget,status=node.querySelector('[data-kd-sync-status]'),bridge=window.vishnuChatBridge;
       const message='Rebuild the index from this source’s retained copy? This creates a new Knowledge version, does not re-fetch a provider or web link, and preserves the existing source permissions.';
       const confirmed=typeof bridge?.requestConfirmation==='function'?await bridge.requestConfirmation(message):window.confirm(message);
       if(!confirmed)return;
       button.disabled=true;status.textContent='Rebuilding this source from its retained copy…';
       try{const updated=await api(`/knowledge/${encodeURIComponent(state.id)}/reingest`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({approved:true})});await load(updated.id||state.id);window.showToast?.('Knowledge index rebuilt as a new version.');}
       catch(error){status.textContent=error?.message||'The source index could not be rebuilt.';button.disabled=false;}
     });
    node.querySelectorAll('[data-kd-refresh]').forEach(button => button.onclick = () => load(state.id));
    node.querySelectorAll('[data-kd-back]').forEach(button => button.onclick = () => { const url = new URL(location.href); url.searchParams.delete('knowledgeId'); history.pushState({}, '', url); window.openModule('knowledge'); });
    node.querySelectorAll('[data-kd-edit-title]').forEach(button => button.onclick = editTitle);
    node.querySelector('[data-kd-delete]')?.addEventListener('click', deleteSource);
    node.querySelector('[data-kd-availability]')?.addEventListener('click', async event => {
      const button=event.currentTarget,available=meta().available_to_vishnu!==false;
      button.disabled=true;button.setAttribute('aria-busy','true');
      try{
        const updated=await api(`/knowledge/${encodeURIComponent(state.id)}/availability`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({available_to_vishnu:!available})});
        state.item=updated;state.analysis={};state.analysisError='';render();
        window.showToast?.(available?'Knowledge source excluded from Vishnu.':'Knowledge source included for Vishnu.');
      }catch(error){state.error=error?.message||'Knowledge availability could not be updated.';render();}
    });
  }
  function fmt(value) { if (!value) return 'Unavailable'; const date = new Date(value); return Number.isNaN(date.valueOf()) ? 'Unavailable' : typeof window.formatUserDateTime==='function'?window.formatUserDateTime(date):new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'}).format(date); }
  function tabContent(item,m) {
    if (state.tab === 'versions') return state.versions ? state.versions.length ? `<h2>Recorded versions</h2>${state.versions.map(v => `<article class="p3kd-version"><b>${esc(v.version_label || `Version ${v.version ?? ''}`)}</b><p>${esc(fmt(v.ingested_at || v.created_at || v.updated_at))} · ${esc(v.current || v.is_current ? 'Current version' : 'Historical version')}</p></article>`).join('')}` : '<p class="p3kd-unavailable">The version service returned no versions.</p>' : '<p class="p3kd-unavailable">Loading recorded versions…</p>';
    if (state.tab === 'access') {
      const available=m.available_to_vishnu!==false;
      const savedLink=m.knowledge_kind==='link'&&m.link_status==='saved_only';
      return `<h2>Access &amp; Privacy</h2><dl class="p3kd-info"><dt>Access class</dt><dd>${esc(item.access_class || 'Not supplied')}</dd><dt>Scope</dt><dd>${esc(m.project_id ? `Project ${m.project_id}` : 'Owner or collection scope; no project ID supplied')}</dd></dl><section class="p3kd-availability"><h3>Availability to Vishnu</h3><p>${available?'This source can appear in Knowledge retrieval and can be used for source analysis or questions.':'This source is excluded from Knowledge retrieval, analysis and source questions.'}</p><button type="button" data-kd-availability aria-pressed="${available}" ${savedLink&&!available?'disabled title="Fetch and index this saved link before enabling it"':''}>${available?'Exclude from Vishnu':'Include in Vishnu'}</button>${savedLink&&!available?'<p class="p3kd-muted">Fetch and index this saved link before enabling it.</p>':''}</section><p class="p3kd-muted">This setting controls Vishnu’s use of the source. It does not change its owner/device access class, stored content, or backup policy.</p>`;
    }
     if (state.tab === 'content') { const chunks = Array.isArray(item.chunks) ? item.chunks : []; const text = item.content || item.text || item.extracted_text || item.body || chunks.map(chunk => chunk.content || '').filter(Boolean).join('\n\n'); return text ? `<h2>${chunks.length ? 'Extracted Source Text' : 'Source Content'}</h2>${chunks.length ? '<p class="p3kd-muted">Text is shown from the source’s indexed chunks.</p>' : ''}${m.available_to_vishnu !== false ? `<form class="p3kd-ask" data-kd-ask><label for="kdSourceQuestion">Ask Vishnu about this source</label><textarea id="kdSourceQuestion" name="question" rows="3" maxlength="2000" required placeholder="What would you like to know from this source?"></textarea><button type="submit">Ask Vishnu</button><p data-kd-ask-status role="status" aria-live="polite">The selected source will be attached as untrusted reference text.</p></form>` : '<p class="p3kd-unavailable">Enable this source for Vishnu in Knowledge before asking questions about it.</p>'}<pre class="p3kd-content">${esc(text)}</pre>` : `<h2>Source Content</h2><p class="p3kd-unavailable">Readable source content is not included in the authorized detail response. Use the source’s existing open/download action when available.</p>`; }
    if (['summary','points'].includes(state.tab)) {
      const result=state.analysis[state.tab];
      return `<h2>${state.tab==='summary'?'AI Summary':'Key Points'}</h2>${state.analysisLoading===state.tab?'<p role="status">Analyzing this source with your configured model…</p>':state.analysisError?`<p class="p3kd-error" role="alert">${esc(state.analysisError)}</p><button type="button" data-kd-analysis-retry>Try again</button>`:result?`<p class="p3kd-muted">Generated from ${esc(title())}${result.truncated?' (first 12,000 characters only)':''}. This is model-generated, not independently verified.</p><pre class="p3kd-content">${esc(result.content||'No analysis was returned.')}</pre>`:'<p class="p3kd-unavailable">Select this tab to generate a source-grounded result with your configured model.</p>'}`;
    }
    if (state.tab === 'citations') {
      const result=state.analysis.citations;
      return `<h2>Source Citations</h2>${state.analysisLoading==='citations'?'<p role="status">Loading indexed source locations…</p>':state.analysisError?`<p class="p3kd-error" role="alert">${esc(state.analysisError)}</p>`:result?result.citations.length?result.citations.map(row=>`<article class="p3kd-version"><b>${esc(row.title)} · ${esc(row.version?'Version '+row.version:'Source')}</b><p>${esc(row.page_start?`Page ${row.page_start}${row.page_end&&row.page_end!==row.page_start?'–'+row.page_end:''}`:'Indexed chunk '+(row.chunk??''))}</p><p>${esc(row.excerpt||'No text excerpt returned.')}</p></article>`).join(''):'<p class="p3kd-unavailable">No indexed chunk citations are available for this source.</p>':'<p class="p3kd-unavailable">Select this tab to load indexed source citations.</p>'}`;
    }
    if (state.tab === 'related') {
      const result=state.analysis.related;
      return `<h2>Related Knowledge</h2>${state.analysisLoading==='related'?'<p role="status">Searching authorized Knowledge sources…</p>':state.analysisError?`<p class="p3kd-error" role="alert">${esc(state.analysisError)}</p>`:result?result.related.length?result.related.map(row=>`<article class="p3kd-version"><b>${esc(row.title)}</b><p>${esc(row.excerpt)}</p></article>`).join(''):'<p class="p3kd-unavailable">No related accessible sources were found.</p>':'<p class="p3kd-unavailable">Select this tab to search accessible Knowledge sources for related material.</p>'}`;
    }
    return `<h2>${esc(({versions:'Recorded versions',access:'Access & Privacy'})[state.tab] || 'Source')}</h2>`;
  }
  async function loadVersions() { const id = state.id; try { const result = await api(`/knowledge/${encodeURIComponent(id)}/versions`); if (id === state.id) state.versions = Array.isArray(result.versions) ? result.versions : []; } catch (error) { if (id === state.id) { state.versions = []; state.error = error?.status === 404 ? 'No version lineage was returned for this source.' : error?.message || 'Source versions could not be loaded.'; } } render(); }
  async function loadAnalysis(id,mode) { if(state.analysis[mode]){render();return} if(state.analysisLoading)return;const epoch=state.epoch;state.analysisLoading=mode;state.analysisError='';render();try{const result=await api(`/knowledge/${encodeURIComponent(id)}/analysis`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({mode})});if(id===state.id&&epoch===state.epoch)state.analysis[mode]=result;}catch(error){if(id===state.id&&epoch===state.epoch)state.analysisError=error?.message||'Source analysis is unavailable.';}if(id===state.id&&epoch===state.epoch){state.analysisLoading='';render();}}
  async function load(id) { const epoch = ++state.epoch; state.id = String(id || ''); state.item = null; state.versions = null; state.analysis = {}; state.analysisLoading=''; state.analysisError=''; state.error = ''; state.loading = true; state.tab = 'content'; const url = new URL(location.href); url.searchParams.set('knowledgeId', state.id); history.replaceState(history.state, '', url); render(); try { const item = await api(`/knowledge/${encodeURIComponent(state.id)}`); if (epoch === state.epoch) state.item = item; } catch (error) { if (epoch === state.epoch) state.error = error?.status === 404 ? 'This source is unavailable or you do not have access.' : error?.message || 'Knowledge source could not be loaded.'; } if (epoch !== state.epoch) return; state.loading = false; render(); }
  async function editTitle() { if (!state.item) return; const value = prompt('Source title', title()); if (value == null || !value.trim() || value.trim() === title()) return; try { await api(`/knowledge/${encodeURIComponent(state.id)}`, {method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:value.trim()})}); await load(state.id); window.showToast?.('Source title updated.'); } catch (error) { state.error = error?.message || 'Source title could not be updated.'; render(); } }
  async function deleteSource() { if (!state.item) return; const message='Delete this Knowledge source? This uses Vishnu’s existing source lifecycle.'; const approved=typeof window.requestConfirmation==='function'?await window.requestConfirmation(message):window.confirm(message); if(!approved)return; try { await api(`/knowledge/${encodeURIComponent(state.id)}?confirm=true`,{method:'DELETE'}); window.showToast?.('Knowledge source deleted.'); const url=new URL(location.href);url.searchParams.delete('knowledgeId');history.pushState({},'',url);window.openModule('knowledge'); } catch (error) { state.error = error?.message || 'Source could not be deleted.'; render(); } }
  const priorDetail = window.openKnowledgeDetail;
  window.openKnowledgeDetail = async id => {
    const item = await api(`/knowledge/${encodeURIComponent(id)}`);
    if (item?.metadata?.knowledge_kind === 'note' && typeof priorDetail === 'function') return priorDetail(id);
    await window.openModule('knowledge-source'); await load(id);
  };
  const priorModule = window.openModule;
  window.openModule = async function(name) { if (name !== 'knowledge-source') return priorModule.call(this,name); const result = await priorModule.call(this,'knowledge'); const id = new URL(location.href).searchParams.get('knowledgeId'); if (id) await load(id); else render(); return result; };
  window.addEventListener('popstate', () => { const id = new URL(location.href).searchParams.get('knowledgeId'); if (id) load(id); });
})();
