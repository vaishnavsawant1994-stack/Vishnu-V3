from fastapi import APIRouter,Cookie,HTTPException
from pydantic import BaseModel,Field
from integrations.gateway import ConnectorError
from integrations.knowledge_bridge import ConnectorKnowledgeIngestor
from memory.policy import is_never_store

class DriveKnowledgeBody(BaseModel):
    approved:bool=False
    access_class:str='owner'
    never_store:bool=False
    export_mime:str='text/plain'
class SheetsKnowledgeBody(BaseModel):
    approved:bool=False
    access_class:str='owner'
    never_store:bool=False
    range:str=Field(min_length=1,max_length=256)
    value_mode:str='formatted'
    spreadsheet_title:str|None=None
    worksheet_id:int|None=None
    worksheet_title:str|None=None
    modified_time:str|None=None
    version:str|None=None
    source_reference:str|None=None

class KnowledgeSourceSyncBody(BaseModel):
    approved:bool=False

def connector_knowledge_router(runtime,auth):
    router=APIRouter(); adapters=runtime.get('integration_adapters') or {}; knowledge=runtime.get('knowledge')
    def register_created_document(device_id,document,access_class):
        if not isinstance(document,dict) or not document.get('id'):return
        from data_plane.runtime import get_data_plane
        data_plane=get_data_plane(runtime)
        if data_plane is None:return
        private=str(access_class).lower()=='private'
        global_id=f"knowledge:{document['id']}"
        try:data_plane.item(global_id);return
        except KeyError:pass
        data_plane.register_item(global_id,entity_type='knowledge_document',primary_device_id=device_id,
            policy='device_only' if private else None,remote_access_allowed=not private,copy_allowed=False,
            metadata={'status':'active'})
    @router.post('/drive/files/{file_id}/knowledge')
    def ingest_drive(file_id:str,body:DriveKnowledgeBody,pa_device:str|None=Cookie(default=None),pa_token:str|None=Cookie(default=None)):
        ctx=auth(pa_device,pa_token,'knowledge:write')
        if body.access_class=='private':auth(pa_device,pa_token,'knowledge:private')
        if not body.approved:raise HTTPException(409,'Explicit owner approval is required before Drive content can enter Knowledge')
        if knowledge is None or adapters.get('drive') is None:raise HTTPException(409,'Drive Knowledge ingestion is not available')
        try:return ConnectorKnowledgeIngestor(knowledge,on_created=lambda document,access_class:register_created_document(pa_device,document,access_class)).ingest_drive(adapters['drive'],file_id,approved=True,owner_id='owner',device_id=pa_device,session_id=ctx.session_id,access_class=body.access_class,never_store=body.never_store,export_mime=body.export_mime)
        except PermissionError as exc:raise HTTPException(403,str(exc)) from exc
        except ConnectorError as exc:raise HTTPException(exc.http_status,exc.safe_message) from exc
        except (ValueError,KeyError) as exc:raise HTTPException(422,str(exc)) from exc
    @router.post('/sheets/{spreadsheet_id}/knowledge')
    def ingest_sheet(spreadsheet_id:str,body:SheetsKnowledgeBody,pa_device:str|None=Cookie(default=None),pa_token:str|None=Cookie(default=None)):
        ctx=auth(pa_device,pa_token,'knowledge:write')
        if body.access_class=='private':auth(pa_device,pa_token,'knowledge:private')
        if not body.approved:raise HTTPException(409,'Explicit owner approval is required before Sheets content can enter Knowledge')
        if knowledge is None or adapters.get('sheets') is None:raise HTTPException(409,'Sheets Knowledge ingestion is not available')
        try:return ConnectorKnowledgeIngestor(knowledge,on_created=lambda document,access_class:register_created_document(pa_device,document,access_class)).ingest_sheet_range(adapters['sheets'],spreadsheet_id,body.range,approved=True,owner_id='owner',device_id=pa_device,session_id=ctx.session_id,access_class=body.access_class,never_store=body.never_store,value_mode=body.value_mode,spreadsheet_title=body.spreadsheet_title,worksheet_id=body.worksheet_id,worksheet_title=body.worksheet_title,modified_time=body.modified_time,version=body.version,source_reference=body.source_reference)
        except PermissionError as exc:raise HTTPException(403,str(exc)) from exc
        except ConnectorError as exc:raise HTTPException(exc.http_status,exc.safe_message) from exc
        except (ValueError,KeyError) as exc:raise HTTPException(422,str(exc)) from exc

    @router.post('/knowledge/sources/{source_id}/sync')
    def sync_knowledge_source(source_id:str,body:KnowledgeSourceSyncBody,pa_device:str|None=Cookie(default=None),pa_token:str|None=Cookie(default=None)):
        ctx=auth(pa_device,pa_token,'knowledge:write')
        if not body.approved:raise HTTPException(409,'Explicit owner approval is required before refreshing provider content')
        if knowledge is None or not hasattr(knowledge,'latest_source_document'):raise HTTPException(409,'Knowledge source synchronization is unavailable')
        source=knowledge.source(source_id,owner_id='owner')
        if not source:raise HTTPException(404,'Knowledge source not found')
        if source.get('status')!='connected':raise HTTPException(409,'Reconnect this Knowledge source before refreshing it')
        document=knowledge.latest_source_document(source_id,owner_id='owner')
        if not document:raise HTTPException(404,'The current Knowledge source document is unavailable')
        access_class=str(document.get('access_class') or 'owner')
        previous_metadata=document.get('metadata') if isinstance(document.get('metadata'),dict) else {}
        if is_never_store(sensitivity=previous_metadata.get('sensitivity'),metadata=previous_metadata):
            raise HTTPException(409,'NEVER_STORE sources cannot be refreshed into Knowledge')
        if access_class=='private':auth(pa_device,pa_token,'knowledge:private')
        adapters=runtime.get('integration_adapters') or {}
        ingestor=ConnectorKnowledgeIngestor(knowledge,on_created=lambda item,classification:register_created_document(pa_device,item,classification))
        def preserve_owner_settings(refreshed):
            metadata=dict(refreshed.get('metadata') or {})
            for key in ('collection_id','tags','available_to_vishnu','sensitivity','sensitivity_label','storage_policy','retention_policy','memory_policy','privacy','project_id','description'):
                if key in previous_metadata:metadata[key]=previous_metadata[key]
            return knowledge.update(refreshed['id'],title=document.get('title'),metadata=metadata)
        try:
            if source.get('source_type')=='google-drive':
                adapter=adapters.get('drive')
                if adapter is None:raise HTTPException(409,'Drive is not connected for Knowledge refresh')
                export_mime=str(document.get('media_type') or 'text/plain')
                refreshed=ingestor.ingest_drive(adapter,source['external_ref'],approved=True,owner_id='owner',device_id=pa_device,session_id=ctx.session_id,access_class=access_class,export_mime=export_mime)
                return preserve_owner_settings(refreshed)
            if source.get('source_type')=='google-sheets':
                adapter=adapters.get('sheets')
                if adapter is None:raise HTTPException(409,'Sheets is not connected for Knowledge refresh')
                spreadsheet_id,a1_range=str(source.get('external_ref') or '').split(':',1)
                metadata=document.get('metadata') or {}
                refreshed=ingestor.ingest_sheet_range(adapter,spreadsheet_id,a1_range,approved=True,owner_id='owner',device_id=pa_device,session_id=ctx.session_id,access_class=access_class,value_mode=str(metadata.get('value_mode') or 'formatted'),spreadsheet_title=metadata.get('spreadsheet_title'),worksheet_id=metadata.get('worksheet_id'),worksheet_title=metadata.get('worksheet_title'),modified_time=metadata.get('modified_time'),version=metadata.get('version'),source_reference=metadata.get('source_reference'))
                return preserve_owner_settings(refreshed)
            raise HTTPException(409,'This Knowledge source does not support provider refresh')
        except HTTPException:raise
        except PermissionError as exc:raise HTTPException(403,str(exc)) from exc
        except ConnectorError as exc:raise HTTPException(exc.http_status,exc.safe_message) from exc
        except (ValueError,KeyError) as exc:raise HTTPException(422,'The saved provider source details are incomplete or invalid') from exc
    return router
