from __future__ import annotations

from fastapi import APIRouter, Cookie, HTTPException, Query
from pydantic import BaseModel, Field

from security.request_context import current_trusted_request
from workspaces.store import WorkspaceStore


class WorkspaceCreateBody(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default='', max_length=4000)
    workspace_type: str = Field(default='personal', pattern='^(personal|business|development|research|creative|learning|other)$')


class WorkspaceUpdateBody(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=4000)
    workspace_type: str | None = Field(default=None, pattern='^(personal|business|development|research|creative|learning|other)$')
    is_pinned: bool | None = None
    status: str | None = Field(default=None, pattern='^(active|archived)$')


class StudioViewBody(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    layout: dict = Field(default_factory=dict)


class WorkspaceResourceBody(BaseModel):
    resource_type: str = Field(pattern='^(project|knowledge)$')
    resource_id: str = Field(min_length=1, max_length=100)


def workspaces_router(runtime, store: WorkspaceStore):
    router = APIRouter(prefix='/iphone/api/workspaces', tags=['workspaces'])
    registry = runtime['device_registry']

    def authenticate(device_id: str | None, token: str | None, *, write: bool = False) -> str:
        if not device_id or not token or not registry.authenticate(device_id, token):
            raise HTTPException(401, 'This browser is not trusted or its session was revoked')
        if hasattr(registry, 'authorize') and not registry.authorize(device_id, 'ai:chat'):
            raise HTTPException(403, 'This device is not permitted to access Workspaces')
        context = current_trusted_request()
        if write and (context is None or context.device_id != device_id):
            raise HTTPException(401, 'A current trusted owner session is required to change Workspace data')
        # This runtime currently has one canonical owner. The owner_id column
        # keeps every query partitioned and supports future identity migration.
        return 'owner'

    def owned(owner_id: str, workspace_id: str):
        workspace = store.get(owner_id, workspace_id)
        if workspace is None:
            raise HTTPException(404, 'Workspace not found')
        return workspace

    def workspace_resource_counts(owner_id: str, workspace_id: str) -> dict:
        projects = runtime.get('base_project_store')
        workforce = runtime.get('agent_workforce')
        file_count = 0 if projects is not None else None
        agent_count = 0 if workforce is not None else None
        agent_counts_available = workforce is not None
        for link in store.linked_projects(owner_id, workspace_id):
            try:
                project = projects.get(link['resource_id']) if projects is not None else None
            except Exception:
                file_count = None
                project = None
            if project is not None and file_count is not None:
                file_count += len(project.get('files') or [])
            if workforce is not None:
                try:
                    agent_count += len(workforce.project_team(link['resource_id']))
                except Exception:
                    agent_counts_available = False
                    agent_count = None
        return {'linked_file_count': file_count,
                'linked_agent_count': agent_count if agent_counts_available else None}

    def enrich_workspace_counts(owner_id: str, rows: list[dict]) -> list[dict]:
        return [{**row, **workspace_resource_counts(owner_id, row['id'])} for row in rows]

    def workspace_document(owner_id: str, workspace_id: str):
        workspace = owned(owner_id, workspace_id)
        projects = runtime.get('base_project_store')
        linked = []
        if projects is not None:
            for item in store.linked_projects(owner_id, workspace_id):
                project = projects.get(item['resource_id'])
                if project is not None:
                    linked.append({'project': project, 'linked_at': item['created_at']})
        workspace['linked_project_count'] = len(linked)
        workspace.update(workspace_resource_counts(owner_id, workspace_id))
        return {'workspace': workspace, 'projects': linked}

    @router.get('')
    def list_workspaces(q: str = Query(default='', max_length=120),
                        workspace_type: str = Query(default='all', pattern='^(all|personal|business|development|research|creative|learning|other)$'),
                        status: str = Query(default='active', pattern='^(all|active|archived)$'),
                        sort: str = Query(default='recent', pattern='^(recent|name|opened|attention)$'),
                        pa_device: str | None = Cookie(default=None), pa_token: str | None = Cookie(default=None)):
        owner_id = authenticate(pa_device, pa_token)
        rows = enrich_workspace_counts(owner_id,
            store.list(owner_id, query=q, workspace_type=workspace_type, status=status, sort=sort))
        return {'workspaces': rows, 'counts': {
            'all': len(store.list(owner_id, status='active')),
            'pinned': sum(item['is_pinned'] for item in store.list(owner_id, status='active')),
            'active': len(store.list(owner_id, status='active')),
            'archived': len(store.list(owner_id, status='archived')),
            'types': {kind: len(store.list(owner_id, workspace_type=kind, status='active'))
                      for kind in ('personal','business','development','research')},
        }}

    @router.get('/projects')
    def list_linkable_projects(pa_device: str | None = Cookie(default=None),
                               pa_token: str | None = Cookie(default=None)):
        authenticate(pa_device, pa_token)
        projects = runtime.get('base_project_store')
        if projects is None:
            return {'projects': []}
        rows = projects.list(query='', status='all', sort='recent')
        return {'projects': [{key: item.get(key) for key in ('id', 'name', 'description', 'goal', 'status')}
                             for item in rows]}

    @router.get('/resources/knowledge')
    def list_linkable_knowledge(q: str = Query(default='', max_length=120),
                                pa_device: str | None = Cookie(default=None),
                                pa_token: str | None = Cookie(default=None)):
        authenticate(pa_device, pa_token)
        if not hasattr(registry, 'authorize') or not registry.authorize(pa_device, 'knowledge:read'):
            raise HTTPException(403, 'This device cannot access Knowledge')
        knowledge = runtime.get('knowledge')
        if knowledge is None:
            raise HTTPException(503, 'Canonical Knowledge service is unavailable')
        allowed_classes = {'owner', 'trusted-devices'}
        if hasattr(registry, 'authorize') and registry.authorize(pa_device, 'knowledge:private'):
            allowed_classes.add('private')
        documents = knowledge.list(q, limit=100, access_classes=allowed_classes)
        return {'documents': [{key: item.get(key) for key in
                               ('id', 'title', 'filename', 'media_type', 'source', 'access_class', 'updated_at')}
                              for item in documents if item.get('current', True)]}

    @router.post('', status_code=201)
    def create_workspace(body: WorkspaceCreateBody,
                         pa_device: str | None = Cookie(default=None), pa_token: str | None = Cookie(default=None)):
        owner_id = authenticate(pa_device, pa_token, write=True)
        try:
            return {'workspace': store.create(owner_id, **body.model_dump())}
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc

    @router.post('/reference-demo', status_code=201)
    def create_reference_demo(pa_device: str | None = Cookie(default=None), pa_token: str | None = Cookie(default=None)):
        owner_id = authenticate(pa_device, pa_token, write=True)
        return {'workspace': store.create_reference_fixture(owner_id), 'notice': 'Illustrative reference demo; not a real organization or customer record.'}

    @router.get('/{workspace_id}')
    def get_workspace(workspace_id: str,
                      pa_device: str | None = Cookie(default=None), pa_token: str | None = Cookie(default=None)):
        owner_id = authenticate(pa_device, pa_token)
        return workspace_document(owner_id, workspace_id)

    @router.patch('/{workspace_id}')
    def update_workspace(workspace_id: str, body: WorkspaceUpdateBody,
                         pa_device: str | None = Cookie(default=None), pa_token: str | None = Cookie(default=None)):
        owner_id = authenticate(pa_device, pa_token, write=True)
        try:
            value = store.update(owner_id, workspace_id, body.model_dump(exclude_unset=True))
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        if value is None:
            raise HTTPException(404, 'Workspace not found')
        return {'workspace': value}

    @router.post('/{workspace_id}/open')
    def open_workspace(workspace_id: str,
                       pa_device: str | None = Cookie(default=None), pa_token: str | None = Cookie(default=None)):
        owner_id = authenticate(pa_device, pa_token, write=True)
        value = store.touch_opened(owner_id, workspace_id)
        if value is None:
            raise HTTPException(404, 'Workspace not found or archived')
        return workspace_document(owner_id, workspace_id)

    @router.post('/{workspace_id}/resources', status_code=201)
    def link_workspace_resource(workspace_id: str, body: WorkspaceResourceBody,
                                pa_device: str | None = Cookie(default=None), pa_token: str | None = Cookie(default=None)):
        owner_id = authenticate(pa_device, pa_token, write=True)
        owned(owner_id, workspace_id)
        projects = runtime.get('base_project_store')
        if body.resource_type == 'project':
            project = projects.get(body.resource_id) if projects is not None else None
            if project is None:
                raise HTTPException(404, 'Canonical Project not found')
        else:
            if not hasattr(registry, 'authorize') or not registry.authorize(pa_device, 'knowledge:read'):
                raise HTTPException(403, 'This device cannot access Knowledge')
            knowledge = runtime.get('knowledge')
            document = knowledge.detail(body.resource_id, include_history=False) if knowledge is not None else None
            allowed_classes = {'owner', 'trusted-devices'}
            if hasattr(registry, 'authorize') and registry.authorize(pa_device, 'knowledge:private'):
                allowed_classes.add('private')
            if (not document or not document.get('current', True)
                    or document.get('access_class') not in allowed_classes):
                raise HTTPException(404, 'Accessible current Knowledge document not found')
        try:
            store.link_resource(owner_id, workspace_id, body.resource_type, body.resource_id)
        except LookupError as exc:
            raise HTTPException(404, 'Workspace not found') from exc
        return workspace_document(owner_id, workspace_id)

    @router.delete('/{workspace_id}/resources/projects/{project_id}')
    def unlink_workspace_project(workspace_id: str, project_id: str,
                                 pa_device: str | None = Cookie(default=None), pa_token: str | None = Cookie(default=None)):
        owner_id = authenticate(pa_device, pa_token, write=True)
        owned(owner_id, workspace_id)
        store.unlink_project(owner_id, workspace_id, project_id)
        return workspace_document(owner_id, workspace_id)

    @router.delete('/{workspace_id}/resources/knowledge/{document_id}')
    def unlink_workspace_knowledge(workspace_id: str, document_id: str,
                                   pa_device: str | None = Cookie(default=None), pa_token: str | None = Cookie(default=None)):
        owner_id = authenticate(pa_device, pa_token, write=True)
        owned(owner_id, workspace_id)
        if not hasattr(registry, 'authorize') or not registry.authorize(pa_device, 'knowledge:read'):
            raise HTTPException(403, 'This device cannot access Knowledge')
        store.unlink_resource(owner_id, workspace_id, 'knowledge', document_id)
        return workspace_document(owner_id, workspace_id)

    @router.get('/{workspace_id}/studio/views')
    def list_studio_views(workspace_id: str,
                          pa_device: str | None = Cookie(default=None), pa_token: str | None = Cookie(default=None)):
        owner_id = authenticate(pa_device, pa_token)
        owned(owner_id, workspace_id)
        return {'views': store.list_studio_views(owner_id, workspace_id)}

    @router.put('/{workspace_id}/studio/views')
    def save_studio_view(workspace_id: str, body: StudioViewBody,
                         pa_device: str | None = Cookie(default=None), pa_token: str | None = Cookie(default=None)):
        owner_id = authenticate(pa_device, pa_token, write=True)
        try:
            view = store.save_studio_view(owner_id, workspace_id, name=body.name, layout=body.layout)
        except LookupError as exc:
            raise HTTPException(404, 'Workspace not found') from exc
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        return {'view': view}

    return router
