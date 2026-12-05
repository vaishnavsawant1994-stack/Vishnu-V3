import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const root=new URL('../',import.meta.url);
const script=await readFile(new URL('pwa/p3-knowledge-library.js',root),'utf8');
const css=await readFile(new URL('pwa/p3-knowledge-library.css',root),'utf8');
const calls=[];
const sourceDocument={id:'source-1',title:'Product launch notes',filename:'launch.md',media_type:'text/markdown',source:'owner-upload',access_class:'owner',metadata:{knowledge_kind:'document',available_to_vishnu:true},content:'The violet cedar notebook contains the signed handoff checklist.'};
const hit={document_id:sourceDocument.id,excerpt:'<img src=x onerror=alert(1)> The violet cedar notebook contains the signed handoff checklist.',citation:{document_id:sourceDocument.id,title:sourceDocument.title,version:4,page_start:3,page_end:4,chunk:7}};
const server=createServer((_request,response)=>{response.writeHead(200,{'content-type':'text/html'});response.end('<main id="moduleBody"></main><div id="modulePanel" data-surface="knowledge"></div>')});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true});
try{
  for(const viewport of [{width:390,height:844,isMobile:true},{width:1280,height:900,isMobile:false}]){
    const page=await browser.newPage({viewport,isMobile:viewport.isMobile,hasTouch:viewport.isMobile});
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.addStyleTag({content:css});
    await page.evaluate(({sourceDocument,hit})=>{
      window.escapeHtml=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
      window.__calls=[];window.__openedId='';window.__source=sourceDocument;window.__hit=hit;
      window.api=async path=>{
        window.__calls.push(path);
        if(path.startsWith('/knowledge/search?'))return {results:[window.__hit]};
        if(path==='/knowledge/ocr/status')return {available:false,supported_formats:[]};
        if(path==='/knowledge/collections')return {collections:[]};
        if(path==='/knowledge/sources')return {sources:[]};
        if(path.startsWith('/knowledge?'))return {documents:[window.__source]};
        if(path==='/knowledge/source-1')return window.__source;
        throw new Error('Unexpected Knowledge API call: '+path);
      };
      window.openKnowledgeDetail=async id=>{window.__openedId=id};
      window.openModule=async name=>{document.getElementById('modulePanel').dataset.surface=name};
      window.showToast=()=>{};
    },{sourceDocument,hit});
    await page.addScriptTag({content:script});
    await page.evaluate(()=>window.openModule('knowledge'));
    await page.locator('[data-kn-query]').fill('violet cedar notebook');
    const searchButton=page.getByRole('button',{name:'Search indexed Knowledge content'});
    await searchButton.waitFor();assert.equal(await searchButton.isDisabled(),false);
    await searchButton.click();
    const result=page.locator('[data-kn-search-open="source-1"]');
    await result.waitFor();
    assert.match(await result.innerText(),/Product launch notes/);
    assert.match(await result.innerText(),/Page 3–4 · Version 4/);
    assert.match(await result.innerText(),/signed handoff checklist/);
    assert.equal(await result.locator('img').count(),0,'indexed excerpts must render as text, not executable markup');
    if(viewport.isMobile){const geometry=await page.evaluate(()=>({width:innerWidth,scrollWidth:document.documentElement.scrollWidth}));assert.ok(geometry.scrollWidth<=geometry.width+2,JSON.stringify(geometry));}
    await result.click();
    assert.equal(await page.evaluate(()=>window.__openedId),'source-1','a passage result should open its canonical Knowledge source');
    assert.ok((await page.evaluate(()=>window.__calls)).includes('/knowledge/search?q=violet%20cedar%20notebook'));
    await page.close();
  }
  console.log('Knowledge Library full-text Chromium check passed at phone and desktop widths: indexed passage search, page/version citation, safe excerpt rendering, and canonical source opening.');
}finally{await browser.close();await new Promise(resolve=>server.close(resolve))}
