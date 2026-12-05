import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const source=await readFile(new URL('../pwa/p307-file-preview.js',import.meta.url),'utf8');
const browser=await chromium.launch({headless:true});
try{
  const page=await browser.newPage();
  await page.setContent('<!doctype html><html><body><div id="moduleBody"></div></body></html>');
  await page.evaluate(()=>{
    const files=[
      {id:'file-a',title:'first.png',kind:'source',media_type:'image/png',indexing_state:'indexed'},
      {id:'file-b',title:'second.png',kind:'source',media_type:'image/png'}
    ];
    window.__p307Files=files;
    window.__deferAnalysis=false;window.__releaseAnalysis=null;
    window.vishnuChatBridge={api:async(path,options={})=>{
      if(path==='/projects/project-1')return {project:{id:'project-1',name:'Race test',files}};
      if(path.endsWith('/files/file-a/index'))return {state:'indexed',extracted_text:'Approved project scope: build a safe preview.'};
      if(path.endsWith('/index'))return {state:'pending',extracted_text:''};
      if(path.endsWith('/analysis')){const mode=JSON.parse(options.body||'{}').mode;if(window.__deferAnalysis)return new Promise(resolve=>{window.__releaseAnalysis=()=>resolve({project_id:'project-1',file_id:'file-a',mode,generated:true,saved:false,content:'Late analysis result.'})});return {project_id:'project-1',file_id:'file-a',mode,generated:true,saved:false,content:mode==='summary'?'Generated unverified summary.':'Generated key points.'}};
      if(path.includes('/content-ingestion/intelligence/'))return {intelligence:null};
      throw Error('Unexpected fixture API '+path);
    }};
    window.openModule=async()=>{};
    window.__openedProject=null;
    window.openProject=async(...args)=>{window.__openedProject=args;document.getElementById('projectChatForm')?.remove();document.body.insertAdjacentHTML('beforeend','<form id="projectChatForm"><textarea></textarea></form>')};
    window.vishnuProjectContext=()=>({id:'project-1',section:'chat'});
    const originalCreate=URL.createObjectURL.bind(URL),originalRevoke=URL.revokeObjectURL.bind(URL);
    window.__createdObjectUrls=[];window.__revokedObjectUrls=[];
    URL.createObjectURL=blob=>{const url=originalCreate(blob);window.__createdObjectUrls.push(url);return url};
    URL.revokeObjectURL=url=>{window.__revokedObjectUrls.push(url);originalRevoke(url)};
    const png=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lWQAAAAASUVORK5CYII='),char=>char.charCodeAt(0));
    window.__firstPreviewStarted=false;window.__firstPreviewResolved=false;window.__releaseFirstPreview=null;
    window.fetch=(input)=>{
      const url=String(input);
      if(url.endsWith('/files/file-a/download')){
        window.__firstPreviewStarted=true;
        return new Promise(resolve=>{window.__releaseFirstPreview=()=>{resolve(new Response(png,{headers:{'Content-Type':'image/png'}}));window.__firstPreviewResolved=true}});
      }
      if(url.endsWith('/files/file-b/download'))return Promise.resolve(new Response(png,{headers:{'Content-Type':'image/png'}}));
      return Promise.reject(Error('Unexpected fixture fetch '+url));
    };
  });
  await page.addScriptTag({content:source});
  await page.evaluate(()=>window.vishnuP307.open('project-1','file-a'));
  await page.waitForFunction(()=>window.__firstPreviewStarted);
  await page.evaluate(()=>window.vishnuP307.open('project-1','file-b'));
  const secondImage=page.locator('#moduleBody img[alt="Preview of second.png"]');
  await secondImage.waitFor();
  assert.equal(await page.locator('[data-p307-tab="chat"]').isDisabled(),true,'Chat tab stays disabled until the file has indexed text');
  assert.equal(await page.locator('[data-p307-tab="analysis"]').isDisabled(),true,'AI Analysis stays disabled until the file has indexed text');
  assert.equal(await page.locator('[data-p307-tab="points"]').isDisabled(),true,'Key Points stays disabled until the file has indexed text');
  const expectedUrl=await secondImage.getAttribute('src');
  assert.ok(expectedUrl?.startsWith('blob:'),'second file preview should own a blob URL');
  await page.evaluate(()=>window.__releaseFirstPreview());
  await page.waitForFunction(()=>window.__firstPreviewResolved&&window.__revokedObjectUrls.length===1);
  await page.evaluate(()=>window.vishnuP307.render());
  assert.equal(await page.locator('#moduleBody img[alt="Preview of second.png"]').getAttribute('src'),expectedUrl,
    'a late response from the first file must not replace the selected second file preview');
  assert.equal(await page.evaluate(()=>window.__revokedObjectUrls[0]),await page.evaluate(()=>window.__createdObjectUrls[1]),
    'the stale first-file object URL should be revoked');
  assert.equal(await page.evaluate(()=>window.__revokedObjectUrls.includes(window.__createdObjectUrls[0])),false,
    'the selected second-file object URL should remain live');
  await page.evaluate(()=>{window.__p307Files.splice(0);return window.vishnuP307.open('project-1','file-a')});
  const unauthorizedAlert=page.locator('#moduleBody [role="alert"] strong');
  await unauthorizedAlert.waitFor();
  assert.equal((await unauthorizedAlert.textContent()).trim(),'Project file unavailable or not authorized.');
  assert.equal(await page.evaluate(()=>window.__createdObjectUrls.length),2,
    'a file missing from the authorized Project projection must never trigger a content download');
  await page.evaluate(()=>{window.__p307Files.push({id:'file-a',title:'first.png',kind:'source',media_type:'image/png',indexing_state:'indexed'});return window.vishnuP307.open('project-1','file-a')});
  await page.locator('[data-p307-ask]').waitFor({state:'visible'});
  assert.equal(await page.locator('[data-p307-ask]').isEnabled(),true,'Ask Vishnu is enabled when canonical indexed text exists');
  assert.equal(await page.locator('[data-p307-tab="chat"]').isEnabled(),true,'Chat tab is enabled when canonical indexed text exists');
  assert.equal(await page.locator('[data-p307-tab="analysis"]').isEnabled(),true,'AI Analysis is enabled when canonical indexed text exists');
  assert.equal(await page.locator('[data-p307-tab="points"]').isEnabled(),true,'Key Points is enabled when canonical indexed text exists');
  await page.locator('[data-p307-tab="analysis"]').click();
  await page.getByText('Generated unverified summary.').waitFor();
  assert.match(await page.locator('.p307-analysis .p307-notice').textContent(),/not saved to the Project/,
    'AI Analysis renders an unsaved generated draft');
  await page.locator('[data-p307-tab="points"]').click();
  await page.getByText('Generated key points.').waitFor();
  await page.locator('[data-p307-tab="chat"]').click();
  assert.deepEqual(await page.evaluate(()=>window.__openedProject),['project-1','chat','file-a'],
    'The Chat tab opens the existing authorized Project chat focused on the selected file');
  assert.match(await page.locator('#projectChatForm textarea').inputValue(),/first\.png/,
    'Chat tab handoff drafts a file-specific prompt without sending it');
  await page.locator('[data-p307-ask]').click();
  assert.deepEqual(await page.evaluate(()=>window.__openedProject),['project-1','chat','file-a'],
    'Ask Vishnu opens the existing authorized Project chat focused on the selected file');
  assert.match(await page.locator('#projectChatForm textarea').inputValue(),/first\.png/,
    'handoff drafts a file-specific prompt without sending it');
  await page.evaluate(()=>window.vishnuP307.open('project-1','file-a'));
  await page.evaluate(()=>{window.__deferAnalysis=true});
  await page.locator('[data-p307-tab="analysis"]').click();
  await page.waitForFunction(()=>typeof window.__releaseAnalysis==='function');
  assert.equal(await page.locator('[data-p307-ask]').isDisabled(),true,'Ask Vishnu stays disabled during analysis');
  await page.evaluate(()=>{document.getElementById('moduleBody').innerHTML='<section>Projects workspace</section>'});
  await page.evaluate(()=>window.__releaseAnalysis());
  await page.waitForTimeout(30);
  assert.equal(await page.locator('#moduleBody').innerText(),'Projects workspace',
    'a late analysis response must not replace a destination opened after leaving File Preview');
  console.log('File Preview race browser check passed: late prior-file response is discarded and its object URL is revoked.');
}finally{await browser.close()}
