import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const base=(process.env.PWA_PREVIEW_URL||'http://127.0.0.1:8795').replace(/\/$/,'');
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined});
let documentId='',savedLinkId='';
try{
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
  const errors=[],availabilityRequests=[],failedRequests=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',request=>{if(request.url().includes('/availability'))availabilityRequests.push({method:request.method(),url:request.url()})});
  page.on('requestfailed',request=>failedRequests.push({url:request.url(),error:request.failure()?.errorText}));
  await page.goto(base+'/web/',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
  await page.waitForFunction(()=>document.querySelector('#devicePill')?.textContent==='Trusted device');
  const source=await page.evaluate(async()=>window.vishnuChatBridge.api('/knowledge',{method:'POST',body:JSON.stringify({
    filename:'availability-control-live.txt',title:'Availability control live '+Date.now(),media_type:'text/plain',
    source:'owner:local-browser-check',access_class:'owner',item_kind:'document',
    text:'Availability control source. Distinctive phrase: violet cedar notebook.',metadata:{available_to_vishnu:true}
  })}));
  documentId=source.id;assert.ok(documentId,'the Knowledge source should be persisted in the isolated local runtime');
  await page.evaluate(id=>window.openKnowledgeDetail(id),documentId);
  await page.locator('[data-kd-tab="access"]').waitFor();
  await page.locator('[data-kd-tab="access"]').click();
  const toggle=page.locator('[data-kd-availability]');
  assert.equal(await toggle.getAttribute('aria-pressed'),'true');
  const availabilityPath=`/api/knowledge/${documentId}/availability`;
  const excluded=page.waitForResponse(response=>response.request().method()==='PATCH'&&new URL(response.url()).pathname.endsWith(availabilityPath),{timeout:12000}).catch(async error=>{throw new Error('Knowledge exclusion request did not complete: '+JSON.stringify({availabilityRequests,failedRequests,errors,detail:(await page.locator('#moduleBody').innerText()).slice(-800),pageUrl:page.url()})+'; '+error.message)});
  await toggle.click();
  assert.equal((await excluded).status(),200,'the authenticated Knowledge API should accept source exclusion');
  await page.waitForFunction(()=>document.querySelector('[data-kd-availability]')?.getAttribute('aria-pressed')==='false');
  assert.equal(await page.locator('[data-kd-tab="summary"]').isDisabled(),true);
  await page.locator('[data-kd-tab="content"]').click();
  assert.equal(await page.locator('[data-kd-ask]').count(),0,'excluded source should not offer source questions');
  const excludedSearch=await page.evaluate(()=>window.vishnuChatBridge.api('/knowledge/search?q=violet+cedar+notebook'));
  assert.deepEqual(excludedSearch.results,[],'excluded source should be absent from authorized retrieval');
  const blockedAnalysis=await page.evaluate(async id=>{
    const response=await fetch('/iphone/api/knowledge/'+encodeURIComponent(id)+'/analysis',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({mode:'summary'})});
    return {status:response.status,body:await response.json()};
  },documentId);
  assert.equal(blockedAnalysis.status,409,'server must deny analysis while source is excluded');

  await page.locator('[data-kd-tab="access"]').click();
  const included=page.waitForResponse(response=>response.request().method()==='PATCH'&&new URL(response.url()).pathname.endsWith(availabilityPath));
  await page.locator('[data-kd-availability]').click();
  assert.equal((await included).status(),200,'the authenticated Knowledge API should accept re-inclusion');
  await page.waitForFunction(()=>document.querySelector('[data-kd-availability]')?.getAttribute('aria-pressed')==='true');
  assert.equal(await page.locator('[data-kd-tab="summary"]').isDisabled(),false);
  const includedSearch=await page.evaluate(()=>window.vishnuChatBridge.api('/knowledge/search?q=violet+cedar+notebook'));
  assert.ok(includedSearch.results.some(row=>row.document_id===documentId),'included source should return to authorized retrieval');
  await page.evaluate(()=>window.openModule('knowledge'));
  await page.locator('.p3kn-page').waitFor();
  await page.locator('[data-kn-query]').fill('violet cedar notebook');
  await page.getByRole('button',{name:'Search indexed Knowledge content'}).click();
  const matchingPassage=page.locator(`[data-kn-search-open="${documentId}"]`).first();
  await matchingPassage.waitFor();
  assert.match(await matchingPassage.innerText(),/violet cedar notebook/,'the visible full-text search should show indexed passage content');
  await matchingPassage.click();
  await page.locator('.p3kd-page').waitFor();
  assert.match(await page.locator('.p3kd-source').innerText(),/Availability control live/,'a full-text result should open its canonical Knowledge source');
  const savedLink=await page.evaluate(()=>window.vishnuChatBridge.api('/knowledge',{method:'POST',body:JSON.stringify({filename:'unfetched-link.txt',title:'Unfetched local availability link '+Date.now(),item_kind:'link',link_url:'https://example.com/reference',access_class:'owner'})}));
  savedLinkId=savedLink.id;assert.ok(savedLinkId);
  await page.evaluate(id=>window.openKnowledgeDetail(id),savedLinkId);
  await page.locator('[data-kd-tab="access"]').click();
  const savedLinkAvailability=page.locator('[data-kd-availability]');
  assert.equal(await savedLinkAvailability.isDisabled(),true,'an unfetched saved link must not be enabled for Vishnu');
  assert.match(await page.locator('.p3kd-layout > main').innerText(),/Fetch and index this saved link before enabling it/);
  assert.deepEqual(errors,[],errors.join(' | '));
  console.log('Direct Home Knowledge passed: live full-text search opens cited source passages; source exclusion/re-inclusion, retrieval and analysis gates, question controls, and unfetched-link lockout work.');
}finally{
  for(const id of [documentId,savedLinkId].filter(Boolean)){try{await browser.contexts()[0]?.pages()[0]?.evaluate(async sourceId=>window.vishnuChatBridge.api('/knowledge/'+encodeURIComponent(sourceId)+'?confirm=true',{method:'DELETE'}),id)}catch{}}
  await browser.close();
}
