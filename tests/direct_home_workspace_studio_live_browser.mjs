import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const base=(process.env.PWA_PREVIEW_URL||'http://127.0.0.1:8771').replace(/\/$/,'');
async function clickDiagramNode(page,id,modifiers=[]){
  const node=page.locator('#vosDiagramEditorForm [data-vos-node="'+id+'"]');
  try{await node.scrollIntoViewIfNeeded();}
  catch(error){const state=await page.evaluate(id=>{const element=document.querySelector('#vosDiagramEditorForm [data-vos-node="'+CSS.escape(id)+'"]'),form=document.querySelector('#vosDiagramEditorForm'),root=document.querySelector('#vishnuOs1620'),box=element?.getBoundingClientRect();return{root:root?.className,body:document.body.className,routeGeneration:window.vishnuRouteGeneration,node:element?.outerHTML,box:box?.toJSON(),nodeStyle:element?{display:getComputedStyle(element).display,visibility:getComputedStyle(element).visibility,opacity:getComputedStyle(element).opacity}:null,svg:element?.ownerSVGElement?.getBoundingClientRect().toJSON(),form:form?.getBoundingClientRect().toJSON(),dialog:[...document.querySelectorAll('dialog[open]')].map(dialog=>dialog.className),hit:box?document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)?.outerHTML?.slice(0,220):null};},id);throw new Error('Diagram node was not visible before click: '+JSON.stringify(state)+'; '+error.message);}
  if(modifiers.includes('Shift')){await node.focus();await page.keyboard.press('Shift+Enter');return;}
  const point=await node.evaluate(element=>{const box=element.getBBox(),svg=element.ownerSVGElement,p=svg.createSVGPoint();p.x=box.x+box.width/2;p.y=box.y+box.height/2;const screen=p.matrixTransform(element.getScreenCTM());return{x:screen.x,y:screen.y};});
  await page.mouse.click(point.x,point.y);
}
async function clickDiagramEdge(page,index){
  const edge=page.locator('#vosDiagramEditorForm [data-vos-edge="'+index+'"]');
  await edge.scrollIntoViewIfNeeded();
  await edge.focus();
  await page.keyboard.press('Enter');
}
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined});
try{
  const page=await browser.newPage({viewport:{width:1280,height:900}});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(base+'/web/',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.classList.contains('home-landing'));
  await page.waitForFunction(()=>document.querySelector('#devicePill')?.textContent==='Trusted device');
  await page.evaluate(()=>localStorage.removeItem('vishnu-project-setup-draft-v1'));

  const projectName='Studio live '+Date.now();
  const project=await page.evaluate(async name=>{
    const response=await fetch('/iphone/api/projects',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({name,goal:'Verify canonical Project data in Workspace Studio.',tasks:[{client_id:'studio-task-'+Date.now(),title:'Review Studio integration',description:'This private note must stay in the Project editor.',context_notes:'Sensitive task notes stay in the Project editor.',owner:'vishnu',priority:'medium'}]})});
    const data=await response.json();if(!response.ok)throw new Error(data.detail?.message||data.detail||`Project setup failed (${response.status})`);return data.project;
  },projectName);
  const projectId=project?.id;
  assert.ok(projectId,'the canonical Project should be created through Projects');
  const imageTitle='workspace-studio-'+Date.now()+'.png';
  const imageFile=await page.evaluate(async ({projectId,filename})=>{
    const response=await fetch('/iphone/api/projects/'+encodeURIComponent(projectId)+'/files/upload',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({filename,media_type:'image/png',content_base64:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p3sAAAAASUVORK5CYII='})});
    const data=await response.json();if(!response.ok)throw new Error(data.detail?.message||data.detail||`Image upload failed (${response.status})`);
    return data.project.files.find(file=>file.title===filename);
  },{projectId,filename:imageTitle});
  assert.ok(imageFile?.id,'the test image should be stored as a canonical Project file');
  const secondProjectName='Studio companion '+Date.now();
  const secondProject=await page.evaluate(async name=>{
    const response=await fetch('/iphone/api/projects',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({name,goal:'Verify multiple canonical Project panels can be ordered.'})});
    const data=await response.json();if(!response.ok)throw new Error(data.detail?.message||data.detail||`Second Project setup failed (${response.status})`);return data.project;
  },secondProjectName);
  const noteTitle='Studio Knowledge '+Date.now();
  const note=await page.evaluate(async title=>{
    const response=await fetch('/iphone/api/knowledge/notes',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({title,content:'# Canonical note\nOriginal content',tags:['workspace-studio']})});
    const data=await response.json();if(!response.ok)throw new Error(data.detail?.message||data.detail||`Knowledge setup failed (${response.status})`);return data;
  },noteTitle);
  await page.evaluate(async id=>{await window.openModule('projects');await window.openProject(id,'overview')},projectId);
  await page.getByRole('heading',{name:projectName}).waitFor();

  await page.evaluate(()=>window.openModule('labs'));
  await page.locator('#vishnuOs1620 h1').getByText('Workspaces').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="classic-workspaces"]').click();
  await page.locator('.ws-page').waitFor();
  await page.getByRole('button',{name:'Open Vishnu OS Workspace library'}).click();
  await page.locator('#vishnuOs1620 [data-vos="create"]').first().click();
  assert.equal(await page.evaluate(()=>document.body.classList.contains('workspace-canonical-mode')),false,
    'opening the modern Workspace library should exit the classic library layout');
  await page.locator('#vosWorkspaceForm [name="name"]').fill('Studio '+Date.now());
  await page.locator('#vosWorkspaceForm [name="description"]').fill('Live canonical Project integration check.');
  const workspaceCreateResponse=page.waitForResponse(response=>response.request().method()==='POST'&&
    new URL(response.url()).pathname.endsWith('/os/workspaces'));
  await page.locator('#vosWorkspaceForm button[type="submit"]').click();
  const workspaceCreate=await workspaceCreateResponse;
  assert.equal(workspaceCreate.status(),201,'Workspace creation should persist through the canonical API');
  const workspaceId=(await workspaceCreate.json()).workspace?.id;
  assert.ok(workspaceId,'canonical Workspace ID should be returned after creation');
  const studioProjectionStatuses=[];
  page.on('response',response=>{
    const match=new URL(response.url()).pathname.match(/\/os\/workspaces\/[^/]+\/(agents|files|artifacts|conversations|products)$/);
    if(match)studioProjectionStatuses.push({resource:match[1],status:response.status()});
  });
  await page.locator('#vishnuOs1620 [data-vos="link-project"]').click();
  await page.locator('#vosLinkProjectTitle').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="link-project-id:'+projectId+'"]').click();
  await page.locator('#vishnuOs1620 [data-vos="link-project"]').click();
  await page.locator('#vosLinkProjectTitle').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="link-project-id:'+secondProject.id+'"]').click();
  await page.locator('#vishnuOs1620 .vos-tabs [data-vos="knowledge"]').click();
  await page.locator('#vishnuOs1620 [data-vos="link-knowledge"]').click();
  await page.locator('#vosKnowledgeTitle').waitFor();
  await page.locator('#vishnuOs1620 [data-vos-input="knowledge-search"]').fill(noteTitle);
  await page.locator('#vishnuOs1620 [data-vos="link-knowledge-id:'+note.id+'"]').click();
  const linkedResources=await page.evaluate(async workspaceId=>{
    const request=async(path,options={})=>{const response=await fetch(path,{credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},...options});const data=await response.json();if(!response.ok)throw new Error(data.detail?.message||data.detail||`Canonical setup failed (${response.status})`);return data};
    const catalog=await request('/iphone/api/os/workspaces/resources/agents');
    const agent=catalog.agents?.[0];if(!agent?.id)throw new Error('No canonical Agent definition is available for live Studio qualification');
    await request('/iphone/api/os/workspaces/'+encodeURIComponent(workspaceId)+'/links',{method:'POST',body:JSON.stringify({kind:'agent',resource_id:agent.id})});
    const product=await request('/iphone/api/products',{method:'POST',body:JSON.stringify({name:'Studio product '+Date.now(),product_type:'custom',description:'Live Workspace Studio projection acceptance.',status:'development',version:'0.1.0',ai_mode:'disabled',targets:['web']})});
    await request('/iphone/api/os/workspaces/'+encodeURIComponent(workspaceId)+'/links',{method:'POST',body:JSON.stringify({kind:'product',resource_id:product.product.id})});
    const chat=await request('/iphone/api/conversations',{method:'POST',body:JSON.stringify({title:'Studio conversation '+Date.now()})});
    await request('/iphone/api/os/workspaces/'+encodeURIComponent(workspaceId)+'/links',{method:'POST',body:JSON.stringify({kind:'conversation',resource_id:chat.conversation.id})});
    return {agent,product:product.product,conversation:chat.conversation};
  },workspaceId);
  assert.ok(linkedResources.agent.id&&linkedResources.product.id&&linkedResources.conversation.id,
    'live Agent, Product and Conversation records should be canonical and linked to the Workspace');
  await page.locator('#vishnuOs1620 [data-vos="open-knowledge:'+note.id+'"]').click();
  await page.locator('.knowledge-note-dialog').waitFor();
  await page.locator('.knowledge-note-dialog #kn-title').fill(noteTitle+' edited');
  await page.locator('.knowledge-note-dialog #kn-content').fill('# Canonical note\n\nEdited from the linked Workspace entry.\n\n- **Bold list item**\n\n> Quoted note text\n\n[Safe link](https://example.test/knowledge)\n\n[Unsafe link](javascript:alert(1))\n\n```text\n# literal code heading\n<img src=x onerror=alert(1)>\n```');
  await page.locator('.knowledge-note-dialog [data-kn-tab="preview"]').click();
  const notePreview=page.locator('.knowledge-note-dialog #kn-preview');
  assert.equal(await notePreview.locator('h1').innerText(),'Canonical note','preview should render Markdown headings');
  assert.equal(await notePreview.locator('li strong').innerText(),'Bold list item','preview should render lists and emphasis');
  assert.equal(await notePreview.locator('blockquote').innerText(),'Quoted note text','preview should render blockquotes');
  assert.equal(await notePreview.locator('a').count(),1,'preview should link safe web URLs and reject unsafe URL schemes');
  assert.match(await notePreview.locator('pre code').innerText(),/# literal code heading[\s\S]*<img src=x onerror=alert\(1\)>/,
    'fenced code should stay literal and escaped in preview');
  assert.equal(await notePreview.locator('img').count(),0,'raw HTML must not become active preview content');
  await page.locator('.knowledge-note-dialog [data-kn-tab="edit"]').click();
  const noteSaveResponse=page.waitForResponse(response=>response.request().method()==='PUT'&&
    new URL(response.url()).pathname.endsWith('/knowledge/notes/'+note.id));
  await page.locator('.knowledge-note-dialog .kn-save').click();
  const noteSave=await noteSaveResponse;
  assert.equal(noteSave.status(),200,'Workspace Open should save through the canonical Knowledge note API');
  const updatedNote=await noteSave.json();
  const savedNote=await page.evaluate(async id=>{
    const response=await fetch('/iphone/api/knowledge/'+encodeURIComponent(id),{credentials:'same-origin',headers:{Accept:'application/json'}});
    const data=await response.json();if(!response.ok)throw new Error(data.detail?.message||data.detail||`Knowledge readback failed (${response.status})`);return data;
  },updatedNote.id);
  assert.equal(savedNote.title,noteTitle+' edited','the canonical note title should persist');
  assert.match(savedNote.content,/Edited from the linked Workspace entry/,'the canonical note content should persist');
  await page.evaluate(id=>window.vishnuOsWorkspaces.openWorkspace(id,'knowledge'),workspaceId);
  const workspaceKnowledge=await page.evaluate(async id=>{
    const response=await fetch('/iphone/api/os/workspaces/'+encodeURIComponent(id)+'/knowledge',{credentials:'same-origin',headers:{Accept:'application/json'}});
    const data=await response.json();if(!response.ok)throw new Error(data.detail?.message||data.detail||`Workspace Knowledge readback failed (${response.status})`);return data.documents;
  },workspaceId);
  assert.ok(workspaceKnowledge.some(document=>document.id===updatedNote.id&&document.link_id===note.id),
    'Workspace Knowledge should follow the updated current version while retaining the original link identity: '+JSON.stringify(workspaceKnowledge));
  await page.locator('#vishnuOs1620').getByText(noteTitle+' edited').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="open-knowledge:'+updatedNote.id+'"]').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="unlink-knowledge:'+note.id+'"]').waitFor();
  const workspaceNoteTitle='Workspace-created note '+Date.now();
  await page.locator('#vishnuOs1620 [data-vos="new-knowledge-note"]').click();
  await page.locator('.knowledge-note-dialog #kn-title').fill(workspaceNoteTitle);
  await page.locator('.knowledge-note-dialog #kn-content').fill('# Workspace note\nSaved through the canonical Knowledge editor.');
  const workspaceNoteSaveResponse=page.waitForResponse(response=>response.request().method()==='POST'&&
    new URL(response.url()).pathname.endsWith('/knowledge/notes'));
  await page.locator('.knowledge-note-dialog .kn-save').click();
  const workspaceNoteSave=await workspaceNoteSaveResponse;
  assert.equal(workspaceNoteSave.status(),201,'Workspace New note should create through the canonical Knowledge API');
  const workspaceNote=await workspaceNoteSave.json();
  await page.locator('#vishnuOs1620 [data-vos="open-knowledge:'+workspaceNote.id+'"]').waitFor();
  await page.locator('#vishnuOs1620').getByText(workspaceNoteTitle).waitFor();
  await page.evaluate(id=>window.vishnuOsWorkspaces.openWorkspace(id,'studio'),workspaceId);
  await page.locator('#vishnuOs1620 .vos-studio-toolbar').waitFor();
  for(const resource of ['agents','files','artifacts','conversations','products']){
    assert.ok(studioProjectionStatuses.some(item=>item.resource===resource&&item.status===200),
      'Studio should load the owner-scoped canonical '+resource+' projection successfully: '+JSON.stringify(studioProjectionStatuses));
  }
  await page.locator('#vishnuOs1620 .vos-studio-grid, #vishnuOs1620 .vos-empty').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="add-panel"]').click();
  try{await page.locator('#vishnuOs1620 .vos-studio-panel').first().waitFor({timeout:10000});}
  catch{throw new Error('Workspace hid while adding its first Studio panel: '+JSON.stringify(await page.evaluate(()=>({root:document.querySelector('#vishnuOs1620')?.className,body:document.body.className,modulePanel:document.querySelector('#modulePanel')?.className,routeGeneration:window.vishnuRouteGeneration}))));}
  await page.locator('#vishnuOs1620 [data-vos="add-panel"]').click();
  await page.locator('#vishnuOs1620 .vos-studio-panel').nth(1).waitFor();
  const initialPanelNames=await page.locator('#vishnuOs1620 .vos-studio-panel header strong').allTextContents();
  assert.equal(initialPanelNames.length,2,'Studio should show both linked Project panels');
  assert.deepEqual(new Set(initialPanelNames),new Set([projectName,secondProjectName]),
    'Studio should show each linked Project exactly once regardless of canonical sort order');
  await page.evaluate(()=>{
    const panels=document.querySelectorAll('#vishnuOs1620 .vos-studio-panel'),transfer=new DataTransfer();
    panels[0].dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:transfer}));
    panels[1].dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:transfer}));
    panels[1].dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer}));
    panels[0].dispatchEvent(new DragEvent('dragend',{bubbles:true,dataTransfer:transfer}));
  });
  const reorderedPanelNames=await page.locator('#vishnuOs1620 .vos-studio-panel header strong').allTextContents();
  assert.deepEqual(reorderedPanelNames,initialPanelNames.slice().reverse(),'dragging a panel should reorder it in the Studio canvas');
  await page.locator('#vishnuOs1620 [data-vos="add-knowledge-panel"]').click();
  await page.locator('#vishnuOs1620 .vos-studio-panel').nth(2).waitFor();
  const studioKnowledgePanel=page.locator('#vishnuOs1620 .vos-studio-panel').nth(2);
  const studioKnowledgeText=await studioKnowledgePanel.innerText();
  assert.match(studioKnowledgeText,/Linked canonical Knowledge/,
    'Studio should add a linked Knowledge record after linked Projects are represented: '+studioKnowledgeText);
  await studioKnowledgePanel.locator('[data-vos^="open-knowledge:"]').waitFor();
  const studioKnowledgeId=await studioKnowledgePanel.locator('[data-vos^="open-knowledge:"]').getAttribute('data-vos');
  const studioKnowledgePanelId=studioKnowledgeId.replace('open-knowledge:','');
  const studioKnowledge=await page.evaluate(async id=>{
    const response=await fetch('/iphone/api/knowledge/'+encodeURIComponent(id.replace('open-knowledge:','')),{credentials:'same-origin',headers:{Accept:'application/json'}});
    return response.ok?response.json():null;
  },studioKnowledgeId);
  assert.ok(studioKnowledge,'the Studio Knowledge panel should open its canonical record');
  const savedKnowledgePanelTitle=await studioKnowledgePanel.locator('header strong').innerText();
  assert.equal(savedKnowledgePanelTitle,studioKnowledge.title,'the Studio Knowledge panel title should match its canonical record');
  const sourceTitle='workspace-'+Date.now()+'.py';
  await page.locator('#vishnuOs1620 [data-vos="new-code"]').click();
  await page.locator('#vosCodeEditorForm [name="project_id"]').selectOption(projectId);
  await page.locator('#vosCodeEditorForm [name="title"]').fill(sourceTitle);
  await page.locator('#vosCodeEditorForm [name="media_type"]').selectOption('text/x-python; charset=utf-8');
  await page.locator('#vosCodeEditorForm [name="content"]').fill('print("workspace source v1")');
  const sourceCreateResponse=page.waitForResponse(response=>response.request().method()==='POST'&&
    new URL(response.url()).pathname.endsWith('/deliverables'));
  await page.locator('#vosCodeEditorForm button[type="submit"]').click();
  const sourceCreate=await sourceCreateResponse;
  assert.equal(sourceCreate.status(),201,'Studio source creation should use the canonical Project deliverables API');
  await page.waitForFunction(()=>!document.querySelector('#vosCodeEditorForm'));
  const sourceCreateBody=await sourceCreate.json();
  const sourceFile=sourceCreateBody.project.files.find(file=>file.title===sourceTitle&&file.kind==='deliverable');
  assert.ok(sourceFile,'saved source should be a canonical Project deliverable');
  assert.equal(sourceFile.media_type,'text/x-python; charset=utf-8','the source media type should persist');
  await page.locator('#vishnuOs1620 [data-vos="edit-code:'+projectId+':'+sourceFile.id+'"]').click();
  try{await page.locator('#vosCodeEditorForm [name="content"]').waitFor({timeout:10000});}
  catch{throw new Error('Studio code editor did not open: '+JSON.stringify(await page.evaluate(()=>({root:document.querySelector('#vishnuOs1620')?.className,body:document.body.className,modulePanel:document.querySelector('#modulePanel')?.className,routeGeneration:window.vishnuRouteGeneration,forms:[...document.querySelectorAll('#vishnuOs1620 form')].map(form=>form.id)}))));}
  assert.equal(await page.locator('#vosCodeEditorForm [name="content"]').inputValue(),'print("workspace source v1")',
    'Studio should load canonical source bytes into its editor');
  await page.locator('#vosCodeEditorForm [name="content"]').fill('print("workspace source v2")');
  const sourceUpdateResponse=page.waitForResponse(response=>response.request().method()==='POST'&&
    new URL(response.url()).pathname.endsWith('/deliverables'));
  await page.locator('#vosCodeEditorForm button[type="submit"]').click();
  const sourceUpdate=await sourceUpdateResponse;
  assert.equal(sourceUpdate.status(),201,'editing Studio source should create a canonical Project file version');
  await page.waitForFunction(()=>!document.querySelector('#vosCodeEditorForm'));
  const sourceUpdateBody=await sourceUpdate.json();
  const updatedSource=sourceUpdateBody.project.files.find(file=>file.id===sourceFile.id);
  assert.equal(updatedSource.version_count,2,'source edits should retain immutable earlier versions');
  assert.equal(updatedSource.current_version,2,'the edited source should advance its current version');
  const sourceV1=await page.evaluate(async ({projectId,fileId})=>{
    const response=await fetch('/iphone/api/projects/'+encodeURIComponent(projectId)+'/files/'+encodeURIComponent(fileId)+'/versions/1/download',{credentials:'same-origin'});
    return response.ok?response.text():null;
  },{projectId,fileId:sourceFile.id});
  assert.equal(sourceV1,'print("workspace source v1")','version 1 should remain unchanged after editing');
  const diagramTitle='architecture-'+Date.now()+'.diagram.json';
  let graphV1={schema_version:1,title:'System map',nodes:[{id:'input',label:'Input',x:180,y:180},{id:'output',label:'Output',x:520,y:180}],edges:[{from:'input',to:'output',label:'flows to'}]};
  await page.locator('#vishnuOs1620 [data-vos="new-diagram"]').click();
  await page.locator('#vosDiagramEditorForm [name="project_id"]').selectOption(projectId);
  await page.locator('#vosDiagramEditorForm [name="title"]').fill(diagramTitle);
  await page.locator('#vosDiagramEditorForm [name="content"]').fill(JSON.stringify(graphV1,null,2));
  assert.equal(await page.locator('#vosDiagramEditorForm .vos-diagram-preview svg').count(),1,
    'valid structured diagram source should render a preview before saving');
  const outputNode=page.locator('#vosDiagramEditorForm [data-vos-node="output"]');
  await outputNode.scrollIntoViewIfNeeded();
  const outputBounds=await outputNode.boundingBox();
  await page.mouse.move(outputBounds.x+outputBounds.width/2,outputBounds.y+outputBounds.height/2);
  await page.mouse.down();
  await page.mouse.move(outputBounds.x+outputBounds.width/2+45,outputBounds.y+outputBounds.height/2+30,{steps:5});
  await page.mouse.up();
  graphV1=JSON.parse(await page.locator('#vosDiagramEditorForm [name="content"]').inputValue());
  assert.ok(graphV1.nodes.find(node=>node.id==='output').x>520&&graphV1.nodes.find(node=>node.id==='output').y>180,
    'dragging a node in the visual preview should update the editable canonical diagram source: '+JSON.stringify(graphV1));
  const draggedX=graphV1.nodes.find(node=>node.id==='output').x;
  await page.locator('#vosDiagramEditorForm [data-vos-node="output"]').focus();
  await page.keyboard.press('ArrowRight');
  graphV1=JSON.parse(await page.locator('#vosDiagramEditorForm [name="content"]').inputValue());
  assert.ok(graphV1.nodes.find(node=>node.id==='output').x>=draggedX+10,
    'keyboard arrow movement should reposition a focused node and update the canonical diagram source');
  await page.locator('#vosDiagramEditorForm [data-vos="diagram-add-node"]').click();
  const addedNode=page.locator('#vosDiagramEditorForm [data-vos-node^="node-"]').first();
  const addedNodeId=await addedNode.getAttribute('data-vos-node');
  await clickDiagramNode(page,addedNodeId);
  await page.locator('#vosDiagramEditorForm [data-vos-input="diagram-label"]').fill('Cache');
  await page.locator('#vosDiagramEditorForm [data-vos="diagram-apply-label"]').click();
  await page.locator('#vosDiagramEditorForm [data-vos-node="'+addedNodeId+'"] text').getByText('Cache').waitFor();
  await clickDiagramNode(page,'input',['Shift']);
  const diagramSelection=await page.locator('#vosDiagramEditorForm [data-vos-node]').evaluateAll(nodes=>nodes.map(node=>({id:node.dataset.vosNode,selected:node.getAttribute('aria-pressed')})));
  assert.equal(await page.locator('#vosDiagramEditorForm [data-vos="diagram-connect-nodes"]').isEnabled(),true,
    'selecting two nodes should enable connection creation: '+JSON.stringify(diagramSelection));
  await page.locator('#vosDiagramEditorForm [data-vos="diagram-connect-nodes"]').click();
  await page.waitForFunction(id=>{const graph=JSON.parse(document.querySelector('#vosDiagramEditorForm [name="content"]').value);return graph.edges.some(edge=>edge.from===id&&edge.to==='input');},addedNodeId);
  let connectedGraph=JSON.parse(await page.locator('#vosDiagramEditorForm [name="content"]').inputValue());
  assert.ok(connectedGraph.nodes.some(node=>node.id===addedNodeId&&node.label==='Cache')&&connectedGraph.edges.some(edge=>edge.from===addedNodeId&&edge.to==='input'),
    'node creation, rename, and connection controls should update the diagram source');
  await clickDiagramEdge(page,1);
  assert.equal(await page.locator('#vosDiagramEditorForm [data-vos="diagram-apply-edge-label"]').isEnabled(),true,
    'selecting a connection should enable its label editor');
  const edgeLabelInput=page.locator('#vosDiagramEditorForm [data-vos-input="diagram-edge-label"]');
  await edgeLabelInput.waitFor({state:'visible'});
  assert.equal(await edgeLabelInput.isEnabled(),true,'selecting a connection should enable its visible label field');
  await edgeLabelInput.fill('Cache read');
  await page.locator('#vosDiagramEditorForm [data-vos="diagram-apply-edge-label"]').click();
  connectedGraph=JSON.parse(await page.locator('#vosDiagramEditorForm [name="content"]').inputValue());
  assert.equal(connectedGraph.edges.find(edge=>edge.from===addedNodeId&&edge.to==='input').label,'Cache read',
    'editing a selected connection should update its canonical JSON label');
  await page.locator('#vosDiagramEditorForm [data-vos="diagram-delete-edge"]').click();
  const edgeDeletedGraph=JSON.parse(await page.locator('#vosDiagramEditorForm [name="content"]').inputValue());
  assert.equal(edgeDeletedGraph.edges.some(edge=>edge.from===addedNodeId&&edge.to==='input'),false,
    'deleting a selected connection should remove only that connection');
  await clickDiagramNode(page,addedNodeId);
  await clickDiagramNode(page,'input',['Shift']);
  await page.locator('#vosDiagramEditorForm [data-vos="diagram-connect-nodes"]').click();
  await page.waitForFunction(id=>{const graph=JSON.parse(document.querySelector('#vosDiagramEditorForm [name="content"]').value);return graph.edges.some(edge=>edge.from===id&&edge.to==='input');},addedNodeId);
  await clickDiagramNode(page,addedNodeId);
  await page.locator('#vosDiagramEditorForm [data-vos="diagram-delete-node"]').click();
  const cascadeDeletedGraph=JSON.parse(await page.locator('#vosDiagramEditorForm [name="content"]').inputValue());
  assert.equal(cascadeDeletedGraph.nodes.some(node=>node.id===addedNodeId),false,'deleting a node should remove that node');
  assert.equal(cascadeDeletedGraph.edges.some(edge=>edge.from===addedNodeId||edge.to===addedNodeId),false,
    'deleting a node should also remove its attached connections');
  await page.locator('#vosDiagramEditorForm [data-vos="diagram-add-node"]').click();
  const replacementNode=page.locator('#vosDiagramEditorForm [data-vos-node^="node-"]').first();
  const replacementNodeId=await replacementNode.getAttribute('data-vos-node');
  await clickDiagramNode(page,replacementNodeId);
  await page.locator('#vosDiagramEditorForm [data-vos-input="diagram-label"]').fill('Cache');
  await page.locator('#vosDiagramEditorForm [data-vos="diagram-apply-label"]').click();
  await clickDiagramNode(page,'input',['Shift']);
  await page.locator('#vosDiagramEditorForm [data-vos="diagram-connect-nodes"]').click();
  await page.waitForFunction(id=>{const graph=JSON.parse(document.querySelector('#vosDiagramEditorForm [name="content"]').value);return graph.edges.some(edge=>edge.from===id&&edge.to==='input');},replacementNodeId);
  await page.locator('#vosDiagramEditorForm [data-vos="diagram-add-node"]').click();
  const temporaryNode=page.locator('#vosDiagramEditorForm [data-vos-node^="node-"]').filter({hasText:'New node'}).first();
  await clickDiagramNode(page,await temporaryNode.getAttribute('data-vos-node'));
  await page.locator('#vosDiagramEditorForm [data-vos="diagram-delete-node"]').click();
  graphV1=JSON.parse(await page.locator('#vosDiagramEditorForm [name="content"]').inputValue());
  assert.equal(graphV1.nodes.length,3,'adding a node and deleting a selected node should update the diagram source');
  assert.ok(graphV1.nodes.some(node=>node.id===replacementNodeId&&node.label==='Cache'),
    'the visual node rename should persist in the diagram source');
  assert.ok(graphV1.edges.some(edge=>edge.from===replacementNodeId&&edge.to==='input'),
    'connecting selected nodes should create a directed relationship in the diagram source');
  await page.locator('#vosDiagramEditorForm [name="content"]').fill('{"schema_version":1,"nodes":[],"edges":[]}');
  assert.match(await page.locator('[data-vos-diagram-error]').innerText(),/1–50 nodes/,
    'invalid diagram structure should show a clear validation error');
  await page.locator('#vosDiagramEditorForm [name="content"]').fill(JSON.stringify(graphV1,null,2));
  const diagramCreateResponse=page.waitForResponse(response=>response.request().method()==='POST'&&
    new URL(response.url()).pathname.endsWith('/deliverables'));
  await page.locator('#vosDiagramEditorForm button[type="submit"]').click();
  const diagramCreate=await diagramCreateResponse;
  assert.equal(diagramCreate.status(),201,'Studio diagrams should save through canonical Project storage');
  await page.waitForFunction(()=>!document.querySelector('#vosDiagramEditorForm'));
  const diagramProject=(await diagramCreate.json()).project;
  const diagramFile=diagramProject.files.find(file=>file.title===diagramTitle&&file.kind==='deliverable');
  assert.equal(diagramFile.media_type,'application/json; charset=utf-8','diagrams should use their explicit structured JSON type');
  const artifactLink=await page.evaluate(async ({workspaceId,resourceId})=>{
    const response=await fetch('/iphone/api/os/workspaces/'+encodeURIComponent(workspaceId)+'/links',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({kind:'artifact',resource_id:resourceId})});
    const data=await response.json();if(!response.ok)throw new Error(data.detail?.message||data.detail||`Artifact link failed (${response.status})`);return data;
  },{workspaceId,resourceId:diagramFile.id});
  assert.ok(artifactLink.workspace?.links?.some(link=>link.kind==='artifact'&&link.resource_id===diagramFile.id),
    'the canonical Project deliverable should be linked as a Workspace Artifact');
  const diagramPanel=page.locator('#vishnuOs1620 .vos-studio-panel').filter({has:page.locator('[data-vos^="edit-diagram:"]')});
  try{await diagramPanel.locator('.vos-diagram-preview svg').waitFor({timeout:10000});}
  catch{throw new Error('Saved diagram panel failed to render; file='+JSON.stringify(diagramFile)+'; panel='+JSON.stringify(await diagramPanel.evaluateAll(nodes=>nodes.map(node=>({text:node.innerText,html:node.innerHTML.slice(0,1400)}))))+'; root='+await page.locator('#vishnuOs1620').getAttribute('class')+'; body='+await page.locator('body').getAttribute('class'));}
  await diagramPanel.locator('[data-vos^="edit-diagram:"]').click();
  await page.locator('#vosDiagramEditorForm [name="content"]').waitFor();
  const graphV2={...graphV1,nodes:graphV1.nodes.map(node=>node.id==='output'?{...node,label:'Verified output'}:node)};
  await page.locator('#vosDiagramEditorForm [name="content"]').fill(JSON.stringify(graphV2,null,2));
  const diagramUpdateResponse=page.waitForResponse(response=>response.request().method()==='POST'&&
    new URL(response.url()).pathname.endsWith('/deliverables'));
  await page.locator('#vosDiagramEditorForm button[type="submit"]').click();
  const diagramUpdate=await diagramUpdateResponse;
  assert.equal(diagramUpdate.status(),201,'diagram edits should create immutable Project file versions');
  await page.waitForFunction(()=>!document.querySelector('#vosDiagramEditorForm'));
  const diagramV2File=(await diagramUpdate.json()).project.files.find(file=>file.id===diagramFile.id);
  assert.equal(diagramV2File.version_count,2,'diagram source should retain its prior version');
  await page.waitForFunction(()=>[...document.querySelectorAll('#vishnuOs1620 .vos-studio-panel')].some(panel=>panel.querySelector('[data-vos^="edit-diagram:"]')&&panel.innerText.includes('Verified output')));
  assert.match(await diagramPanel.locator('.vos-diagram-preview').innerText(),/Verified output/,
    'saved diagram panel should render the current canonical diagram');
  const diagramV1=await page.evaluate(async ({projectId,fileId})=>{
    const response=await fetch('/iphone/api/projects/'+encodeURIComponent(projectId)+'/files/'+encodeURIComponent(fileId)+'/versions/1/download',{credentials:'same-origin'});
    return response.ok?response.text():null;
  },{projectId,fileId:diagramFile.id});
  assert.deepEqual(JSON.parse(diagramV1),graphV1,'diagram version 1 should remain unchanged after editing');
  const new3dButton=page.locator('#vishnuOs1620 [data-vos="new-3d"]');
  await new3dButton.click();
  await page.locator('#vosThreeDCreateForm [name="project_id"]').selectOption(projectId);
  const visualCreateResponse=page.waitForResponse(response=>response.request().method()==='POST'&&
    new URL(response.url()).pathname.endsWith('/visualizations'));
  await page.locator('#vosThreeDCreateForm button[type="submit"]').click();
  const visualCreate=await visualCreateResponse;
  assert.ok([200,201].includes(visualCreate.status()),'the 3D panel should create a canonical Visualize resource');
  const visualCreateBody=await visualCreate.json(),projectMap=visualCreateBody.visualization;
  assert.equal(projectMap.project_id,projectId,'the Visualize source should stay linked to the selected Project');
  assert.equal(projectMap.source_kind,'project','the 3D preview should use the canonical Project source');
  const threeDPanel=page.locator('#vishnuOs1620 .vos-studio-panel').filter({hasText:projectMap.title});
  try{await threeDPanel.waitFor({state:'visible',timeout:15000});await threeDPanel.locator('.vos-3d-preview svg').waitFor({timeout:15000});}
  catch{const diagnostics=await page.evaluate(()=>({roots:[...document.querySelectorAll('#vishnuOs1620')].map(root=>root.className),body:document.body.className,errors:[...document.querySelectorAll('#vishnuOs1620 .vos-error')].map(node=>node.innerText)}));const panels=await page.locator('#vishnuOs1620 .vos-studio-panel').evaluateAll(nodes=>nodes.map(node=>({title:node.querySelector('header strong')?.textContent,text:node.innerText,html:node.innerHTML.slice(0,900)})));throw new Error('3D Workspace preview did not satisfy visible SVG check; matching panel count='+await threeDPanel.count()+'; diagnostics='+JSON.stringify(diagnostics)+'; panels='+JSON.stringify(panels));}
  assert.match(await threeDPanel.innerText(),/Canonical Visualize 3D/,
    'Studio should show the existing Visualize 3D projection as read-only');
  const threeDTitle=await threeDPanel.locator('header strong').innerText();
  await page.locator('#vishnuOs1620 [data-vos="add-image-panel"]').click();
  const imagePanel=page.locator('#vishnuOs1620 .vos-studio-panel').filter({has:page.locator('header strong').getByText(imageTitle,{exact:true})});
  await imagePanel.waitFor();
  assert.equal(await imagePanel.locator('header strong').innerText(),imageTitle,'the Image panel should render its canonical uploaded file');
  assert.match(await imagePanel.innerText(),/image\/png/i,'the Image panel should show the canonical media type');
  await page.locator('#vishnuOs1620 [data-vos="add-note-panel"]').click();
  const notePanel=page.locator('#vishnuOs1620 .vos-studio-panel').filter({has:page.locator('p').filter({hasText:/^note · Linked canonical Knowledge/})});
  await notePanel.waitFor();
  const workspaceNotePanelTitle=await notePanel.locator('header strong').innerText();
  assert.equal(workspaceNotePanelTitle,studioKnowledge.title,'the Note panel should render an available canonical Knowledge note');
  const savedPanelNames=[...reorderedPanelNames,savedKnowledgePanelTitle,sourceTitle,diagramTitle,threeDTitle,imageTitle,workspaceNotePanelTitle];
  assert.equal(await page.locator('#vishnuOs1620').getByText('This private note must stay in the Project editor.').count(),0,
    'Workspace Studio must not receive canonical task descriptions');
  await page.locator('#vishnuOs1620 [data-vos="layout"]').click();
  assert.ok(await page.locator('#vishnuOs1620 .vos-studio-grid').evaluate(grid=>grid.classList.contains('vos-list')),
    'list layout should use a single panel column');
  await page.locator('#vishnuOs1620 [data-vos="layout"]').click();
  assert.match(await page.locator('#vishnuOs1620 [data-vos="layout"]').innerText(),/Layout: split/,
    'Studio should offer a distinct split layout');
  assert.ok(await page.locator('#vishnuOs1620 .vos-studio-grid').evaluate(grid=>grid.classList.contains('vos-split')),
    'split layout should render panels into two side-by-side panes');
  const splitter=page.locator('#vishnuOs1620 [data-vos-splitter]');
  assert.equal(await splitter.getAttribute('aria-valuenow'),'50','split pane should start at an even ratio');
  await splitter.focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await splitter.getAttribute('aria-valuenow'),'55','keyboard arrow should resize the split pane');
  const splitGrid=page.locator('#vishnuOs1620 .vos-studio-grid.vos-split');
  const splitBounds=await splitGrid.boundingBox();
  const dividerBounds=await splitter.boundingBox();
  await page.mouse.move(dividerBounds.x+dividerBounds.width/2,dividerBounds.y+30);
  await page.mouse.down();
  await page.mouse.move(splitBounds.x+splitBounds.width*.65,splitBounds.y+30,{steps:5});
  await page.mouse.up();
  assert.equal(await splitter.getAttribute('aria-valuenow'),'65','dragging the divider should resize the split pane');
  const dockTarget=page.locator('#vishnuOs1620 .vos-studio-panel').filter({has:page.locator('header strong',{hasText:secondProjectName})});
  const dockButton=dockTarget.locator('button[data-vos^="dock:"]');
  await dockButton.click();
  assert.equal(await dockButton.innerText(),'Dock: left','Studio panel dock control should move from Auto to left');
  await dockButton.click();
  assert.equal(await dockButton.innerText(),'Dock: right','Studio panel dock control should move from left to right');
  const rightDockTitles=await page.locator('#vishnuOs1620 .vos-studio-split-pane').nth(1).locator('.vos-studio-panel header strong').allTextContents();
  assert.ok(rightDockTitles.includes(secondProjectName),'a right-docked panel should render in the right split pane');
  const savedDisplayNames=[
    ...await page.locator('#vishnuOs1620 .vos-studio-split-pane').nth(0).locator('.vos-studio-panel header strong').allTextContents(),
    ...rightDockTitles,
  ];
  const savedViewResponse=page.waitForResponse(response=>response.request().method()==='POST'&&
    new URL(response.url()).pathname.endsWith('/studio/views'));
  await page.locator('#vishnuOs1620 [data-vos="save-view"]').click();
  const savedView=await savedViewResponse;
  assert.equal(savedView.status(),201,'saving a Studio view should persist it through the canonical Workspace API');
  const savedViewBody=await savedView.json();
  assert.equal(savedViewBody.view?.layout?.mode,'split','saving a Studio view should persist its split layout mode');
  assert.equal(savedViewBody.view?.layout?.split_ratio,65,'saving a Studio view should persist its split ratio');
  assert.equal(savedViewBody.view?.layout?.panels?.find(panel=>panel.resource_id===secondProject.id)?.dock,'right',
    'saving a Studio view should persist the selected panel dock side');
  assert.deepEqual(savedViewBody.view?.layout?.panels?.map(panel=>panel.resource_id),
    savedPanelNames.map(name=>name===projectName?projectId:name===secondProjectName?secondProject.id:name===sourceTitle?sourceFile.id:name===diagramTitle?diagramFile.id:name===threeDTitle?projectMap.id:name===imageTitle?imageFile.id:studioKnowledgePanelId),
    'the saved view should persist Project, Knowledge, Code, Diagram, 3D, Image and Note references');
  assert.equal(new URL(savedView.url()).pathname.split('/').slice(-3,-2)[0],workspaceId,
    'the Studio view must be saved to the Workspace created in this flow');
  await page.evaluate(id=>window.vishnuOsWorkspaces.openWorkspace(id,'overview'),workspaceId);
  await page.evaluate(id=>window.vishnuOsWorkspaces.openWorkspace(id,'studio'),workspaceId);
  await page.locator('#vishnuOs1620 .vos-studio-panel').getByText('Review Studio integration').waitFor();
  assert.ok(await page.locator('#vishnuOs1620 .vos-studio-grid').evaluate(grid=>grid.classList.contains('vos-split')),
    'reopening Studio should restore the saved split pane layout');
  assert.equal(await page.locator('#vishnuOs1620 [data-vos-splitter]').getAttribute('aria-valuenow'),'65',
    'reopening Studio should restore the saved split ratio');
  const reopenedDockTarget=page.locator('#vishnuOs1620 .vos-studio-panel').filter({has:page.locator('header strong',{hasText:secondProjectName})});
  assert.equal(await reopenedDockTarget.locator('button[data-vos^="dock:"]').innerText(),'Dock: right',
    'reopening Studio should restore the selected panel dock side');
  assert.ok((await page.locator('#vishnuOs1620 .vos-studio-split-pane').nth(1).locator('.vos-studio-panel header strong').allTextContents()).includes(secondProjectName),
    'a saved right-docked panel should remain in the right split pane after reload');
  await page.setViewportSize({width:390,height:844});
  assert.equal(await page.locator('#vishnuOs1620 .vos-studio-grid').evaluate(grid=>getComputedStyle(grid).gridTemplateColumns.split(' ').length),1,
    'saved split mode should collapse to one readable column on a phone viewport');
  assert.equal(await page.locator('#vishnuOs1620 [data-vos-splitter]').evaluate(el=>getComputedStyle(el).display),'none',
    'phone layout should hide the desktop resize divider');
  await page.setViewportSize({width:1280,height:900});
  assert.deepEqual(await page.locator('#vishnuOs1620 .vos-studio-panel header strong').allTextContents(),savedDisplayNames,
    'reopening Studio should restore the persisted Project, Knowledge, Code and Diagram panels');
  await page.locator('#vishnuOs1620 .vos-studio-panel').filter({has:page.locator('[data-vos^="edit-diagram:"]')}).locator('.vos-diagram-preview svg').waitFor();
  await page.locator('#vishnuOs1620 .vos-studio-panel').filter({hasText:'Canonical Visualize 3D'}).locator('.vos-3d-preview svg').waitFor();
  await page.locator('#vishnuOs1620 [data-vos="open-knowledge:'+studioKnowledge.id+'"]').first().click();
  await page.locator('.knowledge-note-dialog h2').getByText('Edit note').waitFor();
  await page.locator('.knowledge-note-dialog [aria-label="Close note editor"]').click();
  await page.evaluate(id=>window.vishnuOsWorkspaces.openWorkspace(id,'studio'),workspaceId);
  await page.locator('#vishnuOs1620 [data-vos="add-agent-panel"]').click();
  const liveAgentPanel=page.locator('#vishnuOs1620 .vos-studio-panel').filter({has:page.locator('header strong').getByText(linkedResources.agent.name,{exact:true})});
  await liveAgentPanel.waitFor();
  assert.match(await liveAgentPanel.innerText(),/Linked canonical Agent/,'Studio should render a populated canonical Agent panel');
  await page.locator('#vishnuOs1620 [data-vos="add-file-panel"]').click();
  const liveFilePanel=page.locator('#vishnuOs1620 .vos-studio-panel').filter({has:page.locator('p').filter({hasText:/^file · Linked Project file metadata/})});
  await liveFilePanel.waitFor();
  assert.match(await liveFilePanel.innerText(),/Linked Project file metadata/,'Studio should render a populated canonical File panel');
  await page.locator('#vishnuOs1620 [data-vos="add-artifact-panel"]').click();
  const liveArtifactPanel=page.locator('#vishnuOs1620 .vos-studio-panel').filter({has:page.locator('p').filter({hasText:/^artifact · Linked Project deliverable metadata/})});
  await liveArtifactPanel.waitFor();
  assert.equal(await liveArtifactPanel.locator('header strong').innerText(),diagramTitle,'Studio should render the linked canonical Artifact');
  await page.locator('#vishnuOs1620 [data-vos="add-conversation-panel"]').click();
  const liveConversationPanel=page.locator('#vishnuOs1620 .vos-studio-panel').filter({has:page.locator('header strong').getByText(linkedResources.conversation.title,{exact:true})});
  await liveConversationPanel.waitFor();
  assert.match(await liveConversationPanel.innerText(),/Linked canonical Conversation metadata/,'Studio should render the linked active Conversation metadata');
  await page.locator('#vishnuOs1620 [data-vos="add-product-panel"]').click();
  const liveProductPanel=page.locator('#vishnuOs1620 .vos-studio-panel').filter({has:page.locator('header strong').getByText(linkedResources.product.name,{exact:true})});
  await liveProductPanel.waitFor();
  assert.match(await liveProductPanel.innerText(),/Linked canonical Product metadata/,'Studio should render the linked canonical Product metadata');
  await page.locator('#vishnuOs1620 [data-vos="project-plan:'+projectId+'"]').click();
  await page.waitForFunction(({id})=>{const url=new URL(location.href);return url.searchParams.get('project')===id&&url.searchParams.get('section')==='plan'},{id:projectId});
  await page.locator('#moduleBody h2').filter({hasText:'Work plan'}).waitFor();
  await page.locator('#moduleBody').getByText('Generate Vishnu’s canonical WorkPlan',{exact:true}).waitFor();
  assert.deepEqual(errors,[],'live Direct Home Studio should not produce browser errors');
  console.log('Direct Home Workspace integration passed: live canonical Agent/File/Artifact/Conversation/Product panels, Knowledge notes, uploaded Image and note panel restore, versioned Code and Diagram editors, node and connection editing, keyboard and pointer split resizing with saved ratio and phone stacking, persistent grid/list/split layouts, read-only Visualize 3D panel, immutable history, saved panel restoration, Project reorder, private notes, and Project Plan navigation.');
}finally{await browser.close();}
