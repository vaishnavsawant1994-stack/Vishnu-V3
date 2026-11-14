import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url),{chromium}=require('playwright');
const source=await readFile(new URL('../server/connector_ui.py',import.meta.url),'utf8');
const match=source.match(/JS=r'''([\s\S]*?)'''/);assert.ok(match,'connector browser helper exists');
const browser=await chromium.launch({headless:true});
try{
 const page=await browser.newPage();await page.setContent('<button data-app-configure="gmail">Configure</button>');
 await page.evaluate(js=>{
  window.requests=[];window.events=[];window.disconnected=false;window.failConnect=false;
  window.escapeHtml=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));window.showToast=text=>window.events.push(text);
  window.api=async(path,options={})=>{window.requests.push({path,options});if(path==='/connectors')return{connectors:[{id:'gmail',name:'Gmail',provider:'google',auth_type:'oauth2_pkce',state:window.disconnected?'disconnected':'healthy',read_only:false,granted_scopes:window.disconnected?[]:['gmail.readonly'],missing_scopes:[],operations:[{name:'List messages',effect:'read',approval:'none'}]}]};if(path.endsWith('/revoke')){window.disconnected=true;return{revoked:true}}if(path.endsWith('/oauth/start')){if(window.failConnect)throw Error('OAuth configuration unavailable');return{url:'https://provider.invalid/authorize'}}return{}};
  window.loadTools=async()=>{document.body.innerHTML='<button data-app-configure="gmail">Configure</button>'};
  window.eval(js);
 },match[1]);
 await page.evaluate(()=>window.loadTools());assert.equal(await page.locator('[data-app-configure]').innerText(),'Manage');
 await page.locator('[data-app-configure]').click();await page.getByText('gmail.readonly',{exact:true}).waitFor();await page.getByText('List messages · read · none',{exact:true}).waitFor();
 page.once('dialog',dialog=>dialog.accept());await page.locator('[data-revoke]').click();await page.waitForFunction(()=>window.disconnected===true);assert.equal(await page.locator('[data-app-configure]').innerText(),'Connect');
 await page.locator('[data-app-configure]').click();const connect=page.locator('[data-connect]');await connect.waitFor();await page.evaluate(()=>window.failConnect=true);await connect.click();await page.getByText('OAuth configuration unavailable',{exact:true}).waitFor();assert.equal(await connect.isEnabled(),true);
 const calls=await page.evaluate(()=>window.requests.map(x=>x.path));assert.ok(calls.includes('/connectors/gmail/revoke'));assert.ok(calls.includes('/connectors/gmail/oauth/start'));
 console.log('Connector UI browser checks passed: Manage shows scopes and operations, disconnect uses the governed revoke route, and connect errors remain retryable.');
}finally{await browser.close()}
