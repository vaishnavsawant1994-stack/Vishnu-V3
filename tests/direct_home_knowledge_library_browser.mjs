import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {spawnSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const base=(process.env.PWA_PREVIEW_URL||'http://127.0.0.1:8771').replace(/\/$/,'');
function createOfficeUploadSamples(){
  const root=fileURLToPath(new URL('..',import.meta.url));
  const python=process.env.VISHNU_TEST_PYTHON||path.join(root,'.venv',process.platform==='win32'?'Scripts':'bin',process.platform==='win32'?'python.exe':'python');
  const script=`import base64, io, json
from reportlab.pdfgen import canvas
from docx import Document
from openpyxl import Workbook
from pptx import Presentation
from zipfile import ZipFile, ZIP_STORED
items={}
pdf=io.BytesIO(); page=canvas.Canvas(pdf); page.drawString(72,720,'LiveUploadPdfNeedle123 is searchable.'); page.save(); items['pdf']=base64.b64encode(pdf.getvalue()).decode('ascii')
doc=Document(); doc.add_paragraph('LiveUploadDocxNeedle123 is searchable.'); word=io.BytesIO(); doc.save(word); items['docx']=base64.b64encode(word.getvalue()).decode('ascii')
book=Workbook(); sheet=book.active; sheet.title='LiveUploadSheet'; sheet.append(['reference','amount']); sheet.append(['LiveUploadXlsxNeedle123',42]); excel=io.BytesIO(); book.save(excel); items['xlsx']=base64.b64encode(excel.getvalue()).decode('ascii')
presentation=Presentation(); slide=presentation.slides.add_slide(presentation.slide_layouts[6]); box=slide.shapes.add_textbox(500000,500000,5000000,1000000); box.text_frame.text='LiveUploadPptxNeedle123'; pptx=io.BytesIO(); presentation.save(pptx); items['pptx']=base64.b64encode(pptx.getvalue()).decode('ascii')
epub=io.BytesIO(); ebook=ZipFile(epub,'w'); ebook.writestr('mimetype','application/epub+zip',compress_type=ZIP_STORED); ebook.writestr('OEBPS/chapter.xhtml','<html><body><p>LiveUploadEpubNeedle123</p></body></html>'); ebook.close(); items['epub']=base64.b64encode(epub.getvalue()).decode('ascii')
print(json.dumps(items))`;
  const generated=spawnSync(python,['-c',script],{encoding:'utf8',maxBuffer:2*1024*1024});
  assert.equal(generated.status,0,`Could not build small office/PDF upload fixtures: ${generated.stderr||generated.error||''}`);
  const bytes=JSON.parse(generated.stdout);
  return [
    {filename:'live-source.pdf',mimeType:'application/pdf',needle:'LiveUploadPdfNeedle123',buffer:Buffer.from(bytes.pdf,'base64')},
    {filename:'live-source.docx',mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',needle:'LiveUploadDocxNeedle123',buffer:Buffer.from(bytes.docx,'base64')},
    {filename:'live-source.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',needle:'LiveUploadXlsxNeedle123',buffer:Buffer.from(bytes.xlsx,'base64')},
    {filename:'live-source.pptx',mimeType:'application/vnd.openxmlformats-officedocument.presentationml.presentation',needle:'LiveUploadPptxNeedle123',buffer:Buffer.from(bytes.pptx,'base64')},
    {filename:'live-source.epub',mimeType:'application/epub+zip',needle:'LiveUploadEpubNeedle123',buffer:Buffer.from(bytes.epub,'base64')},
  ];
}
function createOcrUploadSamples(){
  const root=fileURLToPath(new URL('..',import.meta.url));
  const python=process.env.VISHNU_TEST_PYTHON||path.join(root,'.venv',process.platform==='win32'?'Scripts':'bin',process.platform==='win32'?'python.exe':'python');
  const script=`import base64, io, json
from PIL import Image, ImageDraw, ImageFont
from reportlab.lib.pagesizes import letter
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas
needle='LiveScannedPdfNeedle48260'
image=Image.new('RGB',(1500,1950),'white'); draw=ImageDraw.Draw(image);
try: font=ImageFont.truetype('C:/Windows/Fonts/arial.ttf',76)
except OSError: font=ImageFont.load_default(size=76)
draw.text((130,240),'VISHNU SCANNED DOCUMENT',fill='black',font=font); draw.text((130,410),needle,fill='black',font=font)
png=io.BytesIO(); image.save(png,format='PNG')
pdf=io.BytesIO(); page=canvas.Canvas(pdf,pagesize=letter); page.drawImage(ImageReader(image),0,0,width=letter[0],height=letter[1]); page.save()
small=Image.new('RGB',(1400,320),'white'); ImageDraw.Draw(small).text((40,105),'LiveOcrNeedle43821',fill='black',font=ImageFont.load_default(size=64)); small_buffer=io.BytesIO(); small.save(small_buffer,format='PNG')
print(json.dumps({'png':base64.b64encode(small_buffer.getvalue()).decode('ascii'),'pdf':base64.b64encode(pdf.getvalue()).decode('ascii'),'needle':needle}))`;
  const generated=spawnSync(python,['-c',script],{encoding:'utf8',maxBuffer:4*1024*1024});
  assert.equal(generated.status,0,`Could not build small OCR upload fixtures: ${generated.stderr||generated.error||''}`);
  const bytes=JSON.parse(generated.stdout),needle=bytes.needle;
  return [
    {filename:'live-ocr-source.png',mimeType:'image/png',needle:'LiveOcrNeedle43821',requiresOcr:true,buffer:Buffer.from(bytes.png,'base64')},
    {filename:'live-scanned-source.pdf',mimeType:'application/pdf',needle,requiresOcr:true,buffer:Buffer.from(bytes.pdf,'base64')},
  ];
}
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined});
try{
  const viewportWidth=Number(process.env.PWA_VIEWPORT_WIDTH||1280);
  const page=await browser.newPage({viewport:{width:viewportWidth,height:900},isMobile:viewportWidth<=500,hasTouch:viewportWidth<=500,serviceWorkers:'block'});
  const errors=[],knowledgeRequests=[],knowledgeResponses=[],knowledgeRequestFailures=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',request=>{if(new URL(request.url()).pathname.includes('/api/knowledge'))knowledgeRequests.push({method:request.method(),path:new URL(request.url()).pathname});});
  page.on('response',response=>{const request=response.request(),url=new URL(response.url());if(url.pathname.includes('/api/knowledge'))knowledgeResponses.push({method:request.method(),path:url.pathname,status:response.status()});});
  page.on('requestfailed',request=>{const url=new URL(request.url());if(url.pathname.includes('/api/knowledge'))knowledgeRequestFailures.push({method:request.method(),path:url.pathname,error:request.failure()?.errorText||''});});
  await page.goto(base+'/web/',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
  await page.waitForFunction(()=>document.querySelector('#devicePill')?.textContent==='Trusted device');
  const composerAccept=(await page.locator('#attachmentInput').getAttribute('accept')||'').split(',');
  for(const ext of ['.eml','.epub','.html','.rtf','.pptx','.py','.ts'])assert.ok(composerAccept.includes(ext),`Chat document picker must expose supported ${ext} files`);
  const chatAttachmentNeedle='ChatAttachmentEmailNeedle123';
  const chatAttachmentResponse=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith('/api/knowledge'));
  await page.locator('#attachmentInput').setInputFiles({name:'chat-attachment.eml',mimeType:'message/rfc822',buffer:Buffer.from(`Subject: ${chatAttachmentNeedle}\r\nFrom: sender@example.test\r\nTo: owner@example.test\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nAttached email text is searchable.\r\n`)});
  const attached=await chatAttachmentResponse;assert.equal(attached.status(),200,'The visible chat document flow should ingest a supported email file');
  await page.getByText('chat-attachment.eml added to Knowledge. You can ask Vishnu about it.',{exact:true}).waitFor();
  const chatAttachmentSearch=await page.evaluate(async query=>window.api('/knowledge?q='+encodeURIComponent(query)),chatAttachmentNeedle);
  assert.ok(chatAttachmentSearch.documents.length,'The uploaded chat attachment should be searchable in canonical Knowledge.');
  const createNote=async title=>page.evaluate(async name=>{
    const response=await fetch('/iphone/api/knowledge/notes',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({title:name,content:'Temporary Knowledge library deletion flow check for '+name+'.'})});
    const data=await response.json();if(!response.ok)throw new Error(data.detail?.message||data.detail||`Knowledge note setup failed (${response.status})`);return data;
  },title);
  const sourceTitle='Knowledge metadata source '+Date.now(),sourceDocument=await page.evaluate(async title=>{
    const response=await fetch('/iphone/api/knowledge',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({filename:'knowledge-metadata-source.txt',title,text:'Content retained while only the source title and description are edited.',source:'owner:browser-qa',metadata:{description:'Original source description'}})});
    const data=await response.json();if(!response.ok)throw new Error(data.detail?.message||data.detail||`Knowledge setup failed (${response.status})`);return data;
  },sourceTitle);
  const collectionTitle='Browser edit collection '+Date.now();
  const cancelTitle='Knowledge delete cancel '+Date.now(),cancelNote=await createNote(cancelTitle);
  await page.evaluate(()=>window.openModule('knowledge'));
  await page.locator('#moduleBody .p3kn-page').waitFor();
  const ocrStatus=await page.evaluate(()=>window.api('/knowledge/ocr/status'));
  const knowledgeUploadAccept=(await page.locator('#p3kn-upload').getAttribute('accept')||'').split(',');
  for(const ext of ['.txt','.md','.markdown','.csv','.json','.pdf','.docx','.xlsx'])assert.ok(knowledgeUploadAccept.includes(ext),`Knowledge upload picker must expose supported ${ext} files`);
  for(const ext of ['.eml','.epub','.html','.rtf','.xml','.jsonl','.pptx','.py','.ts'])assert.ok(knowledgeUploadAccept.includes(ext),`Knowledge upload picker must expose File Intelligence format ${ext}`);
  const offeredImages=knowledgeUploadAccept.filter(ext=>/\.(png|jpe?g|webp|tiff?)$/i.test(ext));
  if(ocrStatus.available)for(const ext of ocrStatus.supported_formats)assert.ok(offeredImages.includes(ext),`Knowledge upload picker must expose configured OCR format ${ext}`);
  else assert.deepEqual(offeredImages,[],'Knowledge upload picker must hide image formats when OCR is unavailable');
  const uploadSamples=[
    {filename:'live-source.txt',mimeType:'text/plain',needle:'LiveUploadTextNeedle123',buffer:Buffer.from('LiveUploadTextNeedle123 is searchable.')},
    {filename:'live-source.csv',mimeType:'text/csv',needle:'LiveUploadCsvNeedle123',buffer:Buffer.from('key,value\nLiveUploadCsvNeedle123,42')},
    {filename:'live-source.json',mimeType:'application/json',needle:'LiveUploadJsonNeedle123',buffer:Buffer.from('{"key":"LiveUploadJsonNeedle123","value":42}')},
    {filename:'live-source.eml',mimeType:'message/rfc822',needle:'LiveUploadEmailNeedle123',buffer:Buffer.from('Subject: LiveUploadEmailNeedle123\r\nFrom: sender@example.test\r\nTo: owner@example.test\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nThis email source is searchable.\r\n')},
    {filename:'live-source.html',mimeType:'text/html',needle:'LiveUploadHtmlNeedle123',buffer:Buffer.from('<html><body><script>privateNoise()</script><main>LiveUploadHtmlNeedle123</main></body></html>')},
    {filename:'live-source.rtf',mimeType:'application/rtf',needle:'LiveUploadRtfNeedle123',buffer:Buffer.from('{\\rtf1\\ansi LiveUploadRtfNeedle123}')},
    ...createOfficeUploadSamples(),
    ...(ocrStatus.available?createOcrUploadSamples():[]),
  ];
  for(const sample of uploadSamples){
    const uploadResponse=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith('/api/knowledge'),{timeout:sample.requiresOcr?180000:30000});
    await page.locator('#p3kn-upload').setInputFiles({name:sample.filename,mimeType:sample.mimeType,buffer:sample.buffer});
    const response=await uploadResponse;const responseBody=await response.text();assert.equal(response.status(),200,`${sample.filename} should upload through the visible Knowledge source control: ${responseBody}`);
    const document=await response.json();assert.ok(document.id,`${sample.filename} should receive a canonical Knowledge ID`);
    const indexed=await page.evaluate(async query=>window.api('/knowledge?q='+encodeURIComponent(query)),sample.needle);
    assert.ok(indexed.documents.some(item=>item.id===document.id),`${sample.filename} content should be searchable immediately after upload`);
  }
  const collectionResponse=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith('/api/knowledge/collections'));
  page.once('dialog',dialog=>dialog.accept(collectionTitle));
  await page.locator('#moduleBody [data-kn-collection]').click();
  const createdCollection=await collectionResponse;assert.equal(createdCollection.status(),201,'visible collection creation should call the canonical Knowledge API');
  const collection=await createdCollection.json();assert.ok(collection.id,'created collection should have a canonical ID');
  await page.locator('#moduleBody [data-kn-collection-filter="'+collection.id+'"]').waitFor();
  const navigationToggle=page.locator('#referenceSidebarToggle');
  if(await navigationToggle.isVisible()&&await navigationToggle.getAttribute('aria-expanded')==='true')await navigationToggle.click();
  const sourceRow=page.locator('#moduleBody [data-kn-open="'+sourceDocument.id+'"]');
  await sourceRow.waitFor();await sourceRow.click();
  await page.locator('#moduleBody .p3kn-detail [data-kn-action="edit-details"]').click();
  const editDialog=page.locator('#p3knEditDetailsDialog');await editDialog.waitFor({state:'visible'});
  assert.equal(await editDialog.getAttribute('aria-labelledby'),'p3knEditDetailsTitle','metadata editor should have an accessible dialog name');
  await editDialog.locator('[name="title"]').fill(sourceTitle+' renamed');
  await editDialog.locator('[name="description"]').fill('Updated description from the visible library editor.');
  await editDialog.locator('[name="collection_id"]').selectOption(collection.id);
  const metadataSave=page.waitForResponse(response=>response.request().method()==='PATCH'&&new URL(response.url()).pathname.endsWith('/api/knowledge/'+sourceDocument.id));
  await editDialog.getByRole('button',{name:'Save details'}).click();
  const metadataResponse=await metadataSave;assert.equal(metadataResponse.status(),200,'source metadata edit should use canonical Knowledge PATCH');
  const updatedSource=await metadataResponse.json();
  assert.equal(updatedSource.title,sourceTitle+' renamed');
  assert.equal(updatedSource.metadata.description,'Updated description from the visible library editor.');
  assert.equal(updatedSource.checksum,sourceDocument.checksum,'metadata edit must not alter immutable source bytes');
  assert.equal(updatedSource.metadata.collection_id,collection.id,'source should be assigned to the selected collection');
  await sourceRow.waitFor({state:'detached'});
  const renamedSourceRow=page.locator('#moduleBody [data-kn-open="'+sourceDocument.id+'"]').filter({hasText:sourceTitle+' renamed'});
  await renamedSourceRow.waitFor();
  await page.locator('#moduleBody [data-kn-collection-filter="'+collection.id+'"]').click();
  await renamedSourceRow.waitFor();
  assert.equal(await page.locator('#moduleBody [data-kn-open="'+cancelNote.id+'"]').count(),0,'collection filter should hide unrelated notes');
  await renamedSourceRow.click();
  await page.locator('#moduleBody .p3kn-detail [data-kn-action="edit-details"]').click();
  const removeCollectionDialog=page.locator('#p3knEditDetailsDialog');await removeCollectionDialog.waitFor({state:'visible'});
  await removeCollectionDialog.locator('[name="collection_id"]').selectOption('');
  const removeCollectionSave=page.waitForResponse(response=>response.request().method()==='PATCH'&&new URL(response.url()).pathname.endsWith('/api/knowledge/'+sourceDocument.id));
  await removeCollectionDialog.getByRole('button',{name:'Save details'}).click();
  const removedCollectionResponse=await removeCollectionSave;assert.equal(removedCollectionResponse.status(),200);
  const unassignedSource=await removedCollectionResponse.json();
  assert.equal(unassignedSource.metadata.description,'Updated description from the visible library editor.','unassigning must preserve other metadata');
  assert.equal(unassignedSource.checksum,sourceDocument.checksum);
  assert.equal(Object.hasOwn(unassignedSource.metadata,'collection_id'),false,'clearing collection should remove the membership');
  const collectionState=await page.evaluate(async id=>(await window.api('/knowledge/collections')).collections.find(item=>item.id===id),collection.id);
  assert.equal(collectionState.item_count,0,'collection count should reflect removing its last item');
  await page.locator('#moduleBody [data-kn-collection-filter="all"]').click();
  await page.locator('#moduleBody [data-kn-open="'+sourceDocument.id+'"]').filter({hasText:sourceTitle+' renamed'}).waitFor();
  const cancelRow=page.locator('#moduleBody [data-kn-open="'+cancelNote.id+'"]').filter({hasText:cancelTitle});
  await cancelRow.waitFor();
  await cancelRow.click();
  await page.locator('#moduleBody .p3kn-detail [data-kn-action="delete"]').click();
  await page.locator('#actionDialog[open]').waitFor();
  assert.match(await page.locator('#actionDialogMessage').innerText(),/Move .*to Trash.*You can restore them later/,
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
  assert.equal(readback.status,404,'trashed documents should be hidden from the ordinary detail route');
  await page.locator('#moduleBody [data-kn-view="trash"]').click();
  const trashedRow=page.locator('#moduleBody [data-kn-open="'+deleteNote.id+'"]');await trashedRow.waitFor();await trashedRow.click();
  await page.locator('#moduleBody .p3kn-detail [data-kn-action="restore"]').click();
  await page.locator('#moduleBody [data-kn-open="'+deleteNote.id+'"]').waitFor({state:'detached'});
  await page.locator('#moduleBody [data-kn-view="overview"]').click();
  await page.locator('#moduleBody [data-kn-open="'+deleteNote.id+'"]').waitFor();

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
  assert.equal(await versionDelete.innerText(),'Move to Trash',
    'the library should use recoverable Trash for versioned documents');
  await versionDelete.click();
  await page.locator('#actionDialog[open]').waitFor();
  assert.match(await page.locator('#actionDialogMessage').innerText(),/saved versions to Trash/,
    'removal confirmation should explain version history is recoverable');
  const trashVersionResponse=page.waitForResponse(response=>response.request().method()==='DELETE'&&new URL(response.url()).pathname.endsWith('/api/knowledge/'+versionTwo.id));
  const refreshedKnowledge=page.waitForResponse(response=>response.request().method()==='GET'&&new URL(response.url()).pathname.endsWith('/api/knowledge')&&!new URL(response.url()).searchParams.has('trash'));
  await page.locator('#actionDialogSubmit').click();
  assert.equal((await trashVersionResponse).status(),200,'moving a version lineage to Trash should complete through the canonical Knowledge API');
  const activeLibrary=await refreshedKnowledge;assert.equal(activeLibrary.status(),200);
  assert.equal((await activeLibrary.json()).documents.some(item=>item.id===versionTwo.id),false,
    'trashing should remove all versions from the active library');
  assert.equal(await page.locator('#moduleBody [data-kn-open="'+versionTwo.id+'"]').count(),0,
    'trashing should remove all versions from the active library');
  await page.locator('#moduleBody [data-kn-view="trash"]').click();
  const previousRow=page.locator('#moduleBody [data-kn-open="'+versionTwo.id+'"]');
  await previousRow.waitFor();
  await previousRow.click();
  await page.locator('#moduleBody .p3kn-detail [data-kn-action="restore"]').click();
  await page.locator('#moduleBody [data-kn-open="'+versionTwo.id+'"]').waitFor({state:'detached'});
  await page.locator('#moduleBody [data-kn-view="overview"]').click();
  await page.locator('#moduleBody [data-kn-open="'+versionTwo.id+'"]').waitFor();
  const restored=await page.evaluate(async id=>{
    const response=await fetch('/iphone/api/knowledge/'+encodeURIComponent(id)+'?verify='+Date.now(),{cache:'no-store',credentials:'same-origin',headers:{Accept:'application/json'}});
    return response.ok?response.json():{status:response.status};
  },versionOne.id);
  assert.equal(restored.current,false,'restoring a trashed lineage should preserve the newest version as current');
  const deletedVersion=await page.evaluate(async id=>(await fetch('/iphone/api/knowledge/'+encodeURIComponent(id)+'?verify='+Date.now(),{cache:'no-store',credentials:'same-origin'})).status,versionTwo.id);
  assert.equal(deletedVersion,200,'restoring a trashed lineage should preserve the newest version and its history');

  const importBase='Imported-note-'+Date.now(),importTitle=importBase.replace(/[-_]+/g,' ');
  const markdownPicker=page.waitForEvent('filechooser');
  await page.locator('#moduleBody [data-kn-import]').click();
  await (await markdownPicker).setFiles({name:importBase+'.md',mimeType:'text/markdown',buffer:Buffer.from('# Imported through the library\n\nImported content '+Date.now()+'.')});
  const importedNoteRow=page.locator('#moduleBody .p3kn-item').filter({hasText:importTitle});
  await importedNoteRow.waitFor();
  assert.equal(await importedNoteRow.locator('b').innerText(),importTitle,'Markdown import should create a titled canonical note');
  const markdownId=await importedNoteRow.getAttribute('data-kn-open');

  const downloadWait=page.waitForEvent('download');
  await page.locator('#moduleBody [data-kn-export]').click();
  const archiveDownload=await downloadWait;
  assert.equal(archiveDownload.suggestedFilename(),'vishnu-knowledge.zip','archive export should use the portable format filename');
  const archivePath=await archiveDownload.path();
  assert.ok(archivePath,'archive export should produce a downloadable file');
  const archiveBytes=await readFile(archivePath);
  assert.deepEqual([...archiveBytes.subarray(0,4)],[0x50,0x4b,0x03,0x04],'export should contain a ZIP archive');

  const removeForRestore=await page.evaluate(async id=>{const base='/iphone/api/knowledge/'+encodeURIComponent(id);const trashed=await fetch(base+'?confirm=true',{method:'DELETE',credentials:'same-origin'});if(!trashed.ok)return trashed.status;return (await fetch(base+'/permanent?confirm=true',{method:'DELETE',credentials:'same-origin'})).status},markdownId);
  assert.equal(removeForRestore,200,'test setup should remove the imported note before archive restoration');
  await page.locator('#moduleBody [data-kn-refresh]').click();
  const preImportLoad=page.locator('#moduleBody .p3kn-empty').filter({hasText:'Loading authorized Knowledge'});
  await preImportLoad.waitFor();
  await preImportLoad.waitFor({state:'detached'});
  const missingImportedRow=page.locator('#moduleBody [data-kn-open="'+markdownId+'"]');
  await missingImportedRow.waitFor({state:'detached'});
  const archiveImportResponse=page.waitForResponse(response=>response.request().method()==='POST'&&
    new URL(response.url()).pathname.endsWith('/api/knowledge/portable-import'),{timeout:30000});
  const archivePicker=page.waitForEvent('filechooser');
  await page.locator('#moduleBody [data-kn-import]').click();
  await (await archivePicker).setFiles({name:'vishnu-knowledge.zip',mimeType:'application/zip',buffer:archiveBytes});
  const archiveImport=await archiveImportResponse.catch(async error=>{throw new Error('Archive UI import produced no API response: '+JSON.stringify({error:await page.locator('#moduleBody .p3kn-error').innerText().catch(()=>''),input:await page.locator('#p3kn-import').evaluate(element=>({files:element.files.length,name:element.files[0]?.name})),titles:await page.locator('#moduleBody .p3kn-item b').allTextContents(),knowledgeRequests,knowledgeResponses:knowledgeResponses.filter(item=>item.path.endsWith('/api/knowledge/portable-import')),knowledgeRequestFailures:knowledgeRequestFailures.filter(item=>item.path.endsWith('/api/knowledge/portable-import')),body:(await page.locator('#moduleBody').innerText()).slice(-450),dialog:await page.locator('#actionDialog').evaluate(element=>element.open)})+'; '+error.message)});
  assert.equal(archiveImport.status(),200,'portable archive import should use the authorized Knowledge endpoint');
  const importResult=await archiveImport.json(),restoredId=importResult.items?.find(item=>item.status==='imported')?.id;
  assert.ok(importResult.imported_count>=1&&restoredId,'archive import should restore the removed note: '+JSON.stringify(importResult));
  const restoredRow=page.locator('#moduleBody [data-kn-open="'+restoredId+'"]');
  await restoredRow.waitFor();
  assert.equal(await restoredRow.locator('b').innerText(),importTitle,'restored archive content should appear in the Knowledge library');
  const duplicateImportResponse=page.waitForResponse(response=>response.request().method()==='POST'&&
    new URL(response.url()).pathname.endsWith('/api/knowledge/portable-import'),{timeout:5000});
  const duplicatePicker=page.waitForEvent('filechooser');
  await page.locator('#moduleBody [data-kn-import]').click();
  await (await duplicatePicker).setFiles({name:'vishnu-knowledge-again.zip',mimeType:'application/zip',buffer:archiveBytes});
  const duplicateImport=await duplicateImportResponse.catch(async error=>{throw new Error('Archive retry produced no API response: '+error.message)});
  assert.equal(duplicateImport.status(),200,'re-importing an archive should complete without duplicating content');
  const duplicateResult=await duplicateImport.json();
  assert.equal(duplicateResult.imported_count,0,'archive import should be idempotent for content already present');
  assert.deepEqual(errors,[],'Knowledge library delete journey should not produce browser errors');
  console.log('Direct Home Knowledge library passed: source title/description edits, collection assignment/filter/removal with checksum preservation, confirmed and cancel deletion, version-history Trash and restore, Markdown import, ZIP archive export/import, and idempotent archive re-import.');
}finally{await browser.close();}
