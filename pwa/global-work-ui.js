(() => {
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const cap = value => String(value || 'unknown').toLowerCase().replaceAll('_', ' ').replace(/\b\w/g, char => char.toUpperCase());
  const activeStates = new Set(['RUNNING','VERIFYING','RECOVERING','RETRYING']);
  const priorityStates = new Set(['WAITING_APPROVAL','BLOCKED','UNCERTAIN','FAILED','RECOVERY_REQUIRED']);
  const sectionNavigation = () => `<button type="button" class="ui-button" data-live-work-home>Home</button><button type="button" class="ui-button" data-live-work-workflows>Workflows</button>`;
  function bindSectionNavigation(host){
    host.querySelector('[data-live-work-home]')?.addEventListener('click',()=>window.openModule('home'));
    host.querySelector('[data-live-work-workflows]')?.addEventListener('click',()=>window.openModule('workflows'));
  }

  async function load() {
    const host = document.getElementById('moduleBody');
    if (!host) return;
    host.innerHTML = '<main class="section-page global-work-page"><h1>Live work</h1><p>Loading canonical WorkOrders…</p></main>';
    try {
      const summary = await window.vishnuChatBridge.api('/work/summary');
      const counts = summary.counts || {};
      const orders = Array.isArray(summary.work_orders) ? summary.work_orders : [];
      const projects = Array.isArray(summary.projects) ? summary.projects : [];
      const projectNames = new Map(projects.map(project => [String(project.project_id), project.project_name]));
      const stat = (label, value) => `<article class="global-work-stat"><strong>${Number(value || 0)}</strong><span>${label}</span></article>`;
      const rows = orders.map(order => {
        const status = String(order.status || 'UNKNOWN').toUpperCase();
        const stateClass = priorityStates.has(status) ? 'attention' : activeStates.has(status) ? 'active' : status === 'COMPLETED' ? 'complete' : '';
        const projectName = order.project_name || projectNames.get(String(order.project_id)) || 'Project';
        return `<article class="global-work-order"><div class="global-work-order-copy"><span class="global-work-status ${stateClass}">${escape(cap(status))}</span><h2>${escape(order.title || order.objective || 'Untitled WorkOrder')}</h2><p>${escape(order.objective || 'No objective recorded.')}</p><small>${escape(projectName)} · ${escape(cap(order.worker_type || 'unassigned'))}${order.requested_tool ? ` · ${escape(order.requested_tool)}` : ''}</small></div><button type="button" class="ui-button" data-live-work-project="${escape(order.project_id)}">Open project work</button></article>`;
      }).join('');
      host.innerHTML = `<main class="section-page global-work-page"><header class="global-work-header"><div><h1>Live work</h1><p>Canonical WorkOrders across your Projects. Status comes from Vishnu’s work runtime.</p></div><div class="global-work-header-actions">${sectionNavigation()}<button type="button" class="ui-button" data-live-work-refresh>Refresh</button></div></header><section class="global-work-stats" aria-label="Work summary">${stat('Active',counts.active)}${stat('Waiting approval',counts.waiting_approval)}${stat('Needs attention',counts.blocked)}${stat('Ready',counts.ready)}${stat('Completed',counts.completed)}</section><p class="global-work-living" role="status">${escape(summary.living?.detail || 'Work status is available.')}</p><section class="global-work-list" aria-label="WorkOrders">${rows || '<div class="section-empty"><strong>No canonical WorkOrders are available.</strong><p>Create or plan work from a Project to see its governed WorkOrders here.</p></div>'}</section><p class="global-work-authority">Read-only overview · consequential actions remain in the Project Work controls and their existing approval gates.</p></main>`;
      bindSectionNavigation(host);
      host.querySelector('[data-live-work-refresh]')?.addEventListener('click', load);
      host.querySelectorAll('[data-live-work-project]').forEach(button => button.addEventListener('click', async () => {
        const projectId = button.dataset.liveWorkProject;
        if (!projectId) return;
        await window.openModule('projects');
        if (typeof window.openProject === 'function') await window.openProject(projectId, 'live');
      }));
    } catch (error) {
      host.innerHTML = `<main class="section-page global-work-page"><header class="global-work-header"><div><h1>Live work</h1><p>Canonical WorkOrders across your Projects.</p></div><div class="global-work-header-actions">${sectionNavigation()}<button type="button" class="ui-button" data-live-work-retry>Retry</button></div></header><section class="section-empty" role="alert"><strong>${escape(error?.message || 'Live work is unavailable.')}</strong></section></main>`;
      bindSectionNavigation(host);
      host.querySelector('[data-live-work-retry]')?.addEventListener('click', load);
    }
  }
  window.vishnuGlobalWork = { load };
})();
