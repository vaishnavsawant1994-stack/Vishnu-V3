import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const base=(process.env.PWA_PREVIEW_URL||'http://127.0.0.1:8771').replace(/\/$/,'');
const audioPath=process.env.VISHNU_LIVE_VOICE_TEST_AUDIO;
assert.ok(audioPath,'Set VISHNU_LIVE_VOICE_TEST_AUDIO to a short generated local WAV sample.');
const audioBase64=(await readFile(audioPath)).toString('base64');
const screenPath=process.env.VISHNU_LIVE_VOICE_TEST_SCREEN;
assert.ok(screenPath,'Set VISHNU_LIVE_VOICE_TEST_SCREEN to a generated local JPEG screen fixture.');
const screenBase64=(await readFile(screenPath)).toString('base64');
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined});
try{
  const page=await browser.newPage({viewport:{width:1280,height:900},serviceWorkers:'block'});
  const errors=[],external=[],apiTraffic=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('dialog',dialog=>dialog.accept());
  page.on('request',request=>{const url=new URL(request.url());if(url.pathname.includes('/api/'))apiTraffic.push({method:request.method(),path:url.pathname})});
  page.on('request',request=>{const url=new URL(request.url());if(!['127.0.0.1','localhost'].includes(url.hostname))external.push(request.url())});
  await page.addInitScript(fixtures=>{
    const encoded=fixtures.audio,screenEncoded=fixtures.screen;
    Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{
      getUserMedia:async()=>{const track={enabled:true,stop(){},addEventListener(){}};return {getTracks:()=>[track],getAudioTracks:()=>[track]}},
      getDisplayMedia:async()=>{const track={stop(){},addEventListener(){}};return {getTracks:()=>[track],getVideoTracks:()=>[track]}}
    }});
    class LocalFixtureRecorder{
      constructor(_stream,options={}){this.mimeType=options.mimeType||'audio/webm';this.state='inactive'}
      start(){this.state='recording';queueMicrotask(()=>this.onstart?.())}
      stop(){this.state='inactive';queueMicrotask(()=>{const raw=Uint8Array.from(atob(encoded),char=>char.charCodeAt(0));this.ondataavailable?.({data:new Blob([raw],{type:this.mimeType})});this.onstop?.()})}
    }
    LocalFixtureRecorder.isTypeSupported=()=>true;
    Object.defineProperty(window,'MediaRecorder',{configurable:true,value:LocalFixtureRecorder});
    window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
    Object.defineProperty(window,'speechSynthesis',{configurable:true,value:{speaking:false,onvoiceschanged:null,getVoices(){return []},cancel(){this.speaking=false},speak(utterance){this.speaking=true;queueMicrotask(()=>{utterance.onstart?.();this.speaking=false;utterance.onend?.()})}}});
    Object.defineProperty(window.HTMLMediaElement.prototype,'srcObject',{configurable:true,get(){return this.__mediaStream},set(value){this.__mediaStream=value}});
    window.HTMLVideoElement.prototype.play=async function(){Object.defineProperty(this,'videoWidth',{configurable:true,value:640});Object.defineProperty(this,'videoHeight',{configurable:true,value:360});Object.defineProperty(this,'readyState',{configurable:true,value:2});this.dispatchEvent(new Event('loadeddata'))};
    window.HTMLVideoElement.prototype.pause=function(){};
    const nativeGetContext=window.HTMLCanvasElement.prototype.getContext,nativeToBlob=window.HTMLCanvasElement.prototype.toBlob;
    window.HTMLCanvasElement.prototype.getContext=function(...args){return this.dataset.p204Capture==='true'?{drawImage(){}}:nativeGetContext.apply(this,args)};
    window.HTMLCanvasElement.prototype.toBlob=function(callback,type,...args){if(this.dataset.p204Capture==='true'){const bytes=Uint8Array.from(atob(screenEncoded),char=>char.charCodeAt(0));callback(new Blob([bytes],{type}));return}return nativeToBlob.call(this,callback,type,...args)};
  },{audio:audioBase64,screen:screenBase64});
  await page.goto(base+'/web/',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.classList.contains('p2-home-ready'));
  await page.waitForFunction(()=>typeof window.vishnuVoiceBridge?.api==='function');
  const status=await page.evaluate(()=>window.api('/voice/local-status'));
  assert.equal(status.available,true,'the real Direct Home server should report local STT ready');
  assert.equal(status.mode,'local');

  await page.locator('[data-p204-entry]').first().click();
  await page.locator('#p204Root:not(.hidden)').waitFor();
  await page.waitForFunction(()=>window.vishnuP204.state.localSpeech===true);
  await page.locator('#p204Start').click();
  await page.getByText('Local recording is active. Vishnu will discard the audio after transcription.').waitFor();
  const transcription=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith('/api/voice/transcribe'),{timeout:30000}).then(response=>({response}),error=>({error}));
  const canonicalTurn=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith('/api/voice/turn'),{timeout:180000}).then(response=>({response}),error=>({error}));
  await page.locator('#p204Mute').click();
  const transcriptionResult=await transcription;
  if(transcriptionResult.error){console.log(JSON.stringify({apiTraffic,state:await page.evaluate(()=>window.vishnuP204.state),info:await page.locator('#p204Info').textContent(),status:await page.locator('#p204Status').textContent()}));throw transcriptionResult.error}
  const transcribed=await transcriptionResult.response.json();
  assert.equal(transcribed.local_only,true);
  const normalizedTranscript=String(transcribed.transcript||'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
  assert.match(normalizedTranscript,/purple lantern/);
  assert.match(normalizedTranscript,/7 4 2 6/);

  const turnResult=await canonicalTurn;
  if(turnResult.error){console.log(JSON.stringify({apiTraffic,state:await page.evaluate(()=>window.vishnuP204.state),info:await page.locator('#p204Info').textContent()}));throw turnResult.error}
  const turnResponse=turnResult.response;
  assert.equal(turnResponse.status(),200,'local transcript should reach the existing authenticated canonical voice route');
  await page.locator('[data-p204-tab="conversation"]').click();
  await page.getByText(transcribed.transcript,{exact:true}).waitFor({timeout:30000});
  await page.waitForFunction(()=>['idle','approval','error'].includes(window.vishnuP204.state.phase));

  const screenStatus=await page.evaluate(()=>window.api('/voice/screen-status'));
  assert.equal(screenStatus.available,true,'the authenticated Direct Home runtime should confirm its local screen OCR provider');
  const priorVoiceTurns=apiTraffic.filter(item=>item.path.endsWith('/api/voice/turn')&&item.method==='POST').length;
  await page.locator('#p204Share').click();
  await page.locator('#p204AnalyzeScreen').waitFor({state:'visible'});
  const screenRequest=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith('/api/voice/screen-ocr'),{timeout:180000}).then(response=>({response}),error=>({error}));
  await page.locator('#p204AnalyzeScreen').click();
  const screenResult=await screenRequest;
  if(screenResult.error)throw screenResult.error;
  assert.equal(screenResult.response.status(),200,'selected screen frame should be analyzed by the ready local provider');
  const extracted=await screenResult.response.json();
  assert.equal(extracted.local_only,true);
  assert.equal(extracted.persisted,false);
  assert.match(extracted.text,/ScreenMarker 5824/);
  assert.ok((await page.locator('#p204Text').inputValue()).includes(extracted.text),'locally extracted text must be shown for review');
  assert.equal(apiTraffic.filter(item=>item.path.endsWith('/api/voice/turn')&&item.method==='POST').length,priorVoiceTurns,'screen text must not be sent until the owner reviews and submits it');
  await page.locator('#p204Share').click();
  assert.deepEqual(external,[],'the local capture flow must not make browser requests to public hosts');
  assert.deepEqual(errors,[],errors.join(' | '));
  console.log('Direct Home local Live Voice passed: authenticated local speech transcription, canonical voice turn, consented screen capture, real local OCR, review-before-send, and no public browser requests.');
}finally{await browser.close()}
