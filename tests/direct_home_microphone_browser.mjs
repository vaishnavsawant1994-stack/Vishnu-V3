import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const base=(process.env.PWA_PREVIEW_URL||'http://127.0.0.1:8771').replace(/\/$/,'');
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined});
try{
  const page=await browser.newPage({viewport:{width:1280,height:900},serviceWorkers:'block'});
  const errors=[];let turnPayload=null,turnCount=0;
  page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript(()=>{
    window.__recognitionStarts=0;window.__recognitionStops=0;
    window.SpeechRecognition=class{
      start(){window.__recognitionStarts++;window.__recognition=this;this.onstart?.()}
      stop(){window.__recognitionStops++;this.onend?.()}
    };
    window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
    const synth={speaking:false,getVoices:()=>[],cancel(){this.speaking=false},resume(){},speak(utterance){
      this.speaking=true;queueMicrotask(()=>{utterance.onstart?.();this.speaking=false;utterance.onend?.()});
    }};
    Object.defineProperty(window,'speechSynthesis',{configurable:true,value:synth});
  });
  await page.goto(base+'/web/',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
  await page.waitForFunction(()=>document.querySelector('#devicePill')?.textContent==='Trusted device');
  assert.equal(await page.evaluate(()=>window.__recognitionStarts),0,'Home must not start speech capture automatically');
  const conversationId=await page.evaluate(()=>currentConversationId);

  await page.route('**/web/api/voice/turn',async route=>{
    turnCount++;turnPayload=route.request().postDataJSON();
    await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({status:'ok',conversation_id:conversationId,conversation_title:'Direct Home voice check',reply:'Voice reply verified'})});
  });
  await page.route('**/web/api/conversations/**',async route=>{
    const url=new URL(route.request().url());
    if(route.request().method()==='GET'&&url.pathname.endsWith('/'+conversationId)){
      return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({conversation:{id:conversationId,title:'Direct Home voice check'},events:[
        {kind:'user_message',payload:{text:'Voice transcript verified'}},
        {kind:'assistant_message',payload:{text:'Voice reply verified'}}
      ]})});
    }
    return route.continue();
  });

  await page.locator('#micButton').click();
  await page.waitForFunction(()=>document.body.dataset.state==='listening');
  assert.equal(await page.evaluate(()=>window.__recognitionStarts),1,'microphone speech capture should begin only after the explicit button gesture');
  await page.locator('#micButton').click();
  await page.waitForFunction(()=>document.querySelector('#micButton')?.getAttribute('aria-label')==='Start hands-free conversation');
  assert.ok(await page.evaluate(()=>window.__recognitionStops)>0,'pausing voice should stop the active recognizer');
  assert.equal(turnCount,0,'pausing before speech must not send a voice turn');

  await page.locator('#micButton').click();
  await page.waitForFunction(()=>window.__recognitionStarts>=2&&document.querySelector('#micButton')?.getAttribute('aria-label')==='Stop hands-free conversation');
  await page.evaluate(()=>{
    const result=Object.assign([{transcript:'Voice transcript verified'}],{isFinal:true});
    window.__recognition.onresult({resultIndex:0,results:[result]});
  });
  await page.locator('#messageStream .message-entry.assistant').filter({hasText:'Voice reply verified'}).last().waitFor();
  assert.equal(turnCount,1,'one final transcript should send exactly one canonical voice turn');
  assert.equal(turnPayload.transcript,'Voice transcript verified');
  assert.equal(turnPayload.conversation_id,conversationId,'voice should continue the active canonical conversation');
  assert.match(turnPayload.request_id,/^[0-9a-f-]{36}$/i,'voice request should carry a unique request id');
  assert.deepEqual(errors,[],'Direct Home voice flow should not produce browser errors');
  console.log('Direct Home microphone passed: no automatic capture, explicit start/pause, one canonical voice turn, and active conversation preserved.');
}finally{await browser.close();}
