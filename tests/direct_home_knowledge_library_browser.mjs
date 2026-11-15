import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const base=(process.env.PWA_PREVIEW_URL||'http://127.0.0.1:8771').replace(/\/$/,'');
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined});
try{
  const page=await browser.newPage({viewport:{width:1280,height:900}});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(base+'/web/',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
  await page.waitForFunction(()=>document.querySelector('#devicePill')?.textContent==='Trusted device');
  const createNote=async title=>page.evaluate(async name=>{
    const response=await fetch('/iphone/api/knowledge/notes',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({title:name,content:'Temporary Knowledge library deletion flow check.'})});
    const data=await response.json();if(!response.ok)throw new Error(data.detail?.message||data.detail||`Knowledge note setup failed (${response.status})`);return data;
  },title);
  const cancelTitle='Knowledge delete cancel '+Date.now(),cancelNote=await createNote(cancelTitle);
  await page.locator('[data-app-module="knowledge"]:visible').first().click();
  await page.locator('#moduleBody .p3kn-page').waitFor();
  const cancelRow=page.locator('#moduleBody [data-kn-open="'+cancelNote.id+'"]').filter({hasText:cancelTitle});
  await cancelRow.waitFor();
  await cancelRow.click();
  await page.locator('#moduleBody .p3kn-detail [data-kn-action="delete"]').click();
  await page.locator('#actionDialog[open]').waitFor();
  assert.match(await page.locator('#actionDialogMessage').innerText(),/Permanently delete .*This cannot be undone/,
    'Knowledge removal should require clear permanent-delete confirmation');
  await page.locator('#actionDialogCancel').click();
  await page.locator('#actionDialog[open]').waitFor({state:'detached'});
  await cancelRow.waitFor();
  const cancelReadback=await page.evaluate(async id=>(await fetch('/iphone/api/knowledge/'+encodeURIComponent(id)+'?verify='+Date.now(),{cache:'no-store',credentials:'same-origin',headers:{Accept:'application/json'}})).status,cancelNote.id);
  assert.equal(cancelReadback,200,'canceling removal must preserve the canonical Knowledge item');

  const deleteTitle='Knowledge delete confirm '+Date.now(),deleteNote=await createNote(deleteTitle);
  await page.locator('#moduleBody [data-kn-refresh]').click();
  const deleteRow=page.locator('#moduleBody [data-kn-open="'+deleteNote.id+'"]').filter({hasText:deleteTitle});
  await deleteRow.waitFor();
  await deleteRow.click();
  await page.locator('#moduleBody .p3kn-detail h3').getByText(deleteTitle,{exact:true}).waitFor();
  await page.locator('#moduleBody .p3kn-detail [data-kn-action="delete"]').click();
  await page.locator('#actionDialog[open]').waitFor();
  await page.locator('#actionDialogSubmit').click();
  const loading=page.locator('#moduleBody .p3kn-empty').filter({hasText:'Loading authorized Knowledge'});
  await loading.waitFor();
  await loading.waitFor({state:'detached'});
  assert.equal(await page.locator('#moduleBody [data-kn-open="'+deleteNote.id+'"]').count(),0,
    'confirmed removal should remove the selected note from the refreshed library');
  const readback=await page.evaluate(async id=>{
    const result=await fetch('/iphone/api/knowledge/'+encodeURIComponent(id)+'?verify='+Date.now(),{cache:'no-store',credentials:'same-origin',headers:{Accept:'application/json'}});
    return {status:result.status,document:result.ok?await result.json():null};
  },deleteNote.id);
  assert.equal(readback.status,404,'confirmed removal should make the deleted document unavailable: '+JSON.stringify(readback.document));

  const versionTitle='Knowledge delete version '+Date.now(),versionOne=await createNote(versionTitle);
  const versionTwo=await page.evaluate(async ({id,title})=>{
    const response=await fetch('/iphone/api/knowledge/notes/'+encodeURIComponent(id),{method:'PUT',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({title,content:'Version two for the library delete check.'})});
    const data=await response.json();if(!response.ok)throw new Error(data.detail?.message||data.detail||`Knowledge update failed (${response.status})`);return data;
  },{id:versionOne.id,title:versionTitle});
  assert.equal(versionTwo.version,2,'the version test item should have immutable history before removal');
  await page.locator('#moduleBody [data-kn-refresh]').click();
  const latestRow=page.locator('#moduleBody [data-kn-open="'+versionTwo.id+'"]');
  await latestRow.waitFor();
  await latestRow.click();
  await page.locator('#moduleBody .p3kn-detail h3').getByText(versionTitle,{exact:true}).waitFor();
  const versionDelete=page.locator('#moduleBody .p3kn-detail [data-kn-action="delete"]');
  assert.equal(await versionDelete.innerText(),'Delete current version',
    'the library should explain that older immutable versions will be restored');
  await versionDelete.click();
  await page.locator('#actionDialog[open]').waitFor();
  assert.match(await page.locator('#actionDialogMessage').innerText(),/preceding saved version will become current/,
    'version deletion confirmation should explain its restoration behavior');
  await page.locator('#actionDialogSubmit').click();
  const versionLoad=page.locator('#moduleBody .p3kn-empty').filter({hasText:'Loading authorized Knowledge'});
  await versionLoad.waitFor();
  await versionLoad.waitFor({state:'detached'});
  assert.equal(await page.locator('#moduleBody [data-kn-open="'+versionTwo.id+'"]').count(),0,
    'deleting the current version should remove that version from the active library');
  const previousRow=page.locator('#moduleBody [data-kn-open="'+versionOne.id+'"]');
  await previousRow.waitFor();
  const restored=await page.evaluate(async id=>{
    const response=await fetch('/iphone/api/knowledge/'+encodeURIComponent(id)+'?verify='+Date.now(),{cache:'no-store',credentials:'same-origin',headers:{Accept:'application/json'}});
    return response.ok?response.json():{status:response.status};
  },versionOne.id);
  assert.equal(restored.current,true,'deleting a newer version should restore its predecessor as current');
  const deletedVersion=await page.evaluate(async id=>(await fetch('/iphone/api/knowledge/'+encodeURIComponent(id)+'?verify='+Date.now(),{cache:'no-store',credentials:'same-origin'})).status,versionTwo.id);
  assert.equal(deletedVersion,404,'the removed version should no longer be readable');
  assert.deepEqual(errors,[],'Knowledge library delete journey should not produce browser errors');
  console.log('Direct Home Knowledge library passed: confirmation cancellation preserves data, permanent removal deletes a single-version note, and deleting a newer version restores its predecessor.');
}finally{await browser.close();}
