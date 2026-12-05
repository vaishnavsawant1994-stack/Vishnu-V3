import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const source=await readFile(new URL('../pwa/p3-knowledge-library.js',import.meta.url),'utf8');
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined});
try{
  const page=await browser.newPage();
  const errors=[],calls=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('http://vishnu.test/**',route=>route.fulfill({status:200,contentType:'text/html',body:'<div id="modulePanel" data-surface="knowledge"></div><main id="moduleBody"></main>'}));
  await page.addInitScript(()=>{
    window.escapeHtml=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    window.showToast=()=>{};
    window.api=async(path,options={})=>{
      const response=await fetch('/iphone/api'+path,{...options,headers:{'Content-Type':'application/json',...(options.headers||{})}});
      const result=await response.json();if(!response.ok)throw new Error(result.detail||`HTTP ${response.status}`);return result;
    };
    window.openModule=async()=>{};
  });
  let current={id:'link-v1',title:'Saved article',filename:'saved-article.link',source:'owner:link',access_class:'private',created_at:'today',updated_at:'today',metadata:{knowledge_kind:'link',link_url:'https://example.com/article',link_status:'saved_only',available_to_vishnu:false}};
  let collections=[{id:'collection-1',title:'Reading list',item_count:1}];
  await page.route('http://vishnu.test/iphone/api/**',async route=>{
    const request=route.request(),url=new URL(request.url()),path=url.pathname.replace('/iphone/api','');
    calls.push({method:request.method(),path});
    if(path==='/knowledge'&&request.method()==='GET')return route.fulfill({json:{documents:[current]}});
    if(path==='/knowledge/collections'&&request.method()==='GET')return route.fulfill({json:{collections}});
    if(path==='/knowledge/collections/collection-1'&&request.method()==='PATCH'){
      collections=[{...collections[0],...request.postDataJSON()}];return route.fulfill({json:collections[0]});
    }
    if(path==='/knowledge/collections/collection-1'&&url.search==='?confirm=true'&&request.method()==='DELETE'){
      collections=[];return route.fulfill({json:{ok:true,collection_id:'collection-1',items_retained:true}});
    }
    if(path==='/knowledge/sources')return route.fulfill({json:{sources:[]}});
    if(path==='/knowledge/link-v1'&&request.method()==='GET')return route.fulfill({json:current});
    if(path==='/knowledge/link-v1/refresh-link'&&request.method()==='POST'){
      current={...current,id:'link-v2',updated_at:'later',metadata:{...current.metadata,link_status:'fetched',content_is_untrusted:true,available_to_vishnu:false}};
      return route.fulfill({json:current});
    }
    if(path==='/knowledge'&&request.method()==='GET')return route.fulfill({json:{documents:[current]}});
    if(path==='/knowledge/link-v2'&&request.method()==='GET')return route.fulfill({json:current});
    if(path==='/knowledge/link-v2/availability'&&request.method()==='PATCH'){
      const body=request.postDataJSON();current={...current,metadata:{...current.metadata,available_to_vishnu:body.available_to_vishnu}};
      return route.fulfill({json:current});
    }
    return route.fulfill({status:404,json:{detail:`Unexpected ${request.method()} ${path}`} });
  });
  await page.goto('http://vishnu.test/');
  await page.addScriptTag({content:source});
  await page.evaluate(()=>window.openModule('knowledge'));
  await page.locator('[data-kn-open="link-v1"]').click();
  const fetch=page.locator('[data-kn-action="refresh-link"]');
  assert.equal(await fetch.textContent(),'Fetch page content');
  assert.equal(await page.locator('[data-kn-action="toggle-availability"]').isDisabled(),true);
  await fetch.click();
  await page.locator('[data-kn-open="link-v2"]').waitFor();
  assert.match(await page.locator('[data-kn-link-status]').textContent(),/untrusted/i);
  assert.match(await page.locator('[data-kn-link-status]').textContent(),/remains unavailable/i);
  assert.equal(await page.locator('[data-kn-action="toggle-availability"]').textContent(),'Enable for Vishnu');
  assert.equal(current.metadata.available_to_vishnu,false,'fetch must not enable content for Vishnu');
  await page.locator('[data-kn-action="toggle-availability"]').click();
  assert.equal(current.metadata.available_to_vishnu,true,'owner action should enable fetched content');
  assert.equal(calls.filter(x=>x.path.endsWith('/refresh-link')).length,1);
  assert.equal(calls.filter(x=>x.path.endsWith('/availability')).length,1);
  await page.locator('[data-kn-view="collections"]').click();
  await page.locator('[data-kn-collection-edit="collection-1"]').waitFor();
  page.once('dialog',dialog=>dialog.accept('Updated reading list'));
  await page.locator('[data-kn-collection-edit="collection-1"]').click();
  await page.getByText('Updated reading list',{exact:true}).waitFor();
  page.once('dialog',dialog=>dialog.accept());
  await page.locator('[data-kn-collection-delete="collection-1"]').click();
  await page.locator('text=No collections yet').waitFor();
  assert.ok(calls.some(x=>x.method==='PATCH'&&x.path==='/knowledge/collections/collection-1'));
  assert.ok(calls.some(x=>x.method==='DELETE'&&x.path==='/knowledge/collections/collection-1'));
  assert.deepEqual(errors,[]);
  assert.equal(current.id,'link-v2','deleting a collection must leave Knowledge documents intact');
  console.log('Knowledge UI journeys passed: link fetch stays opt-in; collection rename/delete uses canonical APIs and retains items.');
}finally{await browser.close();}
