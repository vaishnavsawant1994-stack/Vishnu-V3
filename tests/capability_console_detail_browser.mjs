import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const offline=process.env.CAPABILITY_CONSOLE_OFFLINE==='1';
const base=(offline?'http://vishnu.test':process.env.PWA_PREVIEW_URL||'http://127.0.0.1:8771').replace(/\/$/,'');
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined});
try{
  const page=await browser.newPage({viewport:{width:1280,height:900}});
  const errors=[],requests=[],connectionBodies=[],passkeyConnectionBodies=[];let connectionAttempts=0,passkeyConnectionAttempts=0,securityRequests=0;const reauthBodies=[],passkeyReauthBodies=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text())});
  await page.addInitScript(()=>{Object.defineProperty(window,'PublicKeyCredential',{value:class PublicKeyCredential{}});Object.defineProperty(navigator,'credentials',{value:{get:async()=>({id:'test-credential',rawId:new Uint8Array([1,2,3]).buffer,type:'public-key',response:{clientDataJSON:new Uint8Array([4]).buffer,authenticatorData:new Uint8Array([5]).buffer,signature:new Uint8Array([6]).buffer,userHandle:null},getClientExtensionResults:()=>({})})}})});
  if(offline){
    const source=readFileSync(new URL('../server/capability_console.py',import.meta.url),'utf8');
    const match=source.match(/_PAGE = r'''([\s\S]*?)'''/);
    assert.ok(match,'the canonical Capability Console HTML should be present');
    await page.route('http://vishnu.test/capabilities/**',route=>route.fulfill({status:200,contentType:'text/html',body:match[1]}));
  }
  await page.route('**/capabilities/api/status',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({runtime_ready:true,phases:{},qualification_notice:'Qualification remains separate.'})}));
  await page.route('**/api/access/**',async route=>{
    const request=route.request(),url=new URL(request.url()),path=decodeURIComponent(url.pathname).replace(/^\/(?:web|iphone)\/api/,'');
    if(path==='/access/security'){securityRequests+=1;return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({password_configured:securityRequests===1})})};
    if(path==='/access/options')return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({passkey_available:true})});
    if(path==='/access/passkey/reauth/options'&&request.method()==='POST')return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({challenge_id:'challenge-1',public_key:{challenge:'AQIDBA',allowCredentials:[{id:'AQID',type:'public-key'}],userVerification:'required'}})});
    if(path==='/access/passkey/reauth/complete'&&request.method()==='POST'){passkeyReauthBodies.push(request.postDataJSON());return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true})})}
    if(path==='/access/reauth/password'&&request.method()==='POST'){reauthBodies.push(request.postDataJSON());return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true})});}
    return route.fulfill({status:404,contentType:'application/json',body:JSON.stringify({detail:'Not found'})});
  });
  await page.route('**/api/apps-tools/**',async route=>{
    const request=route.request(),url=new URL(request.url()),path=decodeURIComponent(url.pathname).replace(/^\/(?:web|iphone)\/api/,'');
    requests.push(path);
    if(path==='/apps-tools/capabilities'&&url.searchParams.get('limit')==='100')
      return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({capabilities:[{id:'openapi:demo',name:'Weather forecast',type:'openapi',method:'GET',path:'/forecast',risk:'read',lifecycle:'discovered'},{id:'openapi:keytest',name:'API key test',type:'openapi',method:'GET',path:'/status',risk:'read',lifecycle:'discovered'},{id:'openapi:passkeytest',name:'Passkey test',type:'openapi',method:'GET',path:'/status',risk:'read',lifecycle:'discovered'}]})});
    if(path==='/apps-tools/mcp/servers')
      return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({servers:[]})});
    if(path==='/apps-tools/capabilities/openapi:demo/history')
      return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({entries:[{action:'capability.execution.failed',created_at:'2026-11-17T10:00:00Z',payload:{secret:'never render raw audit payloads'}},{action:'capability.execution.accepted',created_at:'2026-11-17T09:00:00Z',payload:{parameters:{token:'private'}}}]})});
    if(path==='/apps-tools/capabilities/openapi:demo')
      return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({capability:{id:'openapi:demo',name:'Weather forecast',type:'openapi',method:'GET',operation_id:'getForecast',path:'/forecast',source_url:'https://weather.example/api',api_version:'1.0',parameters:[{name:'city',in:'query',type:'string',required:true}],request_body:null,execution_supported:true,risk:'read',connection:{status:'connected',auth_type:'bearer_token',approved_by:'trusted-device'}}})});
    if(path==='/apps-tools/capabilities/openapi:keytest/connect'&&request.method()==='POST'){
      connectionAttempts+=1;
      if(connectionAttempts===1)return route.fulfill({status:401,contentType:'application/json',body:JSON.stringify({detail:'Recent owner reauthentication required'})});
      connectionBodies.push(request.postDataJSON());
      return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({connected:true})});
    }
    if(path==='/apps-tools/capabilities/openapi:passkeytest/connect'&&request.method()==='POST'){
      passkeyConnectionAttempts+=1;
      if(passkeyConnectionAttempts===1)return route.fulfill({status:401,contentType:'application/json',body:JSON.stringify({detail:{code:'reauthentication_required',message:'Fresh owner verification required.'}})});
      passkeyConnectionBodies.push(request.postDataJSON());
      return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({connected:true})});
    }
    return route.fulfill({status:404,contentType:'application/json',body:JSON.stringify({detail:'Not found'})});
  });

  await page.goto(base+'/capabilities/',{waitUntil:'domcontentloaded'});
  await page.getByRole('heading',{name:'Capability Console'}).waitFor();
  const card=page.locator('.cap').filter({hasText:'Weather forecast'});
  const disclosure=card.locator('details.cap-details');
  await disclosure.locator('summary').click();
  await disclosure.getByText('getForecast').waitFor();
  await disclosure.getByText('Declared operation schema').waitFor();
  await disclosure.getByText('Recent activity (2)').waitFor();
  await disclosure.getByText('1 recent failure event(s) recorded.').waitFor();
  const detailText=await disclosure.innerText();
  assert.match(detailText,/city/,'the declared operation schema should be visible');
  assert.match(detailText,/connected/i,'the safe connection state should be visible');
  assert.doesNotMatch(detailText,/never render raw audit payloads|private|token/i,'raw audit payloads and credentials must stay hidden');
  const keyCard=page.locator('.cap').filter({hasText:'API key test'});
  await keyCard.getByLabel('Credential type').selectOption('api_key_header');
  await keyCard.getByLabel('Secret token or API key').fill('test-secret');
  await keyCard.getByRole('button',{name:'Approve and connect'}).click();
  const reauth=page.getByRole('dialog',{name:'Verify it is you'});
  await reauth.getByLabel('Owner password').fill('owner-password');
  await reauth.getByRole('button',{name:'Verify'}).click();
  await page.waitForFunction(()=>document.body.innerText.includes('OpenAPI capability approved and connected.'));
  assert.deepEqual(reauthBodies,[{password:'owner-password'}],'a recent-verification challenge should be answered through the existing owner password route');
  assert.equal(connectionAttempts,2,'the original blocked action should be retried once after verification');
  assert.deepEqual(connectionBodies,[{auth_type:'api_key_header',api_key:'test-secret'}],'the connection should use the selected API-key header mode');
  const passkeyCard=page.locator('.cap').filter({hasText:'Passkey test'});
  await page.locator('#manager-notice').evaluate(element=>{element.textContent=''});
  await passkeyCard.getByRole('button',{name:'Approve and connect'}).click();
  await page.waitForFunction(()=>document.getElementById('manager-notice')?.textContent==='OpenAPI capability approved and connected.');
  assert.equal(passkeyConnectionAttempts,2,'the passkey challenge should retry the blocked action exactly once');
  assert.deepEqual(passkeyConnectionBodies,[{auth_type:'none'}],'the passkey retry should preserve the original request');
  assert.equal(passkeyReauthBodies.length,1,'passkey verification should complete through the existing passkey endpoint');
  assert.equal(passkeyReauthBodies[0].challenge_id,'challenge-1');
  assert.equal(passkeyReauthBodies[0].credential.rawId,'AQID','the browser credential should be serialized as base64url');
  assert.ok(requests.includes('/apps-tools/capabilities/openapi:demo'));
  assert.ok(requests.includes('/apps-tools/capabilities/openapi:demo/history'));
  assert.deepEqual(errors,['Failed to load resource: the server responded with a status of 401 (Unauthorized)','Failed to load resource: the server responded with a status of 401 (Unauthorized)'],'the only browser console error should be the intentionally blocked first request before reauthentication');
  console.log('Capability console detail check passed: schema, safe connection status, redacted activity history, and recent failures.');
}finally{
  await browser.close();
}
