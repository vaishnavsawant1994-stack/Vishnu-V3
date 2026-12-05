import gc
from pathlib import Path
from tempfile import TemporaryDirectory

from fastapi import FastAPI
from fastapi.testclient import TestClient

from core.sqlite import Migration, connect_sqlite, run_migrations
from knowledge.store import KnowledgeStore
from projects.store import ProjectStore
from security.request_context import TrustedRequestContext, reset_trusted_request, set_trusted_request
from server.workspaces_api import workspaces_router
from workspaces.store import WORKSPACE_COMPONENT, WorkspaceStore, _resource_links, _schema


class Registry:
    def authenticate(self, device, token):
        return device in {'trusted-1', 'trusted-2'} and token == 'ok'

    def authorize(self, device, scope):
        return device == 'trusted-1' and scope == 'ai:chat'


class ContextMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope['type'] != 'http':
            return await self.app(scope, receive, send)
        cookies = dict(part.strip().split('=', 1) for part in scope.get('headers', [])
                       if part[0] == b'cookie' for part in part[1].decode().split(';') if '=' in part)
        token = None
        if cookies.get('pa_device') == 'trusted-1':
            token = set_trusted_request(TrustedRequestContext('trusted-1', 'session-1'))
        try:
            await self.app(scope, receive, send)
        finally:
            if token is not None:
                reset_trusted_request(token)


def make_client(path, project_store=None, knowledge_store=None, registry=None, workforce=None):
    app = FastAPI()
    app.add_middleware(ContextMiddleware)
    runtime={'device_registry': registry or Registry()}
    if project_store is not None:runtime['base_project_store']=project_store
    if knowledge_store is not None:runtime['knowledge']=knowledge_store
    if workforce is not None:runtime['agent_workforce']=workforce
    app.include_router(workspaces_router(runtime, WorkspaceStore(path)))
    client = TestClient(app)
    client.cookies.set('pa_device', 'trusted-1')
    client.cookies.set('pa_token', 'ok')
    return client


def test_workspace_records_are_durable_owner_scoped_and_separate_from_projects():
    with TemporaryDirectory() as directory:
        path = Path(directory) / 'workspaces.sqlite3'
        store = WorkspaceStore(path)
        workspace = store.create('owner-a', name='Vishnu Development', description='Product and AI work', workspace_type='development')
        assert workspace['status'] == 'active'
        assert workspace['is_demo'] is False
        assert store.get('owner-b', workspace['id']) is None
        reopened = WorkspaceStore(path)
        assert reopened.get('owner-a', workspace['id'])['name'] == 'Vishnu Development'
        assert reopened.list('owner-b') == []


def test_workspace_api_requires_trust_for_reads_and_fresh_trusted_context_for_writes():
    with TemporaryDirectory() as directory:
        client = make_client(Path(directory) / 'workspaces.sqlite3')
        anonymous = TestClient(client.app)
        assert anonymous.get('/iphone/api/workspaces').status_code == 401
        assert anonymous.get('/iphone/api/workspaces/missing/backup').status_code == 401
        created = client.post('/iphone/api/workspaces', json={
            'name': 'Personal workspace', 'description': 'A genuine persisted owner record', 'workspace_type': 'personal'})
        assert created.status_code == 201, created.text
        record = created.json()['workspace']
        assert record['name'] == 'Personal workspace'
        assert client.get('/iphone/api/workspaces').json()['counts']['all'] == 1
        assert client.post(f"/iphone/api/workspaces/{record['id']}/open").status_code == 200
        assert client.patch(f"/iphone/api/workspaces/{record['id']}", json={'is_pinned': True}).json()['workspace']['is_pinned']
        assert client.patch(f"/iphone/api/workspaces/{record['id']}", json={'status': 'archived'}).status_code == 200
        assert client.get('/iphone/api/workspaces').json()['workspaces'] == []
        assert client.get('/iphone/api/workspaces?status=archived').json()['workspaces'][0]['id'] == record['id']


def test_reference_fixture_is_explicit_idempotent_and_studio_saves_only_layout():
    with TemporaryDirectory() as directory:
        client = make_client(Path(directory) / 'workspaces.sqlite3')
        first = client.post('/iphone/api/workspaces/reference-demo')
        second = client.post('/iphone/api/workspaces/reference-demo')
        assert first.status_code == 201
        assert first.json()['workspace']['is_demo'] is True
        assert 'not a real organization' in first.json()['notice']
        assert first.json()['workspace']['id'] == second.json()['workspace']['id']
        workspace_id = first.json()['workspace']['id']
        saved = client.put(f'/iphone/api/workspaces/{workspace_id}/studio/views', json={
            'name': 'Default', 'layout': {'panels': [{'type':'project','resource_type': 'project', 'resource_id': 'canonical-id', 'x': 0, 'y': 0}]}})
        assert saved.status_code == 200, saved.text
        assert saved.json()['view']['layout']['panels'][0]['resource_id'] == 'canonical-id'
        assert client.get(f'/iphone/api/workspaces/{workspace_id}/studio/views').json()['views'][0]['name'] == 'Default'
        rejected=client.put(f'/iphone/api/workspaces/{workspace_id}/studio/views',json={
            'name':'Unsafe','layout':{'panels':[{'type':'project','resource_type':'project','resource_id':'canonical-id','content':'copied project content'}]}})
        assert rejected.status_code==422


def test_workspace_backup_restores_profile_canonical_references_and_studio_as_new_record():
    with TemporaryDirectory() as directory:
        projects = ProjectStore(Path(directory) / 'projects.sqlite3')
        project = projects.create(name='Canonical source', goal='Keep the source record intact')
        client = make_client(Path(directory) / 'workspaces.sqlite3', projects)
        original = client.post('/iphone/api/workspaces', json={
            'name': 'Portable Workspace', 'description': 'Keep my setup', 'workspace_type': 'research'}).json()['workspace']
        wid = original['id']
        client.patch(f'/iphone/api/workspaces/{wid}', json={'is_pinned': True})
        assert client.post(f'/iphone/api/workspaces/{wid}/resources', json={
            'resource_type': 'project', 'resource_id': project['id']}).status_code == 201
        layout = {'version': 1, 'mode': 'grid', 'split_ratio': 50, 'panels': [
            {'type': 'project', 'resource_type': 'project', 'resource_id': project['id'], 'x': 0, 'y': 0}]}
        assert client.put(f'/iphone/api/workspaces/{wid}/studio/views', json={
            'name': 'Research board', 'layout': layout}).status_code == 200

        backup_response = client.get(f'/iphone/api/workspaces/{wid}/backup')
        assert backup_response.status_code == 200
        assert backup_response.headers['cache-control'] == 'no-store'
        backup = backup_response.json()
        assert backup['format'] == 'vishnu.workspace-backup' and backup['version'] == 1
        assert backup['references'] == {'projects': [project['id']], 'knowledge': [], 'agents': []}
        assert 'owner_id' not in backup['profile'] and 'status' not in backup['profile']

        restored = client.post('/iphone/api/workspaces/backup/restore', json=backup)
        assert restored.status_code == 201, restored.text
        result = restored.json()
        assert result['created_new_workspace'] is True
        assert result['workspace']['id'] != wid
        assert result['workspace']['name'] == 'Portable Workspace'
        assert result['workspace']['is_pinned'] is True
        assert result['restored_references']['projects'] == [project['id']]
        assert result['skipped_references'] == []
        views = client.get(f"/iphone/api/workspaces/{result['workspace']['id']}/studio/views").json()['views']
        assert [(view['name'], view['layout']) for view in views] == [('Research board', layout)]
        assert projects.get(project['id'])['name'] == 'Canonical source'


def test_workspace_backup_restore_revalidates_missing_references_and_rejects_unknown_schema():
    with TemporaryDirectory() as directory:
        client = make_client(Path(directory) / 'workspaces.sqlite3')
        payload = {
            'format': 'vishnu.workspace-backup', 'version': 1,
            'profile': {'name': 'Restored', 'description': '', 'workspace_type': 'personal', 'is_pinned': False},
            'references': {'projects': ['missing-project'], 'knowledge': [], 'agents': []},
            'studio_views': [{'name': 'Invalid view', 'layout': {'panels': [{'type': 'unsafe'}]}}],
        }
        restored = client.post('/iphone/api/workspaces/backup/restore', json=payload)
        assert restored.status_code == 201, restored.text
        result = restored.json()
        assert result['skipped_references'] == [
            {'type': 'project', 'id': 'missing-project', 'reason': 'missing_or_not_permitted'}]
        assert result['restored_references']['projects'] == []
        assert result['skipped_studio_views'] == ['Invalid view']
        assert client.get('/iphone/api/workspaces').json()['counts']['all'] == 1
        payload['version'] = 2
        assert client.post('/iphone/api/workspaces/backup/restore', json=payload).status_code == 422
        payload['version'] = 1
        payload['profile']['owner_id'] = 'attacker'
        assert client.post('/iphone/api/workspaces/backup/restore', json=payload).status_code == 422


def test_workspace_backup_restore_skips_knowledge_outside_current_device_scope():
    class RestrictedRegistry(Registry):
        def authorize(self, device, scope):
            return device == 'trusted-1' and scope == 'ai:chat'

    class PrivateKnowledge:
        def detail(self, document_id, include_history=False):
            if document_id == 'private-doc':
                return {'id': document_id, 'current': True, 'access_class': 'private'}
            return None

    with TemporaryDirectory() as directory:
        client = make_client(Path(directory) / 'workspaces.sqlite3',
                             knowledge_store=PrivateKnowledge(), registry=RestrictedRegistry())
        payload = {
            'format': 'vishnu.workspace-backup', 'version': 1,
            'profile': {'name': 'Scoped restore', 'description': '', 'workspace_type': 'personal', 'is_pinned': False},
            'references': {'projects': [], 'knowledge': ['private-doc'], 'agents': []},
            'studio_views': [],
        }
        result = client.post('/iphone/api/workspaces/backup/restore', json=payload)
        assert result.status_code == 201, result.text
        assert result.json()['restored_references']['knowledge'] == []
        assert result.json()['skipped_references'] == [
            {'type': 'knowledge', 'id': 'private-doc', 'reason': 'missing_or_not_permitted'}]


def test_workspace_write_rejects_session_without_trusted_request_context():
    with TemporaryDirectory() as directory:
        app = FastAPI()
        app.include_router(workspaces_router({'device_registry': Registry()}, WorkspaceStore(Path(directory) / 'w.sqlite3')))
        client = TestClient(app)
        client.cookies.set('pa_device', 'trusted-1')
        client.cookies.set('pa_token', 'ok')
        assert client.post('/iphone/api/workspaces', json={'name': 'Blocked'}).status_code == 401


def test_workspace_can_link_a_real_canonical_project_without_copying_it():
    with TemporaryDirectory() as directory:
        projects=ProjectStore(Path(directory)/'projects.sqlite3')
        project=projects.create(name='Patient CRM implementation',goal='Implement the patient CRM')
        client=make_client(Path(directory)/'workspaces.sqlite3',projects)
        workspace=client.post('/iphone/api/workspaces',json={'name':'Healthcare','workspace_type':'business'}).json()['workspace']
        linked=client.post(f"/iphone/api/workspaces/{workspace['id']}/resources",json={'resource_type':'project','resource_id':project['id']})
        assert linked.status_code==201,linked.text
        searchable = client.get('/iphone/api/workspaces', params={'q': 'patient CRM'})
        assert searchable.status_code == 200, searchable.text
        assert searchable.json()['workspaces'][0]['id'] == workspace['id']
        assert searchable.json()['workspaces'][0]['searchable_projects'][0]['name'] == 'Patient CRM implementation'
        assert client.get('/iphone/api/workspaces', params={'q': 'missing project term'}).json()['workspaces'] == []
        document=linked.json()
        assert document['workspace']['linked_project_count']==1
        assert document['projects'][0]['project']['id']==project['id']
        assert projects.get(project['id'])['name']=='Patient CRM implementation'
        removed=client.delete(f"/iphone/api/workspaces/{workspace['id']}/resources/projects/{project['id']}")
        assert removed.status_code==200
        assert removed.json()['projects']==[]
        assert projects.get(project['id']) is not None
        gc.collect()


def test_workspace_project_picker_lists_only_safe_fields_from_the_canonical_store():
    with TemporaryDirectory() as directory:
        projects = ProjectStore(Path(directory) / 'projects.sqlite3')
        project = projects.create(name='Research workspace project', goal='Collect sources')
        client = make_client(Path(directory) / 'workspaces.sqlite3', projects)
        result = client.get('/iphone/api/workspaces/projects')
        assert result.status_code == 200, result.text
        assert result.json()['projects'] == [{
            'id': project['id'], 'name': 'Research workspace project',
            'description': project['description'], 'goal': 'Collect sources',
            'status': project['status'],
        }]
        anonymous = TestClient(client.app)
        assert anonymous.get('/iphone/api/workspaces/projects').status_code == 401
        gc.collect()


def test_workspace_api_rejects_linking_unknown_project():
    with TemporaryDirectory() as directory:
        projects=ProjectStore(Path(directory)/'projects.sqlite3')
        client=make_client(Path(directory)/'workspaces.sqlite3',projects)
        workspace=client.post('/iphone/api/workspaces',json={'name':'Research'}).json()['workspace']
        result=client.post(f"/iphone/api/workspaces/{workspace['id']}/resources",json={'resource_type':'project','resource_id':'missing'})
        assert result.status_code==404
        gc.collect()


def test_workspace_can_link_and_unlink_permitted_canonical_knowledge_without_copying_it():
    class KnowledgeRegistry(Registry):
        def authorize(self, device, scope):
            return device == 'trusted-1' and scope in {'ai:chat', 'knowledge:read'}

    with TemporaryDirectory() as directory:
        knowledge = KnowledgeStore(Path(directory) / 'knowledge.sqlite3', Path(directory) / 'objects')
        public = knowledge.ingest(filename='architecture.md', data=b'Canonical architecture notes', title='Architecture')
        private = knowledge.ingest(filename='private.md', data=b'Private notes', title='Private notes', access_class='private')
        client = make_client(Path(directory) / 'workspaces.sqlite3', knowledge_store=knowledge,
                             registry=KnowledgeRegistry())
        workspace = client.post('/iphone/api/workspaces', json={'name': 'Main Vishnu'}).json()['workspace']

        picker = client.get('/iphone/api/workspaces/resources/knowledge')
        assert picker.status_code == 200, picker.text
        assert [row['id'] for row in picker.json()['documents']] == [public['id']]
        assert 'chunks' not in picker.json()['documents'][0]

        linked = client.post(f"/iphone/api/workspaces/{workspace['id']}/resources",
                             json={'resource_type': 'knowledge', 'resource_id': public['id']})
        assert linked.status_code == 201, linked.text
        assert knowledge.detail(public['id'])['title'] == 'Architecture'
        searchable = client.get('/iphone/api/workspaces', params={'q': 'Architecture'})
        assert searchable.status_code == 200, searchable.text
        assert searchable.json()['workspaces'][0]['id'] == workspace['id']
        assert searchable.json()['workspaces'][0]['searchable_knowledge'] == [
            {'title': 'Architecture', 'filename': 'architecture.md'}]
        denied = client.post(f"/iphone/api/workspaces/{workspace['id']}/resources",
                             json={'resource_type': 'knowledge', 'resource_id': private['id']})
        assert denied.status_code == 404

        without_knowledge_scope = make_client(Path(directory) / 'workspaces.sqlite3', knowledge_store=knowledge)
        assert without_knowledge_scope.get('/iphone/api/workspaces/resources/knowledge').status_code == 403
        no_scope_list = without_knowledge_scope.get('/iphone/api/workspaces')
        assert no_scope_list.status_code == 200, no_scope_list.text
        assert no_scope_list.json()['workspaces'][0]['searchable_knowledge'] == []
        assert without_knowledge_scope.get('/iphone/api/workspaces', params={'q': 'Architecture'}).json()['workspaces'] == []
        assert without_knowledge_scope.post(f"/iphone/api/workspaces/{workspace['id']}/resources",
                                            json={'resource_type': 'knowledge', 'resource_id': public['id']}).status_code == 403

        unlinked = client.delete(f"/iphone/api/workspaces/{workspace['id']}/resources/knowledge/{public['id']}")
        assert unlinked.status_code == 200, unlinked.text
        assert knowledge.detail(public['id'])['title'] == 'Architecture'
        assert WorkspaceStore(Path(directory) / 'workspaces.sqlite3').linked_resources(
            'owner', workspace['id'], 'knowledge') == []
        gc.collect()


def test_workspace_can_link_and_unlink_canonical_agent_references_without_granting_access():
    class Workforce:
        def __init__(self):
            self.agent = {'id': 'agent-reference-1', 'name': 'Research Agent', 'role': 'research',
                          'description': 'Find and summarize sources.', 'system_owned': False,
                          'instructions': 'private agent instructions', 'tools': ['web_search']}

        def catalog(self):
            return [self.agent]

        def detail(self, agent_id):
            if agent_id != self.agent['id']:
                raise KeyError(agent_id)
            return self.agent

    with TemporaryDirectory() as directory:
        workforce = Workforce()
        path = Path(directory) / 'workspaces.sqlite3'
        client = make_client(path, workforce=workforce)
        workspace = client.post('/iphone/api/workspaces', json={'name': 'Research'}).json()['workspace']

        picker = client.get('/iphone/api/workspaces/resources/agents')
        assert picker.status_code == 200, picker.text
        assert picker.json()['agents'] == [{key: workforce.agent[key] for key in
                                            ('id', 'name', 'role', 'description', 'system_owned')}]
        linked = client.post(f"/iphone/api/workspaces/{workspace['id']}/resources",
                             json={'resource_type': 'agent', 'resource_id': workforce.agent['id']})
        assert linked.status_code == 201, linked.text
        references = client.get(f"/iphone/api/workspaces/{workspace['id']}/resources/agents")
        assert references.status_code == 200, references.text
        assert references.json()['agents'] == [{key: workforce.agent[key] for key in
                                                ('id', 'name', 'role', 'description', 'system_owned')}]
        assert 'instructions' not in references.json()['agents'][0]
        workspace_list = client.get('/iphone/api/workspaces', params={'q': 'Research Agent'})
        assert workspace_list.status_code == 200, workspace_list.text
        assert workspace_list.json()['workspaces'][0]['linked_agent_count'] == 1
        assert workspace_list.json()['workspaces'][0]['searchable_agents'] == [
            {'name': 'Research Agent', 'role': 'research', 'description': 'Find and summarize sources.'}]

        unlinked = client.delete(f"/iphone/api/workspaces/{workspace['id']}/resources/agents/{workforce.agent['id']}")
        assert unlinked.status_code == 200, unlinked.text
        assert client.get(f"/iphone/api/workspaces/{workspace['id']}/resources/agents").json()['agents'] == []
        assert workforce.detail(workforce.agent['id'])['id'] == workforce.agent['id']
        assert client.post(f"/iphone/api/workspaces/{workspace['id']}/resources",
                           json={'resource_type': 'agent', 'resource_id': 'missing'}).status_code == 404
        assert TestClient(client.app).get('/iphone/api/workspaces/resources/agents').status_code == 401
        gc.collect()


def test_workspace_agent_link_migration_preserves_existing_project_and_knowledge_references():
    with TemporaryDirectory() as directory:
        path = Path(directory) / 'workspaces.sqlite3'
        con = connect_sqlite(path)
        try:
            run_migrations(con, component=WORKSPACE_COMPONENT,
                           migrations=[Migration(1, 'owner-scoped-workspaces-and-studio-views', _schema),
                                       Migration(2, 'canonical-resource-links', _resource_links)],
                           target_version=2)
            with con:
                con.execute("INSERT INTO workspaces(id,owner_id,name,created_at,updated_at) VALUES('ws-1','owner','Existing','now','now')")
                con.execute("INSERT INTO workspace_resource_links(id,owner_id,workspace_id,resource_type,resource_id,created_at) VALUES('link-1','owner','ws-1','project','project-1','now')")
        finally:
            con.close()

        migrated = WorkspaceStore(path)
        assert migrated.linked_projects('owner', 'ws-1') == [{'resource_id': 'project-1', 'created_at': 'now'}]
        migrated.link_resource('owner', 'ws-1', 'knowledge', 'knowledge-1')
        assert [row['resource_id'] for row in migrated.linked_resources('owner', 'ws-1', 'knowledge')] == ['knowledge-1']
        migrated.link_resource('owner', 'ws-1', 'agent', 'agent-1')
        assert migrated.linked_projects('owner', 'ws-1') == [{'resource_id': 'project-1', 'created_at': 'now'}]
        assert [row['resource_id'] for row in migrated.linked_resources('owner', 'ws-1', 'agent')] == ['agent-1']


def test_workspace_library_counts_only_real_canonical_files_and_project_team_members():
    class Projects:
        def get(self, project_id):
            if project_id != 'project-1':
                return None
            return {'id': project_id, 'name': 'Vishnu', 'status': 'active', 'files': [{}, {}, {'trashed_at': '2026-11-16T00:00:00Z'}], 'tasks': []}

    class Workforce:
        def project_team(self, project_id):
            return [{'instance_id': 'agent-1'}, {'instance_id': 'agent-2'}] if project_id == 'project-1' else []

    with TemporaryDirectory() as directory:
        client = make_client(Path(directory) / 'workspaces.sqlite3', Projects(), workforce=Workforce())
        workspace = client.post('/iphone/api/workspaces', json={'name': 'Vishnu Development'}).json()['workspace']
        linked = client.post(f"/iphone/api/workspaces/{workspace['id']}/resources",
                             json={'resource_type': 'project', 'resource_id': 'project-1'})
        assert linked.status_code == 201, linked.text
        listed = client.get('/iphone/api/workspaces').json()['workspaces'][0]
        assert listed['linked_project_count'] == 1
        assert listed['linked_file_count'] == 2
        assert listed['linked_agent_count'] == 2
        detail = client.get(f"/iphone/api/workspaces/{workspace['id']}").json()['workspace']
        assert (detail['linked_project_count'], detail['linked_file_count'], detail['linked_agent_count']) == (1, 2, 2)


def test_workspace_library_stays_available_when_optional_count_sources_fail():
    class BrokenProjects:
        def get(self, project_id):
            raise RuntimeError('Project store temporarily unavailable')

    with TemporaryDirectory() as directory:
        path = Path(directory) / 'workspaces.sqlite3'
        client = make_client(path, project_store=BrokenProjects())
        workspace = client.post('/iphone/api/workspaces', json={'name': 'Local Workspace'}).json()['workspace']
        WorkspaceStore(path).link_project('owner', workspace['id'], 'project-1')
        result = client.get('/iphone/api/workspaces')
        assert result.status_code == 200, result.text
        row = result.json()['workspaces'][0]
        assert row['linked_project_count'] == 1
        assert row['linked_file_count'] is None
        assert row['linked_agent_count'] is None
