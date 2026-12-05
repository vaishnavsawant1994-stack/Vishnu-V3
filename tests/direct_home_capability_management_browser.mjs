import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const base=(process.env.PWA_PREVIEW_URL||'http://127.0.0.1:8771').replace(/\/$/,'');
const responsePath=response=>decodeURIComponent(new URL(response.url()).pathname);
const fixtureHost='1.1.1.1';
const isCapabilityListRefresh=response=>response.request().method()==='GET'&&responsePath(response).endsWith('/apps-tools/capabilities')&&new URL(response.url()).searchParams.get('limit')==='100';
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined});
try{
  const context=await browser.newContext({viewport:{width:1440,height:1000},serviceWorkers:'block'});
  const page=await context.newPage();
  const errors=[],externalRequests=[];
  let capabilityUiMocks=null;
  await context.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.hostname===fixtureHost){externalRequests.push(`${route.request().method()} ${url.pathname}`);await route.fulfill({status:502,contentType:'application/json',body:'{"error":"external fixture blocked by test"}'});return}
    if(capabilityUiMocks&&url.origin===new URL(base).origin&&decodeURIComponent(url.pathname)===capabilityUiMocks.approvalPath&&route.request().method()==='POST'){
      capabilityUiMocks.approvalInterceptCount++;
      capabilityUiMocks.approvedPayload=route.request().postDataJSON();
      await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({approval_id:capabilityUiMocks.approvalId,status:'approved',approved:true})});return;
    }
    if(capabilityUiMocks&&url.origin===new URL(base).origin&&decodeURIComponent(url.pathname)===capabilityUiMocks.executionPath&&route.request().method()==='POST'){
      capabilityUiMocks.mockedExecutionCount++;
      capabilityUiMocks.executionPayload=route.request().postDataJSON();
      await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({result:{id:'local-fixture-created'},verified:false,verification:'fixture-only',tool:'openapi_test_post'})});return;
    }
    await route.continue();
  });
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',request=>{
    const url=new URL(request.url());
    if(url.hostname===fixtureHost)externalRequests.push(`${request.method()} ${url.pathname}`);
  });
  await page.goto(`${base}/web/`,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'),{timeout:20000});
  await page.waitForFunction(()=>document.querySelector('#devicePill')?.textContent==='Trusted device',{timeout:20000});
  await page.locator('[data-app-module="tools"]:visible').first().click();
  try{await page.getByRole('heading',{name:'Apps & Tools'}).waitFor()}catch(error){
    console.error('Apps & Tools navigation diagnostic:',JSON.stringify({url:page.url(),body:(await page.locator('body').innerText()).slice(0,1800),pageErrors:errors}));
    throw error;
  }
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'the Tools page and new capability entry should fit a phone viewport');
  await page.locator('#appsCapabilityManager').waitFor({state:'visible'});
  await page.locator('#appsCapabilityManager').click();
  await page.getByRole('heading',{name:'Capability Console'}).waitFor();
  await page.getByRole('heading',{name:'API and MCP management'}).waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'the capability manager should fit a phone viewport');

  const documentValue={
    openapi:'3.1.0',
    info:{title:'Local capability browser fixture',version:'1.0.0'},
    servers:[{url:`https://${fixtureHost}`}],
    paths:{'/weather':{get:{operationId:'getLocalForecast',summary:'Local test forecast',parameters:[{name:'city',in:'query',required:true,schema:{type:'string'}}],responses:{'200':{description:'Fixture response'}}}},'/items':{post:{operationId:'createLocalItem',summary:'Local test write',requestBody:{required:true,content:{'application/json':{schema:{type:'object',required:['name'],properties:{name:{type:'string',maxLength:40}}}}}},responses:{'200':{description:'Fixture response'}}}}}
  };
  await page.locator('#openapi-json').fill(JSON.stringify(documentValue));
  const importResponse=page.waitForResponse(response=>response.url().endsWith('/apps-tools/capabilities/openapi')&&response.request().method()==='POST');
  await page.locator('#import-openapi').click();
  const imported=await importResponse;
  assert.equal(imported.status(),200,'the authenticated owner should be able to import the local OpenAPI fixture');
  assert.deepEqual(await imported.json(),{discovered:2,executable:false},'discovery must return inert capabilities');
  await page.getByText('Imported 2 inert operations.').waitFor();
  const capabilityId=await page.evaluate(async()=>{
    const response=await fetch('/iphone/api/apps-tools/capabilities?query=Local%20test%20forecast',{credentials:'same-origin',cache:'no-store'});
    const result=await response.json();
    return result.capabilities?.find(item=>item.operation_id==='getLocalForecast')?.id||null;
  });
  assert.ok(capabilityId,'the canonical API should return the discovered capability identifier');

  const card=page.locator('.cap').filter({hasText:'Local test forecast'});
  await card.waitFor();
  await card.locator('details.cap-details summary').click();
  await card.getByText('Declared operation schema').waitFor();
  const detail=await card.innerText();
  assert.match(detail,/getLocalForecast/,'the imported operation identifier should be visible');
  assert.match(detail,/city/,'the declared input schema should be visible');
  assert.match(detail,/discovered/i,'the capability should remain in the discovered state');
  assert.doesNotMatch(detail,/connected|approved/i,'discovery must not imply a connection or approval');

  const credential='fixture-api-key-DO-NOT-SEND';
  await card.getByLabel('Credential type').selectOption('api_key_header');
  await card.getByLabel('Secret token or API key').fill(credential);
  const connectResponse=page.waitForResponse(response=>responsePath(response).endsWith(`/apps-tools/capabilities/${capabilityId}/connect`)&&response.request().method()==='POST');
  const connectedListRefresh=page.waitForResponse(isCapabilityListRefresh);
  await card.getByRole('button',{name:'Approve and connect'}).click();
  const connected=await connectResponse;
  await connectedListRefresh;
  assert.equal(connected.status(),200,'freshly verified owner can connect the discovered API capability');
  const connectionResult=await connected.json();
  assert.equal(connectionResult.connected,true);
  assert.ok(!JSON.stringify(connectionResult).includes(credential),'connection responses must not return the credential');
  await page.getByText('OpenAPI capability approved and connected.').waitFor();
  let connectedCard=page.locator('.cap').filter({hasText:'Local test forecast'});
  assert.ok(!(await connectedCard.innerText()).includes(credential),'the capability card must never redisplay the credential');
  await connectedCard.locator('details.cap-details summary').click();
  await connectedCard.getByText('Credential configured',{exact:true}).waitFor();

  const replacementCredential='fixture-api-key-ROTATED';
  await connectedCard.getByLabel('Secret token or API key').fill(replacementCredential);
  const rotateResponse=page.waitForResponse(response=>responsePath(response).endsWith(`/apps-tools/capabilities/${capabilityId}/credentials/rotate`)&&response.request().method()==='POST');
  await connectedCard.getByRole('button',{name:'Rotate credential'}).click();
  const rotated=await rotateResponse;
  assert.equal(rotated.status(),200,'credential rotation should use the owner API');
  const rotationResult=await rotated.json();
  assert.equal(rotationResult.rotated,true);
  assert.ok(!JSON.stringify(rotationResult).includes(replacementCredential),'rotation responses must not return the replacement credential');
  await page.getByText('Credential rotated securely.').waitFor();
  assert.equal(await connectedCard.getByLabel('Secret token or API key').inputValue(),'','the UI must clear the credential field after rotation');

  let disconnectRequests=0;
  page.on('request',request=>{if(decodeURIComponent(new URL(request.url()).pathname).endsWith(`/apps-tools/capabilities/${capabilityId}/disconnect`))disconnectRequests++});
  page.once('dialog',dialog=>dialog.dismiss());
  await connectedCard.getByRole('button',{name:'Disconnect'}).click();
  assert.equal(disconnectRequests,0,'cancelling disconnect must preserve the connection and credential');
  page.once('dialog',dialog=>dialog.accept());
  const disconnectResponse=page.waitForResponse(response=>responsePath(response).endsWith(`/apps-tools/capabilities/${capabilityId}/disconnect`)&&response.request().method()==='POST');
  const revokedListRefresh=page.waitForResponse(isCapabilityListRefresh);
  await connectedCard.getByRole('button',{name:'Disconnect'}).click();
  const disconnected=await disconnectResponse;
  await revokedListRefresh;
  assert.equal(disconnected.status(),200,'confirmed disconnect should revoke the capability through the owner API');
  assert.deepEqual(await disconnected.json(),{connected:false,capability_id:capabilityId});
  const revokedCard=page.locator('.cap').filter({hasText:'Local test forecast'});
  await revokedCard.locator('details.cap-details summary').click();
  const revokedCredentialStatus=revokedCard.locator('.cap-detail-row').filter({hasText:'Credential status'});
  await revokedCredentialStatus.waitFor();
  assert.match(await revokedCredentialStatus.innerText(),/No credential configured/,'revoked capabilities must report that the credential is cleared');
  assert.match(await revokedCard.innerText(),/revoked/i,'revocation state must remain visible after refresh');
  assert.ok(!(await revokedCard.innerText()).includes(credential)&&!(await revokedCard.innerText()).includes(replacementCredential),'neither the old nor rotated credential may appear after revocation');

  const writeCapabilityId=await page.evaluate(async()=>{
    const response=await fetch('/iphone/api/apps-tools/capabilities?query=Local%20test%20write',{credentials:'same-origin',cache:'no-store'});
    const result=await response.json();
    return result.capabilities?.find(item=>item.operation_id==='createLocalItem')?.id||null;
  });
  assert.ok(writeCapabilityId,'the canonical API should return the discovered write capability identifier');
  let writeCard=page.locator('.cap').filter({hasText:'Local test write'});
  await writeCard.waitFor();
  await writeCard.locator('details.cap-details summary').click();
  const writeConnect=page.waitForResponse(response=>responsePath(response).endsWith(`/apps-tools/capabilities/${writeCapabilityId}/connect`)&&response.request().method()==='POST');
  const writeListRefresh=page.waitForResponse(isCapabilityListRefresh);
  await writeCard.getByRole('button',{name:'Approve and connect'}).click();
  assert.equal((await writeConnect).status(),200,'the owner can connect the inert local write capability');
  await writeListRefresh;
  writeCard=page.locator('.cap').filter({hasText:'Local test write'});
  await writeCard.locator('details.cap-details summary').click();
  const parameters=writeCard.getByLabel('Declared operation parameters (JSON)');
  await parameters.fill(JSON.stringify({body:{name:'safe local approval fixture'}}));
  const approvalResponse=page.waitForResponse(response=>responsePath(response).endsWith(`/apps-tools/capabilities/${writeCapabilityId}/execution-approvals`)&&response.request().method()==='POST');
  await writeCard.getByRole('button',{name:'Request one-use owner approval'}).click();
  const pendingApproval=await approvalResponse;
  assert.equal(pendingApproval.status(),200,'the UI should request a durable exact-parameter approval');
  const pendingApprovalData=await pendingApproval.json();
  assert.ok(pendingApprovalData.approval_id,'the owner API should return an approval identifier');
  const approvalPayload=pendingApproval.request().postDataJSON();
  assert.deepEqual(approvalPayload,{parameters:{body:{name:'safe local approval fixture'}}},'the approval request should bind the exact operation parameters');
  assert.equal(await parameters.isDisabled(),true,'the UI must lock operation parameters after requesting approval');
  await writeCard.getByRole('button',{name:'Approve and execute POST'}).waitFor();
  capabilityUiMocks={
    approvalId:pendingApprovalData.approval_id,
    approvalPath:`/web/api/apps-tools/capabilities/${writeCapabilityId}/execution-approvals/${pendingApprovalData.approval_id}/approve`,
    executionPath:`/web/api/apps-tools/capabilities/${writeCapabilityId}/execute`,
    approvedPayload:null,executionPayload:null,mockedExecutionCount:0,approvalInterceptCount:0,
  };
  let approvalPrompt='';
  page.once('dialog',async dialog=>{approvalPrompt=dialog.message();await dialog.accept()});
  const executeResponse=page.waitForResponse(response=>responsePath(response).endsWith(`/apps-tools/capabilities/${writeCapabilityId}/execute`)&&response.request().method()==='POST');
  await writeCard.getByRole('button',{name:'Approve and execute POST'}).click();
  const executed=await executeResponse;
  assert.equal(executed.status(),200,`confirmed approval should continue through the capability execution UI (approval intercepts=${capabilityUiMocks.approvalInterceptCount}, execute intercepts=${capabilityUiMocks.mockedExecutionCount}, url=${executed.url()}, response=${await executed.text()})`);
  assert.match(approvalPrompt,/Approve this POST operation/,'the owner must explicitly confirm the external write');
  assert.deepEqual(capabilityUiMocks.approvedPayload,{parameters:approvalPayload.parameters},'the approval call must use the locked parameter snapshot');
  assert.deepEqual(capabilityUiMocks.executionPayload,{parameters:approvalPayload.parameters,approval_id:pendingApprovalData.approval_id},'execution must use the same parameters and one-use approval ID');
  assert.equal(capabilityUiMocks.mockedExecutionCount,1,'the write action should be dispatched once');
  const operationNotice=page.locator('#manager-notice');
  await operationNotice.filter({hasText:'Operation completed:'}).waitFor();
  assert.match(await operationNotice.innerText(),/\{"id":"local-fixture-created"\}/,'the UI should render the confirmed operation result');
  assert.equal(await writeCard.getByRole('button',{name:'Execution sent'}).isDisabled(),true,'the UI must not offer an immediate second dispatch');
  assert.deepEqual(externalRequests,[],'the browser journey must not contact the OpenAPI fixture host');
  assert.deepEqual(errors,[],'the Apps & Tools and capability-detail journey should not raise browser errors');
  console.log('Direct Home capability lifecycle check passed: inert discovery, credential lifecycle, exact-parameter approval and confirmation UI, single dispatch intent, and no external host contact.');
}finally{
  await browser.close();
}
