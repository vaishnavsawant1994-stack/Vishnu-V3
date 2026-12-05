from __future__ import annotations

from typing import Annotated, Literal

from fastapi import APIRouter, Cookie, HTTPException, Query, Response

from pydantic import BaseModel, ConfigDict, Field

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
    resource_type: str = Field(pattern='^(project|knowledge|agent)$')
    resource_id: str = Field(min_length=1, max_length=100)


class WorkspaceBackupProfile(BaseModel):
    model_config = ConfigDict(extra='forbid')
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default='', max_length=4000)
    workspace_type: str = Field(default='personal', pattern='^(personal|business|development|research|creative|learning|other)$')
    is_pinned: bool = False


class WorkspaceBackupReferences(BaseModel):
    model_config = ConfigDict(extra='forbid')
    projects: list[Annotated[str, Field(min_length=1, max_length=100)]] = Field(default_factory=list, max_length=500)
    knowledge: list[Annotated[str, Field(min_length=1, max_length=100)]] = Field(default_factory=list, max_length=500)
    agents: list[Annotated[str, Field(min_length=1, max_length=100)]] = Field(default_factory=list, max_length=500)


class WorkspaceBackupView(BaseModel):
    model_config = ConfigDict(extra='forbid')
    name: str = Field(min_length=1, max_length=80)
    layout: dict


class WorkspaceBackupBody(BaseModel):
    model_config = ConfigDict(extra='forbid')
    format: Literal['vishnu.workspace-backup']
    version: Literal[1]
    profile: WorkspaceBackupProfile
    references: WorkspaceBackupReferences
    studio_views: list[WorkspaceBackupView] = Field(default_factory=list, max_length=100)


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
        if workforce is not None:
            for link in store.linked_resources(owner_id, workspace_id, 'agent'):
                try:
                    workforce.detail(link['resource_id'])
                    agent_count += 1
                except KeyError:
                    continue
                except Exception:
                    agent_counts_available = False
                    agent_count = None
                    break
        for link in store.linked_projects(owner_id, workspace_id):
            try:
                project = projects.get(link['resource_id']) if projects is not None else None
            except Exception:
                file_count = None
                project = None
            if project is not None and file_count is not None:
                file_count += sum(1 for item in project.get('files') or [] if not item.get('trashed_at'))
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

    def enrich_workspace_search(owner_id: str, rows: list[dict], device_id: str) -> list[dict]:
        projects = runtime.get('base_project_store')
        knowledge = runtime.get('knowledge')
        workforce = runtime.get('agent_workforce')
        can_read_knowledge = bool(
            knowledge is not None and hasattr(registry, 'authorize')
            and registry.authorize(device_id, 'knowledge:read')
        )
        allowed_classes = {'owner', 'trusted-devices'}
        if can_read_knowledge and registry.authorize(device_id, 'knowledge:private'):
            allowed_classes.add('private')
        enriched = []
        for row in rows:
            searchable_projects = []
            if projects is not None:
                for link in store.linked_projects(owner_id, row['id']):
                    try:
                        project = projects.get(link['resource_id'])
                    except Exception:
                        project = None
                    if project and project.get('status') != 'archived':
                        searchable_projects.append({key: str(project.get(key) or '')[:1000]
                                                    for key in ('name', 'description', 'goal')})
            searchable_knowledge = []
            if can_read_knowledge:
                for link in store.linked_resources(owner_id, row['id'], 'knowledge'):
                    try:
                        current_version = getattr(knowledge, 'current_version', None)
                        document = (current_version(link['resource_id'], include_history=False)
                                    if callable(current_version)
                                    else knowledge.detail(link['resource_id'], include_history=False))
                    except Exception:
                        document = None
                    if document and document.get('current', True) and document.get('access_class') in allowed_classes:
                        searchable_knowledge.append({key: str(document.get(key) or '')[:1000]
                                                      for key in ('title', 'filename')})
            searchable_agents = []
            if workforce is not None:
                for link in store.linked_resources(owner_id, row['id'], 'agent'):
                    try:
                        agent = workforce.detail(link['resource_id'])
                    except Exception:
                        continue
                    searchable_agents.append({key: str(agent.get(key) or '')[:1000]
                                              for key in ('name', 'role', 'description')})
            enriched.append({**row, 'searchable_projects': searchable_projects,
                             'searchable_knowledge': searchable_knowledge,
                             'searchable_agents': searchable_agents})
        return enriched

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

    def canonical_reference_exists(device_id: str, resource_type: str, resource_id: str) -> bool:
        if resource_type == 'project':
            projects = runtime.get('base_project_store')
            try:
                return bool(projects is not None and projects.get(resource_id) is not None)
            except Exception:
                return False
        if resource_type == 'knowledge':
            if not hasattr(registry, 'authorize') or not registry.authorize(device_id, 'knowledge:read'):
                return False
            knowledge = runtime.get('knowledge')
            if knowledge is None:
                return False
            try:
                current_version = getattr(knowledge, 'current_version', None)
                document = (current_version(resource_id, include_history=False)
                            if callable(current_version)
                            else knowledge.detail(resource_id, include_history=False))
            except Exception:
                return False
            allowed = {'owner', 'trusted-devices'}
            if registry.authorize(device_id, 'knowledge:private'):
                allowed.add('private')
            return bool(document and document.get('current', True) and document.get('access_class') in allowed)
        workforce = runtime.get('agent_workforce')
        if workforce is None:
            return False
        try:
            workforce.detail(resource_id)
            return True
        except Exception:
            return False

    @router.get('')
    def list_workspaces(q: str = Query(default='', max_length=120),
                        workspace_type: str = Query(default='all', pattern='^(all|personal|business|development|research|creative|learning|other)$'),
                        status: str = Query(default='active', pattern='^(all|active|archived)$'),
                        sort: str = Query(default='recent', pattern='^(recent|name|opened|attention)$'),
                        pa_device: str | None = Cookie(default=None), pa_token: str | None = Cookie(default=None)):
        owner_id = authenticate(pa_device, pa_token)
        rows = enrich_workspace_counts(owner_id,
            store.list(owner_id, query='', workspace_type=workspace_type, status=status, sort=sort))
        rows = enrich_workspace_search(owner_id, rows, pa_device)
        normalized_query = q.casefold().strip()
        if normalized_query:
            rows = [row for row in rows if normalized_query in ' '.join([
                row.get('name', ''), row.get('description', ''),
                *(value for project in row['searchable_projects']
                  for value in (project.get('name', ''), project.get('description', ''), project.get('goal', ''))),
                *(value for document in row['searchable_knowledge']
                  for value in (document.get('title', ''), document.get('filename', ''))),
                *(value for agent in row['searchable_agents']
                  for value in (agent.get('name', ''), agent.get('role', ''), agent.get('description', ''))),
            ]).casefold()]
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

    @router.get('/resources/agents')
    def list_linkable_agents(q: str = Query(default='', max_length=120),
                             pa_device: str | None = Cookie(default=None),
                             pa_token: str | None = Cookie(default=None)):
        authenticate(pa_device, pa_token)
        workforce = runtime.get('agent_workforce')
        if workforce is None:
            raise HTTPException(503, 'Canonical Agent Workforce service is unavailable')
        query = q.casefold().strip()
        rows = []
        for item in workforce.catalog():
            projected = {key: item.get(key) for key in
                         ('id', 'name', 'role', 'description', 'system_owned')}
            searchable = ' '.join(str(projected.get(key) or '') for key in ('name', 'role', 'description')).casefold()
            if projected.get('id') and (not query or query in searchable):
                rows.append(projected)
        return {'agents': rows[:100]}

    @router.get('/{workspace_id}/resources/agents')
    def list_workspace_agent_references(workspace_id: str,
                                       pa_device: str | None = Cookie(default=None),
                                       pa_token: str | None = Cookie(default=None)):
        owner_id = authenticate(pa_device, pa_token)
        owned(owner_id, workspace_id)
        workforce = runtime.get('agent_workforce')
        if workforce is None:
            raise HTTPException(503, 'Canonical Agent Workforce service is unavailable')
        rows = []
        for link in store.linked_resources(owner_id, workspace_id, 'agent'):
            try:
                item = workforce.detail(link['resource_id'])
            except KeyError:
                continue
            rows.append({key: item.get(key) for key in ('id', 'name', 'role', 'description', 'system_owned')})
        return {'agents': rows}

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

    @router.get('/{workspace_id}/backup')
    def export_workspace_backup(workspace_id: str, response: Response,
                                pa_device: str | None = Cookie(default=None), pa_token: str | None = Cookie(default=None)):
        owner_id = authenticate(pa_device, pa_token)
        workspace = owned(owner_id, workspace_id)
        response.headers['Cache-Control'] = 'no-store'
        return {
            'format': 'vishnu.workspace-backup',
            'version': 1,
            'profile': {key: workspace[key] for key in ('name', 'description', 'workspace_type', 'is_pinned')},
            'references': {kind + 's' if kind != 'knowledge' else 'knowledge':
                           [row['resource_id'] for row in store.linked_resources(owner_id, workspace_id, kind)]
                           for kind in ('project', 'knowledge', 'agent')},
            'studio_views': [{'name': view['name'], 'layout': view['layout']}
                             for view in store.list_studio_views(owner_id, workspace_id)],
        }

    @router.post('/backup/restore', status_code=201)
    def restore_workspace_backup(body: WorkspaceBackupBody,
                                 pa_device: str | None = Cookie(default=None), pa_token: str | None = Cookie(default=None)):
        owner_id = authenticate(pa_device, pa_token, write=True)
        references = body.references.model_dump()
        if any(not isinstance(resource_id, str) or not resource_id or len(resource_id) > 100
               for ids in references.values() for resource_id in ids):
            raise HTTPException(422, 'Backup resource references must be non-empty IDs of at most 100 characters')
        if len({(kind, resource_id) for kind, ids in references.items() for resource_id in ids}) != sum(map(len, references.values())):
            raise HTTPException(422, 'Backup contains duplicate resource references')
        if len({view.name for view in body.studio_views}) != len(body.studio_views):
            raise HTTPException(422, 'Backup contains duplicate Studio view names')
        if sum(len(str(view.layout)) for view in body.studio_views) > 500_000:
            raise HTTPException(422, 'Backup Studio layouts exceed the permitted size')

        profile = body.profile.model_dump()
        try:
            workspace = store.create(owner_id, name=profile['name'], description=profile['description'],
                                     workspace_type=profile['workspace_type'])
            if profile['is_pinned']:
                workspace = store.update(owner_id, workspace['id'], {'is_pinned': True})
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc

        restored, skipped = {key: [] for key in references}, []
        for key, ids in references.items():
            resource_type = {'projects': 'project', 'knowledge': 'knowledge', 'agents': 'agent'}[key]
            for resource_id in ids:
                if canonical_reference_exists(pa_device, resource_type, resource_id):
                    store.link_resource(owner_id, workspace['id'], resource_type, resource_id)
                    restored[key].append(resource_id)
                else:
                    skipped.append({'type': resource_type, 'id': resource_id, 'reason': 'missing_or_not_permitted'})

        restored_views, skipped_views = [], []
        for view in body.studio_views:
            try:
                store.save_studio_view(owner_id, workspace['id'], name=view.name, layout=view.layout)
                restored_views.append(view.name)
            except (LookupError, ValueError):
                skipped_views.append(view.name)
        return {'created_new_workspace': True, **workspace_document(owner_id, workspace['id']),
                'restored_references': restored, 'skipped_references': skipped,
                'restored_studio_views': restored_views, 'skipped_studio_views': skipped_views}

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
        elif body.resource_type == 'knowledge':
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
        else:
            workforce = runtime.get('agent_workforce')
            if workforce is None:
                raise HTTPException(503, 'Canonical Agent Workforce service is unavailable')
            try:
                workforce.detail(body.resource_id)
            except KeyError as exc:
                raise HTTPException(404, 'Canonical Agent not found') from exc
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

    @router.delete('/{workspace_id}/resources/agents/{agent_id}')
    def unlink_workspace_agent(workspace_id: str, agent_id: str,
                               pa_device: str | None = Cookie(default=None), pa_token: str | None = Cookie(default=None)):
        owner_id = authenticate(pa_device, pa_token, write=True)
        owned(owner_id, workspace_id)
        workforce = runtime.get('agent_workforce')
        if workforce is None:
            raise HTTPException(503, 'Canonical Agent Workforce service is unavailable')
        try:
            workforce.detail(agent_id)
        except KeyError as exc:
            raise HTTPException(404, 'Canonical Agent not found') from exc
        store.unlink_resource(owner_id, workspace_id, 'agent', agent_id)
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
