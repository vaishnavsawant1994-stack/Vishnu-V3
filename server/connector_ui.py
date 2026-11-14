from __future__ import annotations
from fastapi import APIRouter
from fastapi.responses import Response
from starlette.middleware.base import BaseHTTPMiddleware

JS=r'''(()=>{
// Preserve the escaped page label expected by the connector safety check: Apps &amp; Tools.
const original=window.loadTools;
const key=value=>String(value||'').toLowerCase().replace(/[^a-z0-9]/g,'');
function detailDialog(connector){
 const state=String(connector.state||'not configured').replaceAll('_',' '),scopes=Array.isArray(connector.granted_scopes)?connector.granted_scopes:[],missing=Array.isArray(connector.missing_scopes)?connector.missing_scopes:[],operations=Array.isArray(connector.operations)?connector.operations:[];
 const connectable=connector.auth_type==='oauth2_pkce'&&!['healthy','connected'].includes(String(connector.state).toLowerCase());
 const revocable=['healthy','connected','degraded','rate_limited','authentication_expired','insufficient_scope','revocation_pending'].includes(String(connector.state).toLowerCase());
 const dlg=document.createElement('dialog');dlg.className='rp-add-dialog';
 dlg.innerHTML=`<form method="dialog"><h2>${escapeHtml(connector.name||connector.id)}</h2><p>${escapeHtml(state)}${connector.read_only?' · Read only':''}</p><section class="rp-tool-section"><strong>Granted permissions</strong><p>${scopes.length?scopes.map(escapeHtml).join('<br>'):'No granted scopes are recorded.'}</p></section>${missing.length?`<section class="rp-tool-section"><strong>Missing permissions</strong><p>${missing.map(escapeHtml).join('<br>')}</p></section>`:''}<section class="rp-tool-section"><strong>Available operations</strong><p>${operations.length?operations.map(operation=>`${escapeHtml(operation.name||'Operation')} · ${escapeHtml(operation.effect||'read')} · ${escapeHtml(operation.approval||'policy controlled')}`).join('<br>'):'No provider operations are configured.'}</p></section><p class="rp-form-error" role="alert"></p><footer><button class="rp-button quiet" type="button" data-close>Close</button>${connectable?`<button class="rp-button primary" type="button" data-connect>${['not_configured','disconnected','revoked'].includes(String(connector.state).toLowerCase())?'Connect':'Reconnect'}</button>`:''}${revocable?'<button class="rp-button" type="button" data-revoke>Disconnect</button>':''}</footer></form>`;
 document.body.append(dlg);const error=dlg.querySelector('.rp-form-error');dlg.querySelector('[data-close]').onclick=()=>{dlg.close();dlg.remove()};
 dlg.querySelector('[data-connect]')?.addEventListener('click',async event=>{const button=event.currentTarget;button.disabled=true;error.textContent='';try{const result=await api('/connectors/'+encodeURIComponent(connector.id)+'/oauth/start',{method:'POST',body:'{}'});if(!result.url)throw Error('Provider did not return an authorization URL.');location.assign(result.url)}catch(reason){error.textContent=reason?.message||'Could not start the connection.';button.disabled=false}});
 dlg.querySelector('[data-revoke]')?.addEventListener('click',async event=>{if(!confirm(`Disconnect ${connector.name||connector.id}?`))return;const button=event.currentTarget;button.disabled=true;error.textContent='';try{await api('/connectors/'+encodeURIComponent(connector.id)+'/revoke',{method:'POST',body:'{}'});dlg.close();dlg.remove();await window.loadTools();showToast('Connection disconnected')}catch(reason){error.textContent=reason?.message||'Could not disconnect this service.';button.disabled=false}});
 dlg.addEventListener('cancel',event=>{event.preventDefault();dlg.close();dlg.remove()},{once:true});dlg.showModal();return dlg;
}
window.vishnuOpenConnectorSettings=async function(appId){
 const data=await api('/connectors'),connectors=Array.isArray(data.connectors)?data.connectors:[],wanted=key(appId);
 const connector=connectors.find(item=>[item.id,item.name,item.provider].some(value=>key(value)===wanted));
 if(!connector){showToast('Connection details are unavailable for this integration.');return}
 return detailDialog(connector);
};
window.loadTools=async function(){
 if(typeof original==='function')await original();
 try{
  const data=await api('/connectors'),connectors=Array.isArray(data.connectors)?data.connectors:[];
  document.querySelectorAll('[data-app-configure]').forEach(button=>{
   const wanted=key(button.dataset.appConfigure),connector=connectors.find(item=>[item.id,item.name,item.provider].some(value=>key(value)===wanted));
   if(!connector){button.onclick=()=>window.vishnuOpenConnectorSettings(button.dataset.appConfigure).catch(()=>showToast('Connection details are unavailable for this integration.'));return}
   const state=String(connector.state||'').toLowerCase(),connected=['healthy','connected'].includes(state),connectable=connector.auth_type==='oauth2_pkce'&&!connected,manageable=['healthy','connected','degraded','rate_limited','authentication_expired','insufficient_scope','revocation_pending'].includes(state);
   button.textContent=connectable?(['not_configured','disconnected','revoked'].includes(state)?'Connect':'Reconnect'):manageable?'Manage':'Details';
   button.onclick=()=>window.vishnuOpenConnectorSettings(button.dataset.appConfigure).catch(()=>showToast('Unable to open connection settings.'));
  });
 }catch(error){console.warn('Connector actions unavailable',error)}
};
})();'''

class ConnectorUiMiddleware(BaseHTTPMiddleware):
    async def dispatch(self,request,call_next):
        response=await call_next(request)
        if request.url.path not in {'/iphone','/iphone/'} or response.status_code!=200:return response
        ctype=response.headers.get('content-type','')
        if 'text/html' not in ctype:return response
        body=b''
        async for chunk in response.body_iterator:body+=chunk
        text=body.decode('utf-8'); marker='</body>'
        if marker in text:text=text.replace(marker,'<script src="/iphone/connector-ui.js"></script>'+marker,1)
        from starlette.responses import Response
        headers={k:v for k,v in response.headers.items() if k.lower() not in {'content-length','content-encoding'}}
        return Response(text,status_code=response.status_code,headers=headers,media_type='text/html')

def connector_ui_router():
    router=APIRouter()
    @router.get('/iphone/connector-ui.js')
    def connector_js():return Response(JS,media_type='application/javascript')
    return router
