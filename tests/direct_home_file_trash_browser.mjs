import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const base=(process.env.PWA_PREVIEW_URL||'http://127.0.0.1:8771').replace(/\/$/,'');
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined});
try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(`${base}/web/`,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
  await page.waitForFunction(()=>document.querySelector('#devicePill')?.textContent==='Trusted device',{timeout:20000});

  const file=await page.evaluate(async()=>{
    const projectResponse=await fetch('/iphone/api/projects',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'Direct Home file Trash recovery check'})});
    if(!projectResponse.ok)throw new Error('Could not create the isolated Trash test project');
    const project=(await projectResponse.json()).project;
    const uploadResponse=await fetch(`/iphone/api/projects/${encodeURIComponent(project.id)}/files/upload`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({filename:'trash-recovery-check.md',media_type:'text/markdown',content_base64:'cmVjb3ZlcmFibGUgY29udGVudA=='})});
    if(!uploadResponse.ok)throw new Error('Could not upload the isolated Trash test file');
    const saved=(await uploadResponse.json()).project.files.find(item=>item.title==='trash-recovery-check.md');
    return {projectId:project.id,fileId:saved.id};
  });

  await page.evaluate(async()=>window.openModule('file-preview'));
  const fileRow=page.locator(`[data-p3fl-select="${file.fileId}"]`);
  await fileRow.waitFor();
  await fileRow.click();
  page.once('dialog',dialog=>dialog.accept());
  const trashResponse=page.waitForResponse(response=>response.url().includes(file.fileId)&&response.url().includes('/trash')&&response.request().method()==='POST');
  await page.getByRole('button',{name:'Move to Trash'}).click();
  assert.equal((await trashResponse).status(),200,'Files should move the source through the canonical owner API');

  const listResponse=page.waitForResponse(response=>response.url().endsWith('/projects/files/trash'));
  await page.getByRole('button',{name:'Trash',exact:true}).click();
  assert.equal((await listResponse).status(),200,'Trash should load its canonical recoverable-file list');
  const restoreButton=page.locator(`[data-p3fl-file="${file.fileId}"]`);
  await restoreButton.waitFor();
  assert.equal(await restoreButton.innerText(),'Restore');
  const restoreResponse=page.waitForResponse(response=>response.url().includes(file.fileId)&&response.url().includes('/restore')&&response.request().method()==='POST');
  await restoreButton.click();
  assert.equal((await restoreResponse).status(),200,'Trash should restore the selected file');
  await page.waitForFunction(fileId=>!document.querySelector(`[data-p3fl-file="${CSS.escape(fileId)}"]`),file.fileId);
  const restoredContent=await page.evaluate(async({projectId,fileId})=>{
    const response=await fetch(`/iphone/api/projects/${encodeURIComponent(projectId)}/files/${encodeURIComponent(fileId)}/download`);
    return response.ok?response.text():'';
  },file);
  assert.equal(restoredContent,'recoverable content','Restoration should preserve the original file bytes');

  await page.evaluate(async({projectId,fileId})=>window.api(`/projects/${encodeURIComponent(projectId)}/files/${encodeURIComponent(fileId)}/trash`,{method:'POST',body:'{}'}),file);
  await page.evaluate(async()=>window.openModule('projects'));
  const projectCard=page.locator(`[data-project-open="${file.projectId}"]`);
  await projectCard.waitFor();
  await projectCard.click();
  await page.locator('.project-nav-link[data-project-tab="files"]').click();
  const projectFile=page.locator(`[data-file-select="${file.fileId}"]`);
  await projectFile.waitFor();
  assert.match(await projectFile.innerText(),/In Trash/,'Project Files should clearly label trashed sources');
  await projectFile.click();
  const projectRestore=page.waitForResponse(response=>response.url().includes(file.fileId)&&response.url().includes('/restore')&&response.request().method()==='POST');
  await page.locator('[data-file-restore]').click();
  assert.equal((await projectRestore).status(),200,'Project Files should restore a trashed source in place');
  await page.waitForFunction(fileId=>document.querySelector(`[data-file-select="${CSS.escape(fileId)}"]`)?.innerText.includes('In Trash')===false,file.fileId);
  assert.deepEqual(errors,[],'The file Trash and restore journey should not raise browser errors');
  console.log('Direct Home file Trash, byte-preserving recovery, and Project Files restore passed.');
}finally{await browser.close()}
