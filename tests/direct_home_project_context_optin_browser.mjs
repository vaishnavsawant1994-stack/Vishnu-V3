import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const base=(process.env.PWA_PREVIEW_URL||'http://127.0.0.1:8771').replace(/\/$/,'');
const executablePath=process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||process.env.PLAYWRIGHT_EXECUTABLE_PATH;
const browser=await chromium.launch({headless:true,...(executablePath?{executablePath}:{})});
try{
  const page=await browser.newPage({viewport:{width:1365,height:900}});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(base+'/web/',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
  await page.waitForFunction(()=>document.querySelector('#devicePill')?.textContent==='Trusted device');
  const original=await page.evaluate(async()=>window.vishnuChatBridge.api('/preferences'));
  const restore=async()=>page.evaluate(async value=>{
    const latest=await window.vishnuChatBridge.api('/preferences');
    await window.vishnuChatBridge.api('/preferences',{method:'PUT',body:JSON.stringify({...latest,privacy_allow_project_context_general:value})});
  },original.privacy_allow_project_context_general);
  try{
    await page.evaluate(async()=>{
      const prefs=await window.vishnuChatBridge.api('/preferences');
      await window.vishnuChatBridge.api('/preferences',{method:'PUT',body:JSON.stringify({...prefs,privacy_allow_project_context_general:false})});
    });
    await page.evaluate(()=>window.openModule('settings'));
    await page.locator('#moduleBody .settings-hub').waitFor();
    await page.locator('#moduleBody [data-settings-section="data"]').click();
    const toggle=page.locator('[data-privacy-key="privacy_allow_project_context_general"]');
    await toggle.waitFor();
    assert.equal(await toggle.isDisabled(),false,'the saved Project-context opt-in must be editable');
    await page.getByText('When on, select a Project separately in each chat.',{exact:false}).waitFor();
    await toggle.click();
    await page.waitForFunction(async()=>
      (await window.vishnuChatBridge.api('/preferences')).privacy_allow_project_context_general===true,
    );

    const project=await page.evaluate(async()=>{
      const response=await window.vishnuChatBridge.api('/projects',{method:'POST',body:JSON.stringify({
        name:'Explicit context browser check',goal:'Read-only browser test goal',
        description:'Only this description is shared with the selected chat.',project_type:'personal',
        target_date:null,success_criteria:'',instructions:'',context_notes:'',tasks:[],milestones:[],
      })});
      return response.project;
    });
    await page.evaluate(()=>window.vishnuChatBridge.createConversation());
    await page.waitForFunction(()=>Boolean(window.vishnuChatBridge.current?.id));
    const conversationId=await page.evaluate(()=>window.vishnuChatBridge.current.id);
    await page.locator('#vContextChip').click();
    const dialog=page.locator('dialog.project-dialog');
    await dialog.waitFor();
    await dialog.locator('select[name="project_id"]').selectOption(project.id);
    await dialog.getByRole('button',{name:'Save'}).click();
    await page.waitForFunction(async id=>{
      const data=await window.vishnuChatBridge.api('/conversations/'+encodeURIComponent(id));
      return data.conversation?.context?.shared_project_id;
    },conversationId);
    assert.equal(await page.evaluate(()=>window.vishnuChatBridge.current.id),conversationId,
      'sharing Project context must keep the existing general conversation');
    await page.waitForFunction(()=>document.querySelector('#vContextChip')?.innerText.includes('General · Explicit context browser check'));

    await page.evaluate(()=>window.openModule('settings'));
    await page.locator('#moduleBody .settings-hub').waitFor();
    await page.locator('#moduleBody [data-settings-section="data"]').click();
    await page.locator('[data-privacy-key="privacy_allow_project_context_general"]').click();
    await page.waitForFunction(async()=>
      (await window.vishnuChatBridge.api('/preferences')).privacy_allow_project_context_general===false,
    );
    const denied=await page.evaluate(async id=>{
      try{
        await window.vishnuChatBridge.api('/voice/turn',{method:'POST',body:JSON.stringify({
          request_id:'99999999-9999-4999-8999-999999999999',
          transcript:'This request must be blocked before model execution.',conversation_id:id,
        })});
        return null;
      }catch(error){return String(error.message||error)}
    },conversationId);
    assert.match(denied,/403|turned off/i,'turns must stop when the owner disables Project sharing');

    await page.evaluate(id=>window.vishnuChatBridge.openConversation(id),conversationId);
    await page.locator('#vContextChip').waitFor({state:'visible'});
    await page.locator('#vContextChip').click();
    const removeDialog=page.locator('dialog.project-dialog');
    await removeDialog.waitFor();
    await removeDialog.locator('select[name="project_id"]').selectOption('');
    await removeDialog.getByRole('button',{name:'Save'}).click();
    await page.waitForFunction(async id=>{
      const data=await window.vishnuChatBridge.api('/conversations/'+encodeURIComponent(id));
      return !data.conversation?.context?.shared_project_id;
    },conversationId);
    assert.deepEqual(errors,[],'Project context selection should not raise browser errors');
    console.log('Direct Home Project context passed: Privacy opt-in, explicit per-chat selection, read-only sharing pause after opt-out, and removal all worked.');
  }finally{
    await restore();
  }
}finally{await browser.close()}
