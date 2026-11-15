import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const base=(process.env.PWA_PREVIEW_URL||'http://127.0.0.1:8797').replace(/\/$/,'');
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined});
try{
  const page=await browser.newPage({viewport:{width:1280,height:900},serviceWorkers:'block'});
  const errors=[],knowledgeWrites=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',request=>{
    const url=new URL(request.url());
    if(request.method()==='POST'&&url.pathname.endsWith('/api/knowledge/notes'))knowledgeWrites.push(url.pathname);
  });
  await page.goto(base+'/web/',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
  await page.waitForFunction(()=>document.querySelector('#devicePill')?.textContent==='Trusted device');
  const baselineWrites=knowledgeWrites.length;

  const dialog=page.locator('#p202AttachmentDialog');
  await page.locator('#attachmentButton').click();
  await dialog.waitFor({state:'visible'});
  assert.match(await dialog.innerText(),/permanent Knowledge Library.*not be attached to a chat message/s,
    'Home must explain persistent Knowledge storage before a file can be selected');
  await dialog.getByRole('button',{name:'Cancel'}).click();
  await dialog.waitFor({state:'detached'});
  assert.equal(knowledgeWrites.length,baselineWrites,'canceling the disclosure must not write to Knowledge');

  const fileName='home-knowledge-consent-'+Date.now()+'.md';
  await page.locator('#attachmentButton').click();
  await dialog.getByRole('button',{name:'Add to Knowledge'}).click();
  assert.equal(await dialog.count(),0,'confirmation should close before the picker opens');
  await page.locator('#attachmentInput').setInputFiles({
    name:fileName,mimeType:'text/markdown',buffer:Buffer.from('# Home attachment consent\nExplicitly added to Knowledge.')
  });
  await page.waitForFunction(name=>{
    const value=document.querySelector('#attachmentStatus')?.textContent||'';
    return value.includes(name)&&!value.startsWith('Adding ');
  },fileName,{timeout:15000});
  const status=await page.locator('#attachmentStatus').innerText();
  assert.match(status,/added to Knowledge/,'explicitly confirmed file should be stored in Knowledge');
  assert.equal(knowledgeWrites.length,baselineWrites+1,'confirmed Markdown upload should create exactly one Knowledge note');
  const title=fileName.replace(/\.md$/i,'').replace(/[-_]+/g,' ');
  const knowledge=await page.evaluate(async name=>window.vishnuChatBridge.api('/knowledge/notes?q='+encodeURIComponent(name)),title);
  const saved=(knowledge.notes||[]).find(item=>item.title===title);
  assert.ok(saved,'confirmed Markdown file should appear in the canonical Knowledge notes library');
  assert.deepEqual(errors,[],'Home attachment disclosure and upload should not produce browser errors');
  console.log('Direct Home attachment consent passed: disclosure is explicit, cancel is write-free, and confirmed Markdown import is searchable in Knowledge notes.');
}finally{await browser.close();}
