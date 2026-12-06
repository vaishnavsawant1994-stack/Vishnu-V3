const CACHE='personal-ai-iphone-v95';
const SHELL=[
  '/iphone/','/iphone/manifest.webmanifest','/iphone/genesis.css','/iphone/first-run.js','/iphone/first-run-actions.js','/iphone/genesis-welcome.css','/iphone/genesis-neural-sphere.js','/iphone/genesis-identity.css','/iphone/genesis-identity.js','/iphone/genesis-security.css','/iphone/genesis-security.js','/iphone/genesis-recovery.css','/iphone/genesis-recovery.js','/iphone/genesis-login.css','/iphone/genesis-login.js','/iphone/genesis-connect.css','/iphone/genesis-connect.js','/iphone/genesis-recovery-options.css','/iphone/genesis-recovery-options.js','/iphone/genesis-verification.css','/iphone/genesis-verification.js','/iphone/recovery-complete.css','/iphone/recovery-complete.js','/iphone/neural-sphere.js','/iphone/runtime-assistant.css','/iphone/runtime-assistant.js','/iphone/campaign-demo.css','/iphone/campaign-demo.js','/iphone/campaign-demo-data.js','/iphone/global-search.css','/iphone/global-search.js','/iphone/global-work-ui.css','/iphone/global-work-ui.js','/iphone/p207-notifications.css','/iphone/p207-notifications.js','/iphone/command-center.css','/iphone/command-center.js','/iphone/workspaces-ui.css','/iphone/workspaces-ui.js','/iphone/sensorium-console.css','/iphone/sensorium-console.js','/iphone/p203-today.css','/iphone/p203-today.js','/iphone/p204-live-voice.css','/iphone/p204-live-voice.js','/iphone/p205-conversation-history.css','/iphone/p205-conversation-history.js','/iphone/p202d-workspace-conversation.css','/iphone/p202d-workspace-conversation.js',
  '/iphone/assets/genesis/avatar-blue.svg','/iphone/assets/genesis/avatar-mountain.svg','/iphone/assets/genesis/avatar-forest.svg','/iphone/assets/genesis/avatar-horizon.svg',
  '/iphone/assets/genesis/vishnu-core.png','/iphone/assets/genesis/cosmic-desktop.png','/iphone/assets/genesis/cosmic-mobile.png','/iphone/projects-workspace.css','/iphone/projects-workspace.js',
  '/iphone/reference-home.css','/iphone/reference-home.js','/iphone/p2-home.css','/iphone/p2-home.js','/iphone/vishnu-os-workspaces.css','/iphone/vishnu-os-workspaces.js','/iphone/p202-personal-chat.css','/iphone/p202-personal-chat.js','/iphone/p202b-work-conversation.css','/iphone/p202b-work-conversation.js','/iphone/p202c-project-conversation.css','/iphone/p202c-project-conversation.js',
  '/iphone/projects-workspace-views.css','/iphone/projects-workspace-views.js','/iphone/home-chat-redesign.js',
  '/iphone/home-chat-redesign-core.js','/iphone/chat-experience.css','/iphone/chat-experience.js',
  '/iphone/chat-context-owner.js','/iphone/adaptive-composer.js','/iphone/projects-work-runtime.js','/iphone/project-autonomy-controls.js',
  '/iphone/projects-work-visualization-runtime.js','/iphone/workorder-detail.js','/iphone/global-work-awareness.js',
  '/iphone/work-attention-center.js','/iphone/owner-controls.css','/iphone/owner-controls.js',
  '/iphone/agent-workforce-entry.js','/iphone/agents.html','/iphone/agents-workforce.css',
  '/iphone/agents-workforce.js','/iphone/agents-workforce-work-mode.js','/iphone/data-plane-cache.js',
  '/iphone/reference-pages.js','/iphone/memory-experiences.js','/iphone/p3-memory-library.js',
  '/iphone/p3-ai-intelligence.js','/iphone/p3-knowledge-library.js','/iphone/p3-files-library.js',
  '/iphone/knowledge-notes.js','/iphone/p307-file-preview.js','/iphone/p3-memory-details.js',
  '/iphone/p3-knowledge-details.js','/iphone/voice-lab.js','/iphone/skills-lab.js',
  '/iphone/our-products-entry.js','/iphone/visualize-workspace.js','/iphone/visualize-sources.js',
  '/iphone/visualize-advanced.js','/iphone/v1-runtime.js',
  '/iphone/reference-pages.css','/iphone/memory-experiences.css','/iphone/p3-memory-library.css',
  '/iphone/p3-ai-intelligence.css','/iphone/voice-lab.css','/iphone/skills-lab.css',
  '/iphone/p3-knowledge-library.css','/iphone/p3-files-library.css','/iphone/knowledge-notes.css',
  '/iphone/responsive-fit.css','/iphone/p307-file-preview.css','/iphone/p3-memory-details.css',
  '/iphone/p3-knowledge-details.css','/iphone/visualize-workspace.css','/iphone/visualize-sources.css',
  '/iphone/visualize-advanced.css','/iphone/workflow-budget-ui.js','/iphone/connector-ui.js',
  '/iphone/owner-intelligence-ui.js','/iphone/owner-engineering-ui.js','/iphone/owner-release-ui.js',
  '/iphone/portable-intelligence-ui.js','/iphone/self-improvement-ui.js','/iphone/capability-forge-ui.js'
];
const SHELL_SET=new Set(SHELL);

self.addEventListener('install',event=>event.waitUntil(
  caches.open(CACHE).then(cache=>cache.addAll(SHELL)).then(()=>self.skipWaiting())
));

self.addEventListener('activate',event=>event.waitUntil(
  caches.keys()
    .then(keys=>Promise.all(keys.filter(k=>k!==CACHE).map(k=>caches.delete(k))))
    .then(()=>self.clients.claim())
));

function noStore(response){
  const cacheControl=(response.headers.get('cache-control')||'').toLowerCase();
  const dataPolicy=(response.headers.get('x-vishnu-data-policy')||'').toLowerCase();
  return cacheControl.includes('no-store') || dataPolicy==='device_only' || response.headers.get('x-vishnu-no-persist')==='1';
}

self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url);
  if(event.request.method!=='GET' || url.origin!==self.location.origin) return;

  // API/data requests are never written to Cache Storage. Permitted continuation
  // metadata is handled by the bounded IndexedDB data-plane cache in page code.
  if(url.pathname.startsWith('/iphone/api/') || url.pathname.startsWith('/web/api/') || url.pathname.startsWith('/api/')) return;

  if(!SHELL_SET.has(url.pathname)) return;

  // Return an installed shell asset immediately. A network-first fetch can
  // leave deferred scripts pending for seconds after a local server outage,
  // which prevents the cached Home app from booting. Refresh allowlisted
  // static assets in the background; owner APIs never enter this path.
  const refresh=fetch(event.request,{cache:'no-store'}).then(response=>{
    if(response.ok && !noStore(response)){
      const copy=response.clone();
      return caches.open(CACHE).then(cache=>cache.put(event.request,copy)).then(()=>response);
    }
    return response;
  });
  event.waitUntil(refresh.then(()=>undefined).catch(()=>{}));
  event.respondWith(caches.match(event.request).then(cached=>{
    if(cached)return cached;
    return refresh.catch(()=>{
      if(event.request.mode==='navigate'){
        return caches.match(new URL('/web/',self.location.origin).href)
          .then(root=>root||caches.match(new URL('/iphone/',self.location.origin).href));
      }
      throw new TypeError('This Vishnu shell asset is unavailable while offline.');
    });
  }));
});
