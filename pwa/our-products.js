(()=>{
  'use strict';
  const $=selector=>document.querySelector(selector);
  const $$=selector=>[...document.querySelectorAll(selector)];
  const state={products:[],summary:{},activity:[],type:'all',sort:'recent',query:'',includeArchived:false,detail:null,detailTab:'overview',promotionProjects:[],componentCapabilities:[],runtimePreview:{enabled:false,local_model_ready:false}};
  const labels={ai_employee:'AI Employee',agent:'Agent',agent_team:'Agent Team',automation:'Automation',workflow:'Workflow',tool:'Tool',knowledge_assistant:'Knowledge Assistant',integration:'Integration',business_system:'Business System',custom:'Custom Product'};
  const platformLabels={web:'Web',pwa:'PWA',android:'Android',ios:'iOS',windows:'Windows',macos:'Mac',linux:'Linux',docker:'Server',api:'API',worker:'Worker'};
  const localBuildTargets=new Set(['web','pwa','api','worker']);
  const aiLabels={disabled:'AI: Disabled',client_api:'AI: Client-owned',managed:'AI: Our Managed AI',local:'AI: Local / self-hosted',hybrid:'AI: Hybrid'};
  const icons={ai_employee:'♙',agent:'◇',agent_team:'♙',automation:'⚙',workflow:'⌁',tool:'⌘',knowledge_assistant:'▤',integration:'↔',business_system:'▦',custom:'⬡'};
  const esc=value=>String(value??'').replace(/[&<>'"]/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[char]));
  let loadEpoch=0,detailEpoch=0;

  async function api(path,options={}){
    const response=await fetch(`/iphone/api/products${path}`,{credentials:'same-origin',headers:{'Content-Type':'application/json',...(options.headers||{})},...options});
    if(response.status===204)return null;
    let body=null;
    try{body=await response.json()}catch{body={detail:`Request failed (${response.status})`}}
    if(!response.ok)throw new Error(typeof body?.detail==='string'?body.detail:`Request failed (${response.status})`);
    return body;
  }

  async function projectsApi(path){
    const response=await fetch(`/iphone/api/projects${path}`,{credentials:'same-origin',headers:{Accept:'application/json'}});
    let body=null;try{body=await response.json()}catch{body={detail:`Request failed (${response.status})`}}
    if(!response.ok)throw new Error(typeof body?.detail==='string'?body.detail:`Request failed (${response.status})`);
    return body;
  }

  async function loadPromotionProjects(){
    const form=$('#convertForm'),select=form.elements.project_id,status=$('#convertStatus'),submit=form.querySelector('[type="submit"]');
    select.disabled=true;submit.disabled=true;status.setAttribute('role','status');status.textContent='Loading eligible Projects…';
    select.innerHTML='<option value="">Loading Projects…</option>';
    try{
      const [projectData,productData]=await Promise.all([projectsApi('?status=all'),api('?include_archived=false')]);
      const promoted=new Set((productData.products||[]).map(product=>product.source_project_id).filter(Boolean));
      state.promotionProjects=(projectData.projects||[]).filter(project=>project.id&&!promoted.has(project.id));
      select.innerHTML=state.promotionProjects.length
        ?'<option value="">Choose a Project…</option>'+state.promotionProjects.map(project=>`<option value="${esc(project.id)}">${esc(project.name||'Untitled Project')} · ${esc(statusLabel(project.status||'active'))}</option>`).join('')
        :'<option value="">No unpromoted Projects available</option>';
      select.disabled=!state.promotionProjects.length;submit.disabled=!state.promotionProjects.length;
      status.textContent=state.promotionProjects.length?`${state.promotionProjects.length} eligible Project${state.promotionProjects.length===1?'':'s'}.`:((projectData.projects||[]).length?'Every active Project is already linked to a Product.':'Create a Project before promoting it.');
    }catch(error){
      state.promotionProjects=[];select.innerHTML='<option value="">Projects could not be loaded</option>';status.textContent=error.message||'Projects could not be loaded.';status.setAttribute('role','alert');
    }
  }

  function notice(message,error=false){
    const node=$('#message');node.textContent=message;node.classList.toggle('error',error);node.classList.remove('hidden');
    clearTimeout(notice.timer);notice.timer=setTimeout(()=>node.classList.add('hidden'),4500);
  }

  function statusLabel(value){return String(value||'').replaceAll('_',' ').replace(/\b\w/g,char=>char.toUpperCase())}
  function timeAgo(value){
    if(!value)return '—'; const stamp=new Date(value); if(Number.isNaN(stamp.getTime()))return value;
    const seconds=Math.max(0,Math.floor((Date.now()-stamp.getTime())/1000));
    if(seconds<60)return 'just now'; if(seconds<3600)return `${Math.floor(seconds/60)}m ago`; if(seconds<86400)return `${Math.floor(seconds/3600)}h ago`; return `${Math.floor(seconds/86400)}d ago`;
  }

  function renderSummary(){
    const s=state.summary||{};
    $('#metricTotal').textContent=s.total??0;$('#metricDevelopment').textContent=s.development??0;$('#metricReady').textContent=s.ready??0;
    $('#metricLive').textContent=s.live??0;$('#metricClients').textContent=s.clients??0;$('#metricAttention').textContent=s.needs_attention??0;
  }

  function productCard(product){
    const archived=product.status==='archived';
    const targets=(product.targets||[]).filter(item=>item.enabled).map(item=>`<span class="chip">${esc(platformLabels[item.target]||item.target)}</span>`).join('');
    return `<article class="product-card" data-product-id="${esc(product.id)}">
      <div class="card-head"><div class="card-title-wrap"><span class="product-avatar">${icons[product.product_type]||'⬡'}</span><div class="card-title"><h3>${esc(product.name)}</h3><small>${esc(labels[product.product_type]||product.product_type)}</small></div></div><span class="status ${esc(product.status)}">${esc(statusLabel(product.status))}</span></div>
      <p class="description">${esc(product.description||'No description yet. Open the product to configure its purpose and components.')}</p>
      <div class="meta"><span>▣ Client <b>${esc(product.client_name||'Internal use')}</b></span><span>◇ Version <b>${esc(product.version)}</b></span><span>◫ Components <b>${Number(product.component_count||0)}</b></span></div>
      <div class="chips">${targets||'<span class="chip">No delivery target</span>'}</div>
      <div class="ai-strip">${esc(aiLabels[product.ai_mode]||product.ai_mode)}</div>
      <div class="card-footer"><button class="open" data-action="open">Open</button><button data-action="manifest">Manifest</button>${archived?'<button data-action="restore">Restore</button>':'<button data-action="edit">Edit</button><button data-action="archive">Archive</button>'}</div>
    </article>`;
  }

  function renderProducts(){
    const grid=$('#productGrid'),empty=$('#emptyState');
    grid.innerHTML=state.products.map(productCard).join('');
    const noProducts=state.products.length===0;grid.classList.toggle('hidden',noProducts);empty.classList.toggle('hidden',!noProducts);
    $('#emptyTitle').textContent=state.includeArchived?'No archived products':'No products yet';
    $('#emptyDescription').textContent=state.includeArchived?'Archived products will appear here so you can restore them.':'Create a product from scratch, start from a client request, or promote an existing Vishnu project.';
    $('#emptyCreate').classList.toggle('hidden',state.includeArchived);
  }

  function renderActivity(){
    const node=$('#activityList');
    if(!state.activity.length){node.innerHTML='<p class="muted">No product activity yet.</p>';return}
    node.innerHTML=state.activity.slice(0,8).map(item=>`<div class="activity-item"><span class="activity-dot"></span><span><b>${esc(item.product_name||'Product')}</b> ${esc(item.message)}</span><time>${esc(timeAgo(item.created_at))}</time></div>`).join('');
  }

  async function load(){
    const epoch=++loadEpoch;
    try{
      const params=new URLSearchParams({q:state.query,product_type:state.type,sort:state.sort,include_archived:String(state.includeArchived)});
      const [products,summary,activity,runtimePreview]=await Promise.all([api(`?${params}`),api('/summary'),api('/activity?limit=30'),api('/runtime-preview/status').catch(()=>({enabled:false,local_model_ready:false}))]);
      if(epoch!==loadEpoch)return;
      state.products=products.products||[];state.summary=summary.summary||{};state.activity=activity.activity||[];state.runtimePreview=runtimePreview||{enabled:false,local_model_ready:false};
      renderProducts();renderSummary();renderActivity();
    }catch(error){
      if(epoch!==loadEpoch)return;
      $('#productGrid').innerHTML='';$('#emptyState').classList.add('hidden');
      notice(error.message==='This browser is not trusted or its session was revoked'?'Open this page from a trusted Vishnu owner session.':error.message,true);
    }
  }

  async function refreshDetail(productId,tab=state.detailTab){
    const requestedId=String(productId),epoch=++detailEpoch,requestedTab=tab,body=await api(`/${encodeURIComponent(requestedId)}`);
    if(epoch!==detailEpoch)return;
    const activeTab=state.detail?.product.id===requestedId?state.detailTab:requestedTab;
    state.detail=body;state.detailTab=activeTab;renderDetail();
  }
  async function openProductDetail(productId){
    await refreshDetail(productId,'overview');
    $('#detailDialog').showModal();
  }

  function renderOverview(product){
    const targets=(product.targets||[]).filter(item=>item.enabled).map(item=>platformLabels[item.target]||item.target).join(', ')||'None configured';
    return `<div class="detail-section"><div class="detail-grid">
      <div class="detail-tile"><small>Status</small><strong>${esc(statusLabel(product.status))}</strong></div>
      <div class="detail-tile"><small>Version</small><strong>${esc(product.version)}</strong></div>
      <div class="detail-tile"><small>Client</small><strong>${esc(product.client_name||'Internal use')}</strong></div>
      <div class="detail-tile"><small>AI mode</small><strong>${esc(statusLabel(product.ai_mode))}</strong></div>
      <div class="detail-tile"><small>Platforms</small><strong>${esc(targets)}</strong></div>
      <div class="detail-tile"><small>Components</small><strong>${Number(product.component_count||0)}</strong></div>
    </div><div class="detail-tile"><small>Description</small><strong>${esc(product.description||'No description yet.')}</strong></div>
    ${product.source_project_id?`<div class="detail-tile"><small>Source project</small><strong>${esc(product.source_project_id)}</strong></div>`:''}</div>`;
  }

  function renderAI(product){
    const p=product.ai_policy||{},mode=product.ai_mode||p.mode||'disabled';
    const hybridRoutes=Array.isArray(p.routes)&&p.routes.length?p.routes:[{id:'primary',mode:'managed',capabilities:[]}];
    const row=(forMode,title,help,control)=>'<div class="setting-row"'+(forMode?' data-ai-mode-field="'+forMode+'" hidden':'')+'><div><b>'+title+'</b><div class="muted">'+help+'</div></div>'+control+'</div>';
    const input=(id,label,value,placeholder,type='text')=>'<input id="'+id+'" aria-label="'+label+'" type="'+type+'"'+(type==='number'?' min="0" step="0.01"':'')+' value="'+esc(value||'')+'" placeholder="'+placeholder+'">';
    const modes=[['disabled','No AI'],['client_api','Client provides API'],['managed','Our managed AI'],['local','Local / self-hosted'],['hybrid','Hybrid']];
    const modeSelect='<select id="aiMode" aria-label="AI mode">'+modes.map(item=>'<option value="'+item[0]+'"'+(mode===item[0]?' selected':'')+'>'+item[1]+'</option>').join('')+'</select>';
    return '<div class="detail-section"><div class="warning">Product AI settings are saved as a validated runtime policy. Client credentials and local endpoints must use server-managed references; raw secrets are never stored in the Product manifest.</div>'+
      row('', 'AI mode','Who provides model intelligence for this product.',modeSelect)+
      row('client_api','Provider','Provider identifier, such as openai, anthropic, gemini or openrouter.',input('aiProvider','AI provider',p.provider,'openai'))+
      row('client_api','Preferred model','The model used by the configured client provider.',input('aiModel','Preferred model',p.model,'Model name'))+
      row('client_api','Encrypted secret reference','Required vault reference. Do not enter an API key.',input('aiSecretRef','Encrypted secret reference',p.secret_ref,'vault://client/acme/provider'))+
      row('client_api','Provider endpoint (optional)','Compatible gateway URL. Credentials remain in the vault.',input('aiEndpoint','Provider endpoint',p.endpoint,'https://provider.example/v1'))+
      row('managed','Managed route','Named route configured by the Vishnu runtime.',input('aiRoute','Managed route',p.route||'default','default'))+
      row('managed','Monthly budget (optional)','A spending ceiling for this Product managed AI use.',input('aiMonthlyBudget','Monthly budget',p.monthly_budget??'','0.00','number'))+
      row('local','Local endpoint reference','Required server-managed reference to an approved local model endpoint.',input('aiEndpointRef','Local endpoint reference',p.endpoint_ref,'runtime://local/default'))+
      row('local','Preferred local model','Use auto to select a compatible local model.',input('aiLocalModel','Preferred local model',p.model||'auto','auto'))+
      row('hybrid','Hybrid routes (JSON)','Each route needs an id and mode. Client routes require a vault reference; local routes require an endpoint reference.','<textarea id="aiRoutes" aria-label="Hybrid routes JSON" rows="8" spellcheck="false">'+esc(JSON.stringify(hybridRoutes,null,2))+'</textarea>')+
      row('hybrid','Fallback route','Must match one of the configured route IDs.',input('aiFallbackRoute','Fallback route',p.fallback_route||hybridRoutes[0]?.id||'primary','primary'))+
      '<div id="aiPolicyError" class="message error hidden" role="alert"></div><button class="button primary" id="saveAI">Save AI policy</button></div>';
  }

  function syncAIModeFields(){
    const mode=$('#aiMode')?.value;
    $$('[data-ai-mode-field]').forEach(row=>{row.style.display=row.dataset.aiModeField===mode?'':'none'});
  }

  function renderPlatforms(product){
    const enabled=new Set((product.targets||[]).filter(item=>item.enabled).map(item=>item.target));
    return `<div class="detail-section"><p class="muted">Choose where this product is intended to run. Web, PWA, API and Worker have verified runtime-bundle builders. Native mobile/desktop selections do not claim a signed binary exists until their platform runner and signing flow qualify it.</p><div class="platform-list">${Object.entries(platformLabels).map(([value,label])=>`<label class="platform-toggle"><input type="checkbox" data-platform="${value}" ${enabled.has(value)?'checked':''}><span><b>${esc(label)}</b></span></label>`).join('')}</div><button class="button primary" id="savePlatforms">Save platforms</button></div>`;
  }

  function renderComponents(components,product){
    const localPolicy=product?.ai_mode==='local'&&String(product?.ai_policy?.endpoint_ref||'').startsWith('runtime://local/');
    const previewReady=state.runtimePreview.enabled&&state.runtimePreview.local_model_ready&&localPolicy;
    const previews=previewReady?components.map(component=>{
      const instructions=String(component.config?.instructions||'').trim();
      return `<div class="detail-tile"><b>Local preview · ${esc(component.name)}</b><p class="muted">Draft only. Uses the local model, has no tools or action authority, and is not saved.</p>${instructions?`<label>Preview input<textarea data-preview-prompt="${esc(component.id)}" maxlength="4000" rows="4" placeholder="Give the component a sample input"></textarea></label><button class="button secondary" data-preview-component="${esc(component.id)}">Run local preview</button>`:'<p class="muted">Add component instructions to its declaration before previewing.</p>'}<pre class="code-box" data-preview-result="${esc(component.id)}" role="status" aria-live="polite"></pre></div>`;
    }).join(''):'<p class="muted">Local previews require Direct Home, a configured local model, and this Product’s saved Local AI policy.</p>';
    return `<div class="detail-section"><div>${components.length?components.map(component=>`<div class="build-row"><div><b>${esc(component.name)}</b><div class="muted">${esc(component.component_type)}${component.component_ref?` · ${esc(component.component_ref)}`:''}</div></div><button class="button secondary" data-remove-component="${esc(component.id)}">Remove</button></div>`).join(''):'<p class="muted">No components connected yet.</p>'}</div>
      <div class="detail-tile"><b>Component previews</b>${previews}</div>
      <div class="detail-tile"><b>Connect a reusable Vishnu capability</b><p class="muted">Only owner-classified reusable and exportable catalog entries for this product’s client scope are offered.</p><label>Capability<select id="componentCatalog" disabled><option>Loading eligible capabilities…</option></select></label><p id="componentCatalogStatus" class="muted" role="status" aria-live="polite">Loading eligible capabilities…</p><button class="button secondary" id="refreshComponentCatalog" type="button">Refresh catalog</button> <button class="button primary" id="addCatalogComponent" disabled>Add selected capability</button></div>
      <details class="detail-tile"><summary>Add a custom component declaration</summary><p class="muted">This records a component label, reference, and optional local preview instructions; it does not import or execute code.</p><div class="form-grid"><label>Type<input id="componentType" placeholder="agent / workflow / automation / tool"></label><label>Name<input id="componentName" placeholder="Lead Research Agent"></label><label class="span-2">Reference<input id="componentRef" placeholder="Optional internal component ID"></label><label class="span-2">Preview instructions<textarea id="componentInstructions" maxlength="4000" rows="4" placeholder="Describe a bounded text-drafting task"></textarea></label></div><button class="button secondary" id="addComponent">Add declaration</button></details></div>`;
  }

  async function loadComponentCatalog(product){
    const select=$('#componentCatalog'),button=$('#addCatalogComponent'),status=$('#componentCatalogStatus');
    if(!select||!button||!status)return;
    select.disabled=true;button.disabled=true;status.setAttribute('role','status');status.textContent='Loading eligible capabilities…';
    const params=new URLSearchParams({client_scope:product.client_name||'__vishnu_internal__',reusable_only:'true',exportable_only:'true',limit:'300'});
    try{
      const result=await api(`/composer/capabilities?${params}`);
      if(state.detail?.product.id!==product.id||state.detailTab!=='components')return;
      const existing=new Set((state.detail.components||[]).map(item=>String((item.config||{}).capability_id||item.component_ref||'')));
      state.componentCapabilities=(result.capabilities||[]).filter(item=>!existing.has(String(item.id))&&item.qualification_state!=='deprecated');
      select.innerHTML=state.componentCapabilities.length
        ?'<option value="">Choose a reusable capability…</option>'+state.componentCapabilities.map(item=>`<option value="${esc(item.id)}">${esc(item.name)} · ${esc(item.capability_type)} · ${esc(item.qualification_state)}</option>`).join('')
        :'<option value="">No eligible capabilities available</option>';
      select.disabled=!state.componentCapabilities.length;button.disabled=!state.componentCapabilities.length;
      status.textContent=state.componentCapabilities.length?`${state.componentCapabilities.length} reusable capabilities available for this product scope.`:'No reusable exportable catalog entries match this client scope. Add or classify a capability in Product Composer first.';
    }catch(error){
      state.componentCapabilities=[];select.innerHTML='<option value="">Catalog unavailable</option>';status.textContent=error.message||'Capability catalog could not be loaded.';status.setAttribute('role','alert');
    }
  }

  function renderBuild(product,builds){
    const targets=(product.targets||[]).filter(item=>item.enabled);
    const targetRows=targets.map(item=>{
      const local=localBuildTargets.has(item.target);const action=local?'Generate verified bundle':'Request platform build';
      const detail=local?'Local builder available · frozen version required':`External ${platformLabels[item.target]||item.target} compiler/signing evidence required`;
      return `<div class="build-row"><div><b>${esc(platformLabels[item.target]||item.target)}</b><div class="muted">${esc(detail)}</div></div><button class="button primary" data-build-target="${esc(item.target)}">${esc(action)}</button></div>`;
    }).join('');
    const history=builds.map(build=>{
      const ready=Boolean(build.metadata?.artifact_ready);const local=localBuildTargets.has(build.target);
      const actions=ready?`<button class="button secondary" data-download-build="${esc(build.id)}">Download</button>`:(local&&['failed','cancelled'].includes(build.status)?`<button class="button secondary" data-retry-build="${esc(build.id)}">Retry</button>`:`<span class="status ${esc(build.status)}">${esc(statusLabel(build.status))}</span>`);
      return `<div class="build-row"><div><b>Build #${Number(build.build_number||0)} · ${esc(platformLabels[build.target]||build.target)} · ${esc(build.version)}</b><div class="muted">${ready?'Verified artifact generated':`${esc(statusLabel(build.status))} · ${esc(timeAgo(build.created_at))}`}</div></div>${actions}</div>`;
    }).join('');
    return `<div class="detail-section"><div class="warning">Web/PWA/API/Worker builders generate bounded client bundles from frozen manifests and verify their checksum before marking the file downloadable. APK, IPA, EXE, MSI, DMG and other native artifacts remain unavailable until a platform-specific compiler and signing runner supplies verified evidence.</div>${targets.length?targetRows:'<p class="muted">Enable at least one platform first.</p>'}<h3>Build history</h3>${builds.length?history:'<p class="muted">No builds requested yet.</p>'}</div>`;
  }

  async function renderManifest(product){
    $('#detailBody').innerHTML='<p class="muted">Loading manifest…</p>';
    try{const body=await api(`/${encodeURIComponent(product.id)}/manifest`);if(state.detail?.product.id!==product.id||state.detailTab!=='manifest')return;$('#detailBody').innerHTML=`<div class="warning">Canonical product definition. Secrets are intentionally excluded.</div><pre class="code-box" tabindex="0" aria-label="Product manifest">${esc(JSON.stringify(body.manifest,null,2))}</pre><button class="button secondary" id="freezeVersion">Freeze version ${esc(product.version)}</button>`}catch(error){if(state.detail?.product.id!==product.id||state.detailTab!=='manifest')return;$('#detailBody').innerHTML=`<p class="message error">${esc(error.message)}</p>`}
  }

  function renderDetail(){
    if(!state.detail)return; const product=state.detail.product;
    $('#detailName').textContent=product.name;$('#detailKind').textContent=(labels[product.product_type]||product.product_type).toUpperCase();$('#detailSubtitle').textContent=`${product.client_name||'Internal use'} · v${product.version}`;
    if($('#detailTabs [data-distribution-tab]')?.classList.contains('active')&&typeof window.refreshProductDistribution==='function'){window.refreshProductDistribution();return}
    $$('#detailTabs button').forEach(button=>button.classList.toggle('active',button.dataset.tab===state.detailTab));
    if(state.detailTab==='overview')$('#detailBody').innerHTML=renderOverview(product);
    else if(state.detailTab==='ai'){$('#detailBody').innerHTML=renderAI(product);syncAIModeFields()}
    else if(state.detailTab==='platforms')$('#detailBody').innerHTML=renderPlatforms(product);
    else if(state.detailTab==='components'){$('#detailBody').innerHTML=renderComponents(state.detail.components||[],product);loadComponentCatalog(product)}
    else if(state.detailTab==='build')$('#detailBody').innerHTML=renderBuild(product,state.detail.builds||[]);
    else if(state.detailTab==='manifest')renderManifest(product);
  }
  window.refreshOurProductDetail=()=>renderDetail();

  function openCreate(type='ai_employee'){$('#productForm').reset();$('#productType').value=type;$('#productDialog').showModal()}
  function close(dialog){if(dialog?.open)dialog.close()}

  function openProductEdit(product){
    let dialog=$('#productEditDialog');
    if(!dialog){
      dialog=document.createElement('dialog');dialog.id='productEditDialog';dialog.className='dialog small-dialog';
      dialog.innerHTML=`<form id="productEditForm"><div class="dialog-head"><div><small>OUR PRODUCTS</small><h2>Edit Product</h2></div><button type="button" class="icon-button" data-edit-close aria-label="Close">×</button></div><div class="form-grid"><label class="span-2">Product name<input name="name" required maxlength="160"></label><label>Product type<select name="product_type">${Object.entries(labels).map(([value,label])=>`<option value="${esc(value)}">${esc(label)}</option>`).join('')}</select></label><label>Client / internal owner<input name="client_name" maxlength="200"></label><label class="span-2">Description<textarea name="description" maxlength="5000" rows="4"></textarea></label></div><div id="productEditError" class="message error hidden" role="alert"></div><div class="dialog-actions"><button type="button" class="button secondary" data-edit-close>Cancel</button><button type="submit" class="button primary">Save changes</button></div></form>`;
      document.body.append(dialog);
      dialog.querySelectorAll('[data-edit-close]').forEach(button=>button.addEventListener('click',()=>close(dialog)));
      dialog.querySelector('#productEditForm').addEventListener('submit',async event=>{
        event.preventDefault();const form=event.currentTarget;const id=form.dataset.productId;const data=new FormData(form);const errorNode=dialog.querySelector('#productEditError');
        const submit=form.querySelector('[type="submit"]');submit.disabled=true;errorNode.classList.add('hidden');
        try{
          await api(`/${encodeURIComponent(id)}`,{method:'PATCH',body:JSON.stringify({name:data.get('name'),product_type:data.get('product_type'),client_name:data.get('client_name'),description:data.get('description')})});
          close(dialog);notice('Product details saved.');await load();
          if(state.detail?.product.id===id)await refreshDetail(id,state.detailTab);
        }catch(error){errorNode.textContent=error.message;errorNode.classList.remove('hidden')}
        finally{submit.disabled=false}
      });
    }
    const form=dialog.querySelector('#productEditForm');form.dataset.productId=product.id;
    for(const key of ['name','product_type','client_name','description'])form.elements[key].value=product[key]||'';
    dialog.showModal();form.elements.name.focus();
  }

  $('#createButton').addEventListener('click',()=>openCreate());$('#emptyCreate').addEventListener('click',()=>openCreate());
  $$('[data-quick-type]').forEach(button=>button.addEventListener('click',()=>openCreate(button.dataset.quickType)));
  $$('[data-close]').forEach(button=>button.addEventListener('click',()=>close($('#productDialog'))));
  const openConvert=()=>{$('#convertDialog').showModal();loadPromotionProjects()};$('#convertButton').addEventListener('click',openConvert);$('#convertBottom').addEventListener('click',openConvert);$('#refreshPromotionProjects').addEventListener('click',loadPromotionProjects);$$('[data-close-convert]').forEach(button=>button.addEventListener('click',()=>close($('#convertDialog'))));
  $$('[data-close-detail]').forEach(button=>button.addEventListener('click',()=>close($('#detailDialog'))));

  $('#productForm').addEventListener('submit',async event=>{
    event.preventDefault();const form=event.currentTarget,submit=event.submitter||form.querySelector('[type="submit"]');if(submit?.disabled)return;if(submit)submit.disabled=true;
    const data=new FormData(form),payload={name:data.get('name'),product_type:data.get('product_type'),description:data.get('description'),client_name:data.get('client_name'),ai_mode:data.get('ai_mode'),targets:data.getAll('targets')};
    try{await api('',{method:'POST',body:JSON.stringify(payload)});close($('#productDialog'));notice('Product created.');await load()}catch(error){notice(error.message,true)}finally{if(submit)submit.disabled=false}
  });

  $('#convertForm').addEventListener('submit',async event=>{
    event.preventDefault();const form=event.currentTarget,data=new FormData(form),id=String(data.get('project_id')||'').trim(),submit=form.querySelector('[type="submit"]'),status=$('#convertStatus');
    if(!id||!state.promotionProjects.some(project=>project.id===id)){status.textContent='Choose an eligible saved Project first.';status.setAttribute('role','alert');return}
    submit.disabled=true;status.setAttribute('role','status');status.textContent='Creating linked Product…';
    try{await api(`/from-project/${encodeURIComponent(id)}`,{method:'POST',body:JSON.stringify({product_type:data.get('product_type'),client_name:data.get('client_name')})});close($('#convertDialog'));notice('Project promoted to Our Products.');await load()}
    catch(error){status.textContent=error.message||'Project could not be promoted.';status.setAttribute('role','alert');notice(error.message,true);submit.disabled=false}
  });

  let searchTimer;$('#search').addEventListener('input',event=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>{state.query=event.target.value.trim();load()},250)});
  $('#sort').addEventListener('change',event=>{state.sort=event.target.value;load()});
  $('#showArchived').addEventListener('click',event=>{state.includeArchived=!state.includeArchived;event.currentTarget.setAttribute('aria-pressed',String(state.includeArchived));event.currentTarget.textContent=state.includeArchived?'Hide archived':'Show archived';load()});
  $('#filters').addEventListener('click',event=>{const button=event.target.closest('[data-type]');if(!button)return;$$('.filter').forEach(item=>item.classList.remove('active'));button.classList.add('active');state.type=button.dataset.type;load()});
  $('#refreshActivity').addEventListener('click',load);

  $('#productGrid').addEventListener('click',async event=>{
    const card=event.target.closest('[data-product-id]');const action=event.target.closest('[data-action]');if(!card||!action)return;
    if(action.dataset.action==='edit'){const product=state.products.find(item=>item.id===card.dataset.productId);if(product)openProductEdit(product);return}
    if(action.dataset.action==='archive'){
      const product=state.products.find(item=>item.id===card.dataset.productId);if(!product)return;
      if(!window.confirm(`Archive “${product.name}”? Its saved status, components, builds and history will be preserved. You can restore it later.`))return;
      action.disabled=true;
      try{await api(`/${encodeURIComponent(product.id)}`,{method:'DELETE'});notice('Product archived.');await load()}
      catch(error){notice(error.message,true);action.disabled=false}
      return;
    }
    if(action.dataset.action==='restore'){
      const product=state.products.find(item=>item.id===card.dataset.productId);if(!product)return;
      if(!window.confirm(`Restore “${product.name}” to its previous status?`))return;
      action.disabled=true;
      try{const result=await api(`/${encodeURIComponent(product.id)}/restore`,{method:'POST',body:'{}'});notice(`Product restored as ${statusLabel(result.product.status)}.`);await load()}
      catch(error){notice(error.message,true);action.disabled=false}
      return;
    }
    try{await refreshDetail(card.dataset.productId,action.dataset.action==='manifest'?'manifest':'overview');$('#detailDialog').showModal()}catch(error){notice(error.message,true)}
  });

  $('#detailTabs').addEventListener('click',event=>{const button=event.target.closest('[data-tab]');if(!button||!state.detail)return;state.detailTab=button.dataset.tab;renderDetail()});
  $('#detailBody').addEventListener('change',event=>{if(event.target.id==='aiMode')syncAIModeFields()});
  $('#detailBody').addEventListener('click',async event=>{
    if(!state.detail)return;const id=state.detail.product.id;
    const buildAction=event.target.closest('[data-retry-build],[data-build-target]');if(buildAction?.disabled)return;if(buildAction)buildAction.disabled=true;
    try{
      if(event.target.closest('[data-preview-component]')){
        const button=event.target.closest('[data-preview-component]'),componentId=button.dataset.previewComponent;
        const prompt=$$('[data-preview-prompt]').find(input=>input.dataset.previewPrompt===componentId),result=$$('[data-preview-result]').find(node=>node.dataset.previewResult===componentId);
        if(!prompt||!result)throw new Error('Preview input is unavailable');
        if(!prompt.value.trim())throw new Error('Enter sample input before running a preview');
        button.disabled=true;result.textContent='Running with the local model…';
        try{const preview=await api(`/${encodeURIComponent(id)}/runtime-preview`,{method:'POST',body:JSON.stringify({component_id:componentId,prompt:prompt.value})});result.textContent=`Local draft · ${preview.model} · ${preview.output_tokens} output tokens\n\n${preview.preview||'(The local model returned an empty draft.)'}`;result.setAttribute('role','status')}
        catch(error){result.textContent=error.message||'Local preview failed.';result.setAttribute('role','alert')}
        finally{button.disabled=false}
      }else if(event.target.id==='saveAI'){
        const mode=$('#aiMode').value,payload={mode},error=$('#aiPolicyError');error.classList.add('hidden');
        if(mode==='client_api')Object.assign(payload,{provider:$('#aiProvider').value.trim(),model:$('#aiModel').value.trim(),secret_ref:$('#aiSecretRef').value.trim(),endpoint:$('#aiEndpoint').value.trim()});
        else if(mode==='managed'){payload.route=$('#aiRoute').value.trim()||'default';payload.monthly_budget=$('#aiMonthlyBudget').value===''?null:Number($('#aiMonthlyBudget').value)}
        else if(mode==='local')Object.assign(payload,{endpoint_ref:$('#aiEndpointRef').value.trim(),model:$('#aiLocalModel').value.trim()||'auto'});
        else if(mode==='hybrid'){try{payload.routes=JSON.parse($('#aiRoutes').value);payload.fallback_route=$('#aiFallbackRoute').value.trim()}catch{error.textContent='Hybrid routes must be valid JSON.';error.classList.remove('hidden');return}}
        try{await api('/'+encodeURIComponent(id)+'/ai-policy',{method:'PUT',body:JSON.stringify(payload)})}
        catch(saveError){error.textContent=saveError.message||'AI policy could not be saved.';error.classList.remove('hidden');throw saveError}
        notice('Validated AI policy saved.');await refreshDetail(id,'ai');await load();
      }else if(event.target.id==='savePlatforms'){
        const targets=$$('[data-platform]').map(input=>({target:input.dataset.platform,enabled:input.checked,config:{}}));
        await api(`/${encodeURIComponent(id)}/targets`,{method:'PUT',body:JSON.stringify({targets})});notice('Delivery targets saved.');await refreshDetail(id,'platforms');await load();
      }else if(event.target.id==='refreshComponentCatalog'){
        await loadComponentCatalog(state.detail.product);notice('Capability catalog refreshed.');
      }else if(event.target.id==='addCatalogComponent'){
        const capabilityId=$('#componentCatalog').value,capability=state.componentCapabilities.find(item=>item.id===capabilityId);
        if(!capability)throw new Error('Choose a reusable capability from the catalog.');
        await api(`/${encodeURIComponent(id)}/components/from-capability/${encodeURIComponent(capabilityId)}`,{method:'POST',body:'{}'});notice(`${capability.name} connected to the Product.`);await refreshDetail(id,'components');await load();
      }else if(event.target.id==='addComponent'){
        const name=$('#componentName').value.trim();if(!name)throw new Error('Component name is required');
        await api(`/${encodeURIComponent(id)}/components`,{method:'POST',body:JSON.stringify({component_type:$('#componentType').value.trim()||'custom',name,component_ref:$('#componentRef').value.trim()||null,config:{instructions:$('#componentInstructions').value.trim()}})});notice('Component added.');await refreshDetail(id,'components');await load();
      }else if(event.target.dataset.removeComponent){
        await api(`/${encodeURIComponent(id)}/components/${encodeURIComponent(event.target.dataset.removeComponent)}`,{method:'DELETE'});notice('Component removed.');await refreshDetail(id,'components');await load();
      }else if(event.target.dataset.downloadBuild){
        window.location.assign(`/iphone/api/products/${encodeURIComponent(id)}/builds/${encodeURIComponent(event.target.dataset.downloadBuild)}/artifact`);
      }else if(event.target.dataset.retryBuild){
        const buildId=event.target.dataset.retryBuild;await api(`/${encodeURIComponent(id)}/builds/${encodeURIComponent(buildId)}/execute`,{method:'POST'});notice('Verified runtime bundle generated.');await refreshDetail(id,'build');await load();
      }else if(event.target.dataset.buildTarget){
        const target=event.target.dataset.buildTarget;
        if(localBuildTargets.has(target)){
          const distribution=await api(`/${encodeURIComponent(id)}/distribution/status`);
          if(!distribution.current_version_frozen)throw new Error(`Freeze version ${state.detail.product.version} in Manifest before generating a verified bundle.`);
        }
        const requested=await api(`/${encodeURIComponent(id)}/builds`,{method:'POST',body:JSON.stringify({target})});
        if(localBuildTargets.has(target)){
          await api(`/${encodeURIComponent(id)}/builds/${encodeURIComponent(requested.build.id)}/execute`,{method:'POST'});notice(`Verified ${platformLabels[target]||target} bundle generated.`);
        }else notice(`Build request recorded for ${platformLabels[target]||target}; waiting for a verified platform runner.`);
        await refreshDetail(id,'build');await load();
      }else if(event.target.id==='freezeVersion'){
        await api(`/${encodeURIComponent(id)}/versions`,{method:'POST',body:JSON.stringify({version:state.detail.product.version,notes:'Frozen from Our Products workspace'})});notice(`Version ${state.detail.product.version} frozen.`);await refreshDetail(id,'manifest');
      }
    }catch(error){if(buildAction)buildAction.disabled=false;notice(error.message,true)}
  });

  const requestedProduct=new URLSearchParams(window.location.search).get('product');
  window.openVishnuProduct=productId=>openProductDetail(String(productId));
  load().then(()=>{if(requestedProduct)openProductDetail(requestedProduct).catch(error=>notice(error.message,true));});
})();
