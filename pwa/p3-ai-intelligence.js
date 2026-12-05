/* P3-01 intelligence controls backed by the authenticated owner summary API. */
(() => {
  const esc = value => window.escapeHtml(String(value ?? ''));
  const api = (path, options) => window.api(path, options);
  const root = () => document.getElementById('moduleBody');
  let data = null, error = '', busy = false, tab = 'overview';
  const tabs = ['Overview', 'Models', 'Providers', 'Routing', 'Reasoning', 'Tools & Agents', 'Usage & Costs', 'Advanced'];
  function render() {
    const node = root(); if (!node) return;
    const settings = data?.settings || {};
    const performance = Array.isArray(data?.performance) ? data.performance : [];
    node.innerHTML = `<section class="p3ai-page"><header class="p3ai-head"><div><span>VISHNU · PHASE 3</span><h1>AI Intelligence &amp; Models</h1><p>Manage supported intelligence behavior and inspect real runtime performance.</p></div><button type="button" data-ai-refresh>Refresh</button></header><nav class="p3ai-tabs" aria-label="AI intelligence sections">${tabs.map(label => `<button type="button" data-ai-tab="${esc(label)}" aria-current="${tab === label.toLowerCase() ? 'page' : 'false'}">${esc(label)}</button>`).join('')}</nav>${error ? `<div class="p3ai-error" role="alert">${esc(error)} <button type="button" data-ai-refresh>Retry</button></div>` : ''}${!data ? '<div class="p3ai-empty" role="status">Loading owner-controlled intelligence settings…</div>' : ['models','providers','routing','tools & agents'].includes(tab) ? managementMarkup() : `<div class="p3ai-grid"><section class="p3ai-card p3ai-main"><h2>${tab === 'usage & costs' ? 'Model Performance' : tab === 'advanced' ? 'Advanced Intelligence' : 'Intelligence Settings'}</h2>${tab === 'usage & costs' ? performanceMarkup(performance) : `<p class="p3ai-note">These settings constrain Vishnu’s reasoning and recommendations. They do not grant tools, permissions or approval authority.</p><form data-ai-settings><label class="p3ai-toggle"><span><b>Intelligence layer</b><small>Allow the configured reasoning layer to apply these settings.</small></span><input type="checkbox" name="enabled" ${settings.enabled ? 'checked' : ''}></label><label>Reasoning mode<select name="mode">${['standard','smart','deep','offline'].map(value => `<option value="${value}" ${settings.mode === value ? 'selected' : ''}>${value[0].toUpperCase()+value.slice(1)}</option>`).join('')}</select></label><label>Latency preference<select name="latency_preference">${['fast','balanced','quality'].map(value => `<option value="${value}" ${settings.latency_preference === value ? 'selected' : ''}>${value[0].toUpperCase()+value.slice(1)}</option>`).join('')}</select></label><label>Maximum models per request<input name="max_models" type="number" min="1" max="5" value="${esc(settings.max_models || 1)}"></label><label class="p3ai-toggle"><span><b>Automatic escalation</b><small>Allow supported requests to use the configured escalation policy.</small></span><input name="auto_escalation" type="checkbox" ${settings.auto_escalation ? 'checked' : ''}></label><label class="p3ai-toggle"><span><b>Verification</b><small>Use configured response verification where available.</small></span><input name="verification_enabled" type="checkbox" ${settings.verification_enabled ? 'checked' : ''}></label><label class="p3ai-toggle"><span><b>Performance learning</b><small>Record governed performance signals for recommendations.</small></span><input name="performance_learning" type="checkbox" ${settings.performance_learning ? 'checked' : ''}></label><label>Maximum cost per request<input name="max_cost_per_request" type="number" min="0.01" step="0.01" value="${settings.max_cost_per_request == null ? '' : esc(settings.max_cost_per_request)}" placeholder="No limit set"></label><button class="p3ai-save" type="submit" ${busy ? 'disabled' : ''}>${busy ? 'Saving…' : 'Save Changes'}</button><span class="p3ai-form-status" aria-live="polite"></span></form>`}</section><aside class="p3ai-card"><h2>Live runtime</h2>${runtimeMarkup(data.runtime)}<hr><h3>Provider management</h3><p class="p3ai-note">Provider connection and model credentials are managed by the secure Owner Controls provider screen. Routing policy is visible in Models &amp; Intelligence settings.</p><button type="button" data-open-settings>Open Models &amp; Intelligence Settings</button><button type="button" data-open-providers>Open AI Providers</button></aside></div>`}<p class="p3ai-footnote">Performance and runtime details are shown only when the backend returns them. Costs and usage are unavailable unless recorded by the runtime.</p></section>`;
    node.querySelectorAll('[data-ai-refresh]').forEach(button => button.onclick = load);
    node.querySelectorAll('[data-ai-tab]').forEach(button => button.onclick = () => { tab = button.dataset.aiTab.toLowerCase(); if (['models','routing'].includes(tab)) { openModelSettings(); return; } if (tab === 'providers') { openOwnerProviders(); return; } render(); });
    node.querySelector('[data-ai-settings]')?.addEventListener('submit', save);
    node.querySelector('[data-open-settings]')?.addEventListener('click', openModelSettings);
    node.querySelector('[data-open-providers]')?.addEventListener('click', openOwnerProviders);
    node.querySelector('[data-ai-open-tools]')?.addEventListener('click', () => window.openModule('tools'));
    node.querySelector('[data-ai-open-agents]')?.addEventListener('click', () => location.assign('/web/agents.html'));
  }
  function managementMarkup() {
    if (tab === 'tools & agents') return `<div class="p3ai-grid"><section class="p3ai-card p3ai-main"><h2>Tools &amp; Agent Workforce</h2><p class="p3ai-note">Tools and agent execution are separate owner-controlled surfaces. Open their canonical screens to review connected capabilities, permissions and live instances.</p><button type="button" data-ai-open-tools>Open Apps &amp; Tools</button><button type="button" data-ai-open-agents>Open Agent Workforce</button></section><aside class="p3ai-card"><h2>Authority boundary</h2><p class="p3ai-note">This page does not grant capabilities or start agent work. Existing tool approvals and work controls remain in effect.</p></aside></div>`;
    const providers = tab === 'providers';
    if (providers && document.body.classList.contains('direct-home-dev')) {
      return `<div class="p3ai-grid"><section class="p3ai-card p3ai-main"><h2>AI Providers</h2><p class="p3ai-note" role="status">Provider credentials remain protected in Direct Home. Open Vishnu in normal signed-in mode to manage provider connections.</p></section><aside class="p3ai-card"><h2>Current runtime</h2>${runtimeMarkup(data?.runtime)}</aside></div>`;
    }
    const title = providers ? 'AI Providers' : tab === 'routing' ? 'Model Routing' : 'Models';
    const destination = providers ? 'Owner Controls → AI Providers' : 'Settings → Models & Intelligence';
    return `<div class="p3ai-grid"><section class="p3ai-card p3ai-main"><h2>${title}</h2><p class="p3ai-note">${providers ? 'Add or manage provider credentials in the secure Owner Controls provider workspace.' : 'Inspect the configured model list and local-first routing policy in Settings. Provider secrets stay on the server.'}</p><button type="button" data-ai-open-${providers?'providers':'settings'}>Open ${destination}</button></section><aside class="p3ai-card"><h2>Current runtime</h2>${runtimeMarkup(data?.runtime)}</aside></div>`;
  }
  async function openModelSettings() { await window.openModule('settings'); await window.renderSettings?.('models'); }
  async function openOwnerProviders() {
    if (document.body.classList.contains('direct-home-dev')) { render(); return; }
    history.replaceState(history.state,'',location.pathname+location.search+'#owner-controls/providers');
    await window.openModule('owner');
  }
  function runtimeMarkup(runtime) {
    if (!runtime || typeof runtime !== 'object' || !Object.keys(runtime).length) return '<p class="p3ai-note">Runtime status is not available.</p>';
    const entries = Object.entries(runtime).filter(([, value]) => ['string','number','boolean'].includes(typeof value));
    return entries.length ? `<dl>${entries.slice(0, 12).map(([key, value]) => `<dt>${esc(key.replace(/_/g,' '))}</dt><dd>${esc(value)}</dd>`).join('')}</dl>` : '<p class="p3ai-note">No runtime status fields were supplied.</p>';
  }
  function performanceMarkup(rows) {
    if (!rows.length) return '<div class="p3ai-empty">No model performance records are available for this account yet.</div>';
    return `<div class="p3ai-performance">${rows.map(row => `<article><b>${esc(row.model_id || row.model || 'Model')}</b><span>${esc(row.provider_id || row.provider || 'Provider not supplied')}</span><small>${Object.entries(row).filter(([key, value]) => !['model_id','model','provider','provider_id'].includes(key) && ['string','number','boolean'].includes(typeof value)).slice(0,5).map(([key,value]) => `${esc(key.replace(/_/g,' '))}: ${esc(value)}`).join(' · ')}</small></article>`).join('')}</div>`;
  }
  async function load() { error = ''; data = null; render(); try { data = await api('/owner/intelligence/summary'); } catch (e) { error = e?.status === 403 ? 'This device is not allowed to view owner intelligence settings.' : e?.status === 401 ? 'Sign in again to view intelligence settings.' : e?.message || 'Intelligence settings are unavailable.'; } render(); }
  async function save(event) {
    event.preventDefault(); const form = event.currentTarget, status = form.querySelector('.p3ai-form-status'); const values = new FormData(form);
    const payload = { enabled: form.elements.enabled.checked, mode: values.get('mode'), latency_preference: values.get('latency_preference'), max_models: Number(values.get('max_models')), auto_escalation: form.elements.auto_escalation.checked, verification_enabled: form.elements.verification_enabled.checked, performance_learning: form.elements.performance_learning.checked, max_cost_per_request: String(values.get('max_cost_per_request') || '').trim() ? Number(values.get('max_cost_per_request')) : null };
    busy = true; status.textContent = 'Saving…'; render();
    try { await api('/owner/intelligence/settings', { method:'PATCH', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload) }); await load(); window.showToast?.('Intelligence settings saved.'); }
    catch (e) { error = e?.message || 'Settings could not be saved.'; await load(); window.showToast?.(error); }
    finally { busy = false; render(); }
  }
  const previous = window.openModule;
  window.openModule = async function(name) { const result = await previous.call(this, name); if (name === 'ai-intelligence') await load(); return result; };
})();
