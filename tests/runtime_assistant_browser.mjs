import assert from 'node:assert/strict';
import { readFile, mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';

const [sphere, assistant, css, canonical] = await Promise.all([
  readFile(new URL('../pwa/neural-sphere.js', import.meta.url),'utf8'),
  readFile(new URL('../pwa/runtime-assistant.js', import.meta.url),'utf8'),
  readFile(new URL('../pwa/runtime-assistant.css', import.meta.url),'utf8'),
  readFile(new URL('../pwa/genesis-neural-sphere.js', import.meta.url),'utf8'),
]);
const browser = await chromium.launch({ headless:true, args:['--enable-webgl','--use-gl=angle','--use-angle=swiftshader'] });
try {
  const page = await browser.newPage({ viewport:{width:1536,height:1024}, reducedMotion:'reduce' });
  await page.route('http://localhost/**', route => {
    if (new URL(route.request().url()).pathname === '/iphone/genesis-neural-sphere.js') {
      return route.fulfill({status:200,contentType:'text/javascript',body:canonical});
    }
    if (route.request().url().endsWith('/iphone/api/access/options')) {
      return route.fulfill({status:200,contentType:'application/json',body:'{"creation_available":true}'});
    }
    return route.fulfill({contentType:'text/html', body:'<!doctype html><html><head></head><body style="margin:0;background:#00060e"><div id="enrollPanel"></div></body></html>'});
  });
  await page.goto('http://localhost/');
  await page.addStyleTag({content:css});
  await page.addScriptTag({content:sphere});
  await page.addScriptTag({content:assistant});
  await page.evaluate(() => {
    window.backVisits = 0;
    window.vishnuRuntimeAssistant.mount(document.getElementById('enrollPanel'), {
      origin:'recovery', onBack(origin) { window.backVisits++; window.lastOrigin = origin; },
    });
  });
  assert.match(await page.locator('#rtaTitle').innerText(), /Runtime Connection Assistant/);
  assert.equal(await page.locator('.rta-canvas').count(),1);
  await page.waitForFunction(() => document.querySelector('#rtaCanvas')?.dataset.neuralRenderer === 'webgl');
  assert.equal(await page.locator('#rtaCanvas').getAttribute('data-neural-renderer'), 'webgl', 'P1-10 must use the canonical WebGL neural geometry');
  assert.equal(await page.locator('[role="radio"]').count(),3);
  assert.equal(await page.locator('[role="radio"][aria-checked="true"]').count(),1);
  assert.equal(await page.locator('img').count(),0,'live 3D is drawn by shared neural renderer');
  await mkdir('artifacts',{recursive:true});
  for(const [width,height] of [[1536,1024],[1920,1080],[1366,768],[820,1180],[390,844],[430,932],[360,800]]) {
    await page.setViewportSize({width,height});
    await page.screenshot({path:'artifacts/p1-10-preview-'+width+'x'+height+'.png',fullPage:false});
    if (width <= 820) {
      // P1-10 uses an internal fixed modal scroll container: capture its
      // bottom viewport as well so all choices, help and buttons are reviewed.
      await page.locator('[data-runtime-continue]').scrollIntoViewIfNeeded();
      const button = await page.locator('[data-runtime-continue]').boundingBox();
      assert.ok(button && button.y >= 0 && button.y + button.height <= height + 1,
        'Continue must be reachable by scrolling at '+width+'x'+height);
      await page.screenshot({path:'artifacts/p1-10-preview-'+width+'x'+height+'-bottom.png'});
      await page.locator('#rtaTitle').scrollIntoViewIfNeeded();
    }
    const size = await page.evaluate(() => ({
      document:document.documentElement.scrollWidth, viewport:window.innerWidth,
    }));
    assert.ok(size.document<=size.viewport+1,'horizontal overflow at '+width+'x'+height);
  }
  await page.setViewportSize({width:1536,height:1024});
  const local = page.locator('[data-runtime-choice="local"]');
  await local.click();
  assert.equal(await local.getAttribute('aria-checked'),'true');
  assert.equal(await page.locator('[role="radio"][aria-checked="true"]').count(),1);
  await local.press('ArrowDown');
  assert.equal(await page.locator('[data-runtime-choice="hosted"]').getAttribute('aria-checked'),'true');
  await page.locator('[data-runtime-continue]').click();
  assert.match(await page.locator('[data-runtime-flow="hosted"]').innerText(), /hosting account/);
  assert.equal(await page.locator('#rtaHostedConsent').isChecked(),false);
  await page.locator('.rta-provider-link').click();
  assert.match(await page.locator('#rtaStatus').innerText(),/Review and accept/);
  await page.locator('[data-runtime-back]').click();
  assert.equal(await page.locator('[data-runtime-flow]').count(),0,'back closes detail without leaving original journey');
  await page.locator('[data-runtime-back]').click();
  assert.equal(await page.evaluate(()=>window.backVisits),1);
  assert.equal(await page.evaluate(()=>window.lastOrigin),'recovery');

  await page.evaluate(() => window.vishnuRuntimeAssistant.mount(document.getElementById('enrollPanel'),{origin:'create'}));
  await page.locator('[data-runtime-choice="existing"]').click();
  await page.locator('[data-runtime-continue]').click();
  await page.locator('#rtaAddress').fill('https://example.test/?token=secret');
  await page.locator('[data-runtime-open]').click();
  assert.match(await page.locator('#rtaStatus').innerText(),/Do not include/);
  await page.locator('#rtaAddress').fill('http://remote.example.test/');
  await page.locator('[data-runtime-open]').click();
  assert.match(await page.locator('#rtaStatus').innerText(),/HTTPS/);
  await page.locator('#rtaAddress').fill('https://runtime.example.test');
  await page.locator('[data-runtime-open]').click();
  assert.match(await page.locator('#rtaStatus').innerText(),/has NOT verified/);
  assert.equal(await page.locator('[data-runtime-open]').isEnabled(),true);
  // Programmatic changes without an input event cannot bypass destination review.
  await page.evaluate(() => { document.querySelector('#rtaAddress').value='https://different.example.test'; });
  await page.locator('[data-runtime-open]').click();
  assert.match(await page.locator('#rtaStatus').innerText(), /different\.example\.test.*NOT verified/);
  assert.equal(new URL(page.url()).hostname, 'localhost', 'a changed address cannot navigate on a previously confirmed target');
  const url = await page.evaluate(()=>window.vishnuRuntimeAssistant.validateAddress('https://runtime.example.test/'));
  assert.equal(url,'https://runtime.example.test/iphone/');
  await page.locator('#rtaAddress').fill('https://other-runtime.example.test/');
  await page.locator('[data-runtime-open]').click();
  assert.match(await page.locator('#rtaStatus').innerText(),/has NOT verified/);

  await page.evaluate(() => {
    window.__qrTrackStopped = false; window.__qrScanValue='https://scanned-runtime.example.test/?token=secret';
    Object.defineProperty(navigator, 'mediaDevices', {configurable:true,value:{getUserMedia:async()=>{
      const stream=new MediaStream();stream.getTracks=()=>[{stop(){window.__qrTrackStopped=true}}];return stream;
    }}});
    Object.defineProperty(window, 'BarcodeDetector', {configurable:true,value:class {
      static async getSupportedFormats(){return ['qr_code']}
      async detect(){return [{rawValue:window.__qrScanValue}]}
    }});
    Object.defineProperty(HTMLMediaElement.prototype, 'play', {configurable:true,value:async function(){
      Object.defineProperty(this,'readyState',{configurable:true,value:HTMLMediaElement.HAVE_CURRENT_DATA});
    }});
  });
  await page.locator('[data-runtime-scan]').click();
  await page.waitForFunction(()=>document.querySelector('#rtaStatus')?.textContent.includes('Do not include'));
  assert.equal(await page.locator('#rtaAddress').inputValue(),'https://other-runtime.example.test/','a QR code containing a token is rejected without replacing the address');
  await page.evaluate(()=>{window.__qrScanValue='https://scanned-runtime.example.test'});
  await page.waitForFunction(()=>document.querySelector('#rtaStatus')?.textContent.includes('QR address scanned'));
  assert.equal(await page.locator('#rtaAddress').inputValue(),'https://scanned-runtime.example.test/iphone/');
  assert.equal(await page.evaluate(()=>window.__qrTrackStopped),true,'camera is stopped after a QR is read');
  assert.equal(new URL(page.url()).hostname,'localhost','scanning never navigates or grants trust');
  await page.locator('[data-runtime-open]').click();
  assert.match(await page.locator('#rtaStatus').innerText(),/NOT verified/,'scanned URL still requires manual review');
  assert.equal(new URL(page.url()).hostname,'localhost','the first review step does not navigate');
  await page.evaluate(()=>{Object.defineProperty(window,'BarcodeDetector',{configurable:true,value:undefined})});
  await page.locator('[data-runtime-scan]').click();
  assert.match(await page.locator('#rtaStatus').innerText(),/QR scanning is unavailable.*Enter the runtime HTTPS address/);
  assert.equal(await page.locator('#rtaAddress').inputValue(),'https://scanned-runtime.example.test/iphone/','manual address remains usable without QR support');

  await page.evaluate(() => {
    window.__lateCameraStopped=false;
    Object.defineProperty(window,'BarcodeDetector',{configurable:true,value:class {static async getSupportedFormats(){return ['qr_code']} }});
    Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:()=>new Promise(resolve=>{window.__resolveLateCamera=resolve})}});
  });
  await page.locator('[data-runtime-scan]').click();
  await page.waitForFunction(()=>typeof window.__resolveLateCamera==='function');
  await page.getByRole('button',{name:'Cancel camera request'}).click();
  await page.evaluate(()=>{const stream=new MediaStream();stream.getTracks=()=>[{stop(){window.__lateCameraStopped=true}}];window.__resolveLateCamera(stream)});
  await page.waitForFunction(()=>window.__lateCameraStopped===true);

  const available=await page.evaluate(()=>window.vishnuRuntimeAssistant.probe());
  assert.equal(available.reachable,true);
  await page.route('http://localhost/iphone/api/access/options',route=>route.abort('failed'));
  const offline=await page.evaluate(()=>window.vishnuRuntimeAssistant.probe());
  assert.equal(offline.status,'offline');
  await page.evaluate(()=>window.vishnuRuntimeAssistant.stop());
  console.log('P1-10 runtime selection, QR validation/camera cleanup and cancellation, safe address navigation, offline detection and seven preview viewports passed');
} finally { await browser.close(); }
