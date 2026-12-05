import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {access} from 'node:fs/promises';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const base=(process.env.PWA_PREVIEW_URL||'http://127.0.0.1:8771').replace(/\/$/,'');
const firstAudio=process.env.VISHNU_MEDIA_TEST_AUDIO;
const secondAudio=process.env.VISHNU_MEDIA_TEST_AUDIO_SECOND;
const videoPath=process.env.VISHNU_MEDIA_TEST_VIDEO;
assert.ok(firstAudio&&secondAudio&&videoPath,'Set the two local speech samples and the local test video path.');
await access(firstAudio);await access(secondAudio);await access(videoPath);
const normalizeTranscript=value=>String(value||'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined});
try{
  const page=await browser.newPage({viewport:{width:1280,height:900},serviceWorkers:'block'});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(base+'/web/',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
  await page.waitForFunction(()=>document.querySelector('#devicePill')?.textContent==='Trusted device');

  const status=await page.evaluate(()=>window.api('/knowledge/media/status'));
  assert.equal(status.available,true,'the authenticated media readiness route should report the configured local provider');
  assert.equal(status.speech_available,true);
  assert.ok(status.audio_formats.includes('.wav'));
  assert.ok(status.video_formats.includes('.mp4'),'the local decoder should enable supported video files when local speech is available');

  await page.evaluate(()=>window.openModule('knowledge'));
  await page.locator('#moduleBody .p3kn-page').waitFor();
  const knowledgeAccept=(await page.locator('#p3kn-upload').getAttribute('accept')||'').split(',');
  for(const ext of status.supported_formats)assert.ok(knowledgeAccept.includes(ext),'the visible Knowledge picker must match ready local media formats: '+ext);
  assert.match(await page.locator('[data-kn-upload-help]').innerText(),/Local speech and media decoding are ready/);

  const upload=async(audioPath,query)=>{
    const pending=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith('/api/knowledge'),{timeout:180000});
    await page.locator('#p3kn-upload').setInputFiles(audioPath);
    const response=await pending;
    assert.equal(response.status(),200,'visible Knowledge upload must transcribe the local audio file');
    const document=await response.json();
    const search=await page.evaluate(async value=>window.api('/knowledge/search?q='+encodeURIComponent(value)),query);
    const hit=(search.results||[]).find(item=>item.document_id===document.id);
    assert.ok(hit,'the canonical private Knowledge search should find the spoken words');
    assert.ok(normalizeTranscript(hit.excerpt).includes(normalizeTranscript(query)),'transcript should retain the recognized local speech');
    assert.equal(hit.citation.location.extraction_method,'speech');
    assert.equal(hit.citation.location.timestamp_start,0);
    assert.ok(hit.citation.location.timestamp_end>0);
    return document;
  };
  const first=await upload(firstAudio,'Purple lantern 7 4 2 6');
  await page.evaluate(()=>window.openModule('home'));
  await page.waitForFunction(()=>document.querySelector('#attachmentInput')?.accept.includes('.wav'),null,{timeout:10000});
  const chatAccept=(await page.locator('#attachmentInput').getAttribute('accept')||'').split(',');
  assert.ok(chatAccept.includes('.wav'),'chat Add a document input should reveal WAV only after local media readiness');
  const chatUpload=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith('/api/knowledge'),{timeout:180000});
  await page.locator('#attachmentInput').setInputFiles(secondAudio);
  const chatResponse=await chatUpload;
  assert.equal(chatResponse.status(),200,'chat Add a document should use the same local transcript ingestion route');
  const second=await chatResponse.json();
  const chatSearch=await page.evaluate(async value=>window.api('/knowledge/search?q='+encodeURIComponent(value)),'Cedar compass 3 5 8');
  const chatHit=(chatSearch.results||[]).find(item=>item.document_id===second.id);
  assert.ok(chatHit,'chat-uploaded speech should be searchable in Knowledge');
  assert.equal(chatHit.citation.location.extraction_method,'speech');
  await page.evaluate(()=>window.openModule('knowledge'));
  await page.locator('#moduleBody .p3kn-page').waitFor();
  const videoAccept=(await page.locator('#p3kn-upload').getAttribute('accept')||'').split(',');
  assert.ok(videoAccept.includes('.avi'),'the visible Knowledge picker should expose video only when a local media provider is ready');
  const videoUpload=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith('/api/knowledge'),{timeout:180000});
  await page.locator('#p3kn-upload').setInputFiles(videoPath);
  const videoResponse=await videoUpload;assert.equal(videoResponse.status(),200,'the local video should upload through the visible Knowledge source control');
  const videoDocument=await videoResponse.json();
  const videoSearch=await page.evaluate(async value=>window.api('/knowledge/search?q='+encodeURIComponent(value)),'Frame Ruby Beacon');
  const frameHit=(videoSearch.results||[]).find(item=>item.document_id===videoDocument.id);
  assert.ok(frameHit,'local frame OCR should be searchable in canonical Knowledge');
  assert.equal(frameHit.citation.location.extraction_method,'ocr');
  assert.equal(frameHit.citation.location.timestamp_start,1);
  assert.equal(first.access_class,'owner');
  assert.deepEqual(errors,[]);
  console.log('Direct Home local media browser passed: authenticated readiness, conditional Knowledge/chat media formats, local speech transcription, video-frame OCR, searchable uploads and timestamped citations.');
}finally{
  await browser.close();
}
