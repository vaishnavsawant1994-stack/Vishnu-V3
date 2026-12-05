import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url),{chromium}=require('playwright');
const source=await readFile(new URL('../server/connector_ui.py',import.meta.url),'utf8');
const match=source.match(/JS=r'''([\s\S]*?)'''/);assert.ok(match,'connector browser helper exists');
const browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_EXECUTABLE_PATH?{executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH}:{})});
try{
 const page=await browser.newPage();await page.setContent('<button data-app-configure="gmail">Configure</button>');
 await page.evaluate(js=>{
  window.requests=[];window.events=[];window.disconnected=false;window.failConnect=false;
  window.escapeHtml=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));window.showToast=text=>window.events.push(text);
  window.api=async(path,options={})=>{window.requests.push({path,options});if(path==='/connectors')return{connectors:[{id:'gmail',name:'Gmail',provider:'google',auth_type:'oauth2_pkce',state:window.disconnected?'disconnected':'healthy',read_only:false,required_scopes:['gmail.readonly'],optional_scopes:['gmail.send'],granted_scopes:window.disconnected?[]:['gmail.readonly'],missing_scopes:[],operations:[{name:'List messages',effect:'read',approval:'none'}]}]};if(path.endsWith('/revoke')){window.disconnected=true;return{revoked:true}}if(path.endsWith('/oauth/start')){if(window.failConnect)throw Error('OAuth configuration unavailable');return{url:'https://provider.invalid/authorize'}}return{}};
  window.loadTools=async()=>{document.body.innerHTML='<button data-app-configure="gmail">Configure</button>'};
  window.eval(js);
 },match[1]);
 await page.evaluate(()=>window.loadTools());assert.equal(await page.locator('[data-app-configure]').innerText(),'Manage');
 await page.locator('[data-app-configure]').click();await page.getByText('gmail.readonly',{exact:true}).waitFor();await page.getByText('List messages · read · none',{exact:true}).waitFor();
 const required=page.locator('fieldset input[type="checkbox"]').first(),optional=page.locator('[data-oauth-scope="gmail.send"]');assert.equal(await required.isChecked(),true);assert.equal(await required.isDisabled(),true,'required provider scopes must not be removable');assert.equal(await optional.isChecked(),false);await optional.check();await page.evaluate(()=>window.failConnect=true);await page.getByRole('button',{name:'Review and change permissions'}).click();await page.getByText('OAuth configuration unavailable',{exact:true}).waitFor();
 const reconnectRequest=await page.evaluate(()=>window.requests.filter(item=>item.path.endsWith('/oauth/start')).at(-1));assert.deepEqual(JSON.parse(reconnectRequest.options.body),{scopes:['gmail.readonly','gmail.send'],intent:'reconnect'});
 await page.locator('[data-close]').click();await page.locator('[data-app-configure]').click();
 page.once('dialog',dialog=>dialog.accept());await page.locator('[data-revoke]').click();await page.waitForFunction(()=>window.disconnected===true);assert.equal(await page.locator('[data-app-configure]').innerText(),'Connect');
 await page.locator('[data-app-configure]').click();const connect=page.locator('[data-connect]');await connect.waitFor();await page.locator('[data-oauth-scope="gmail.send"]').check();await connect.click();await page.getByText('OAuth configuration unavailable',{exact:true}).waitFor();assert.equal(await connect.isEnabled(),true);
 const connectRequest=await page.evaluate(()=>window.requests.filter(item=>item.path.endsWith('/oauth/start')).at(-1));assert.deepEqual(JSON.parse(connectRequest.options.body),{scopes:['gmail.readonly','gmail.send'],intent:'connect'});
 const calls=await page.evaluate(()=>window.requests.map(x=>x.path));assert.ok(calls.includes('/connectors/gmail/revoke'));assert.ok(calls.includes('/connectors/gmail/oauth/start'));
 const linkedPage=await browser.newPage();await linkedPage.route('https://connector.test/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><html><body></body></html>'}));await linkedPage.goto('https://connector.test/iphone/?manage_connector=gmail');
 await linkedPage.evaluate(js=>{window.requests=[];window.escapeHtml=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));window.showToast=()=>{};window.api=async path=>{window.requests.push(path);return{connectors:[{id:'gmail',name:'Gmail',provider:'google',auth_type:'oauth2_pkce',state:'healthy',required_scopes:['gmail.readonly'],optional_scopes:[],granted_scopes:['gmail.readonly'],operations:[]}]}};window.loadTools=async()=>{};window.eval(js)},match[1]);
 await linkedPage.locator('dialog').waitFor();await linkedPage.getByRole('heading',{name:'Gmail'}).waitFor();assert.ok((await linkedPage.evaluate(()=>window.requests)).includes('/connectors'),'desktop connector deep link must load through the authenticated connectors API');
 console.log('Connector UI browser checks passed: required and optional scopes are reviewed, already-granted scopes stay selected, connect/reconnect posts the owner-selected permission set, disconnect uses the governed revoke route, and errors remain retryable.');
}finally{await browser.close()}
