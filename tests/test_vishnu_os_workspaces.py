"""Regression tests for the first Vishnu OS Workspace/Studio foundation."""
from __future__ import annotations

import base64
from io import BytesIO
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from PIL import Image

from core.sqlite import Migration, connect_sqlite, run_migrations
from projects.store import ProjectStore
from server import workspaces_os_api as os_api


@pytest.fixture
def store(tmp_path):
    return os_api.WorkspaceStore(tmp_path / 'workspaces.sqlite3')


def test_workspace_create_idempotency_persistence_and_template(store, tmp_path):
    payload = os_api.WorkspaceCreate(
        name='  Vishnu 3D Character  ',
        description=' Models and animation ',
        template_id='3d',
        request_id='retry-key-2026',
    )
    first = store.create('owner', payload)
    repeated = store.create('owner', payload)
    assert first['id'] == repeated['id']
    assert first['name'] == 'Vishnu 3D Character'
    assert first['description'] == 'Models and animation'
    assert first['template_id'] == '3d'
    assert first['enabled_modules'] == list(os_api.TEMPLATE_MODULES['3d'])
    assert first['linked_counts']['project'] == 0
    reopened = os_api.WorkspaceStore(tmp_path / 'workspaces.sqlite3')
    assert len(reopened.list('owner')) == 1
    assert reopened.get(first['id'], 'owner')['name'] == first['name']
    saved = reopened.patch(first['id'], 'owner', os_api.WorkspacePatch(enabled_modules=['projects', 'knowledge']))
    assert saved['enabled_modules'] == ['projects', 'knowledge']


def test_workspace_module_migration_preserves_existing_records(tmp_path):
    path = tmp_path / 'legacy-workspaces.sqlite3'
    con = connect_sqlite(path)
    try:
        run_migrations(con, component='vishnu_os_workspaces',
                       migrations=[Migration(1, 'owner workspaces, links and Studio views', os_api._migrate_v1)],
                       target_version=1)
        con.execute('''INSERT INTO os_workspaces
            (id,owner_id,name,description,template_id,request_id,created_at,updated_at)
            VALUES(?,?,?,?,?,?,?,?)''',
            ('legacy-workspace', 'owner', 'Legacy Research', 'old notes', 'research', None, '2026-01-01', '2026-01-01'))
        con.commit()
    finally:
        con.close()
    upgraded = os_api.WorkspaceStore(path).get('legacy-workspace', 'owner')
    assert upgraded['name'] == 'Legacy Research'
    assert upgraded['description'] == 'old notes'
    assert upgraded['enabled_modules'] == list(os_api.TEMPLATE_MODULES['research'])


def test_workspace_owner_boundaries_and_pin_archive(store):
    created = store.create('owner', os_api.WorkspaceCreate(name='Research'))
    assert len(store.list('another-owner')) == 0
    with pytest.raises(KeyError):
        store.get(created['id'], 'another-owner')
    updated = store.patch(
        created['id'], 'owner',
        os_api.WorkspacePatch(pinned=True, status='archived'),
    )
    assert updated['pinned'] is True
    assert updated['status'] == 'archived'
    assert store.list('owner')[0]['id'] == created['id']
    with pytest.raises(ValueError):
        store.patch(created['id'], 'owner', os_api.WorkspacePatch(name=' '))


def test_workspace_project_link_is_reference_and_duplicate_safe(store):
    created = store.create('owner', os_api.WorkspaceCreate(name='Development'))
    first = store.link(created['id'], 'owner', 'project', 'project-123')
    second = store.link(created['id'], 'owner', 'project', 'project-123')
    assert first['links'] == second['links']
    assert second['linked_counts']['project'] == 1
    unlinked = store.link(created['id'], 'owner', 'project', 'project-123', remove=True)
    assert unlinked['linked_counts']['project'] == 0


def test_studio_view_persists_references_and_rejects_unknown_panel(store):
    created = store.create('owner', os_api.WorkspaceCreate(name='Design'))
    saved = store.save_view(
        created['id'], 'owner',
        os_api.StudioViewBody(name='Default', layout={
            'mode': 'split',
            'split_ratio': 62,
            'panels': [{'kind': 'project', 'resource_id': 'existing-project'}],
        }),
    )
    assert saved['layout']['mode'] == 'split'
    assert saved['layout']['split_ratio'] == 62
    assert saved['layout']['panels'][0]['resource_id'] == 'existing-project'
    updated = store.save_view(
        created['id'], 'owner',
        os_api.StudioViewBody(name='Review', layout={'panels': []}),
        view_id=saved['id'],
    )
    assert updated['name'] == 'Review'
    assert store.views(created['id'], 'owner')[0]['id'] == saved['id']
    with pytest.raises(ValueError):
        store.save_view(
            created['id'], 'owner',
            os_api.StudioViewBody(name='Unsafe', layout={
                'panels': [{'kind': 'dangerous', 'resource_id': 'x'}],
            }),
        )
    with pytest.raises(ValueError):
        store.save_view(
            created['id'], 'owner',
            os_api.StudioViewBody(name='Bad mode', layout={'mode': 'freeform', 'panels': []}),
        )
    for invalid_ratio in (29, 71, True):
        with pytest.raises(ValueError):
            store.save_view(
                created['id'], 'owner',
                os_api.StudioViewBody(name='Bad ratio', layout={
                    'split_ratio': invalid_ratio, 'panels': [],
                }),
            )
    with pytest.raises(ValueError):
        store.save_view(
            created['id'], 'owner',
            os_api.StudioViewBody(name='Too many', layout={
                'panels': [{'kind': 'note'}] * 33,
            }),
        )


def test_router_needs_trusted_active_authorized_device(monkeypatch, store):
    class FakeProjectStore:
        def get(self, project_id):
            if project_id != 'project-1':
                return None
            return {
                'id': 'project-1', 'name': 'Patient CRM', 'description': 'Verified Project',
                'status': 'active', 'tasks': [],
                'files': [{'id': 'file-1', 'title': 'Implementation plan.md', 'kind': 'text/markdown', 'path': 'private/path'}],
            }

    class FakeRegistry:
        active = True
        allowed = True

        def is_active(self, device_id):
            return self.active

        def authorize(self, device_id, permission):
            return self.allowed and permission == 'ai:chat'

    registry = FakeRegistry()
    app = FastAPI()
    app.include_router(os_api.workspaces_os_router({
        'device_registry': registry,
        'project_store': FakeProjectStore(),
    }, store))
    client = TestClient(app)

    monkeypatch.setattr(os_api, 'current_trusted_request', lambda: None)
    assert client.get('/iphone/api/os/workspaces').status_code == 401

    monkeypatch.setattr(
        os_api, 'current_trusted_request',
        lambda: SimpleNamespace(device_id='device-1'),
    )
    registry.active = False
    assert client.get('/iphone/api/os/workspaces').status_code == 401
    registry.active = True
    registry.allowed = False
    assert client.get('/iphone/api/os/workspaces').status_code == 403
    registry.allowed = True
    created = client.post('/iphone/api/os/workspaces', json={
        'name': 'Product Development', 'template_id': 'product', 'enabled_modules': ['studio', 'projects']
    })
    assert created.status_code == 201, created.text
    ident = created.json()['workspace']['id']
    assert created.json()['workspace']['enabled_modules'] == ['studio', 'projects']
    image = BytesIO()
    Image.new('RGB', (2, 2), color='navy').save(image, format='PNG')
    cover = client.put(f'/iphone/api/os/workspaces/{ident}/cover', json={
        'media_type': 'image/png', 'data_base64': base64.b64encode(image.getvalue()).decode('ascii')
    })
    assert cover.status_code == 200, cover.text
    assert cover.json()['workspace']['cover'] == '.png'
    cover_response = client.get(f'/iphone/api/os/workspaces/{ident}/cover')
    assert cover_response.status_code == 200
    assert cover_response.headers['content-type'] == 'image/png'
    assert cover_response.content == image.getvalue()
    assert client.put(f'/iphone/api/os/workspaces/{ident}/cover', json={
        'media_type': 'image/png', 'data_base64': base64.b64encode(b'<svg></svg>').decode('ascii')
    }).status_code == 415
    too_large = base64.b64encode(b'x' * (2 * 1024 * 1024 + 1)).decode('ascii')
    assert client.put(f'/iphone/api/os/workspaces/{ident}/cover', json={
        'media_type': 'image/png', 'data_base64': too_large
    }).status_code == 413
    monkeypatch.setattr(os_api, 'current_trusted_request', lambda: None)
    assert client.get(f'/iphone/api/os/workspaces/{ident}/cover').status_code == 401
    monkeypatch.setattr(os_api, 'current_trusted_request', lambda: SimpleNamespace(device_id='device-1'))
    removed = client.delete(f'/iphone/api/os/workspaces/{ident}/cover')
    assert removed.status_code == 200
    assert removed.json()['workspace']['cover'] == ''
    assert client.get(f'/iphone/api/os/workspaces/{ident}/cover').status_code == 404
    assert client.get('/iphone/api/os/workspaces').json()['workspaces'][0]['id'] == ident
    assert client.get(f'/iphone/api/os/workspaces/{ident}/summary').json()['projects'] == []
    assert client.post(f'/iphone/api/os/workspaces/{ident}/links', json={
        'kind': 'project', 'resource_id': 'project-1'
    }).status_code == 200
    listed = client.get('/iphone/api/os/workspaces').json()['workspaces'][0]
    assert listed['searchable_projects'] == [{
        'id': 'project-1', 'name': 'Patient CRM', 'description': 'Verified Project', 'goal': ''
    }]
    linked_project = client.get(f'/iphone/api/os/workspaces/{ident}/summary').json()['projects'][0]
    assert linked_project['files'] == [{
        'id': 'file-1', 'title': 'Implementation plan.md', 'kind': 'text/markdown',
        'media_type': '',
    }]
    assert client.post(f'/iphone/api/os/workspaces/{ident}/links', json={
        'kind': 'file', 'resource_id': 'unverified-file'
    }).status_code == 404
    assert client.get('/iphone/api/os/workspaces/unknown').status_code == 404


def test_os_workspace_knowledge_links_enforce_scopes_and_reference_canonical_records(monkeypatch, store):
    class FakeKnowledge:
        docs = {
            'doc-owner': {'id':'doc-owner','title':'Architecture','filename':'architecture.md','media_type':'text/markdown',
                          'source':'owner-upload','access_class':'owner','current':True,'updated_at':'now','content':'canonical body'},
            'doc-private': {'id':'doc-private','title':'Private','filename':'private.md','media_type':'text/markdown',
                            'source':'owner-upload','access_class':'private','current':True,'updated_at':'now'},
            'doc-old': {'id':'doc-old','title':'Old version','filename':'old.md','media_type':'text/markdown',
                        'source':'owner-upload','access_class':'owner','current':False,'updated_at':'now'},
        }

        def list(self, query, limit, *, access_classes):
            return [doc for doc in self.docs.values() if doc['access_class'] in access_classes
                    and doc['current'] and query.casefold() in doc['title'].casefold()][:limit]

        def detail(self, document_id, *, include_history=False):
            return self.docs.get(document_id)

        def current_version(self, document_id, *, include_history=False):
            document=self.docs.get(document_id)
            if document and not document['current']:
                return self.docs.get(document.get('superseded_by_id'))
            return document

    class KnowledgeRegistry:
        read = True
        private = False

        def is_active(self, device_id):
            return device_id == 'device-1'

        def authorize(self, device_id, scope):
            return device_id == 'device-1' and (scope == 'ai:chat' or
                   scope == 'knowledge:read' and self.read or
                   scope == 'knowledge:private' and self.private)

    registry=KnowledgeRegistry()
    app=FastAPI()
    app.include_router(os_api.workspaces_os_router({'device_registry':registry,'knowledge':FakeKnowledge()},store))
    client=TestClient(app)
    monkeypatch.setattr(os_api,'current_trusted_request',lambda:SimpleNamespace(device_id='device-1'))
    created=client.post('/iphone/api/os/workspaces',json={'name':'Knowledge project'})
    workspace_id=created.json()['workspace']['id']

    picker=client.get('/iphone/api/os/workspaces/resources/knowledge?q=arch')
    assert picker.status_code==200
    assert [row['id'] for row in picker.json()['documents']]==['doc-owner']
    assert 'content' not in picker.json()['documents'][0]
    assert client.post(f'/iphone/api/os/workspaces/{workspace_id}/links',json={
        'kind':'knowledge','resource_id':'doc-private'
    }).status_code==404
    linked=client.post(f'/iphone/api/os/workspaces/{workspace_id}/links',json={
        'kind':'knowledge','resource_id':'doc-owner'
    })
    assert linked.status_code==200,linked.text
    documents=client.get(f'/iphone/api/os/workspaces/{workspace_id}/knowledge').json()['documents']
    assert [row['id'] for row in documents]==['doc-owner']
    assert 'content' not in documents[0]
    FakeKnowledge.docs['doc-owner']['current']=False
    FakeKnowledge.docs['doc-owner']['superseded_by_id']='doc-owner-v2'
    FakeKnowledge.docs['doc-owner-v2']={**FakeKnowledge.docs['doc-owner'],'id':'doc-owner-v2',
        'title':'Architecture revised','current':True,'superseded_by_id':None}
    documents=client.get(f'/iphone/api/os/workspaces/{workspace_id}/knowledge').json()['documents']
    assert documents[0]['id']=='doc-owner-v2'
    assert documents[0]['link_id']=='doc-owner','the stable Workspace link must retain its original resource ID for unlinking'
    assert documents[0]['title']=='Architecture revised'

    registry.private=True
    assert client.post(f'/iphone/api/os/workspaces/{workspace_id}/links',json={
        'kind':'knowledge','resource_id':'doc-private'
    }).status_code==200
    assert {row['id'] for row in client.get(f'/iphone/api/os/workspaces/{workspace_id}/knowledge').json()['documents']}=={'doc-owner-v2','doc-private'}
    registry.private=False
    assert [row['id'] for row in client.get(f'/iphone/api/os/workspaces/{workspace_id}/knowledge').json()['documents']]==['doc-owner-v2']

    registry.read=False
    assert client.get(f'/iphone/api/os/workspaces/{workspace_id}/knowledge').status_code==403
    assert client.get(f'/iphone/api/os/workspaces/{workspace_id}/summary').status_code==200
    registry.read=True
    unlinked=client.delete(f'/iphone/api/os/workspaces/{workspace_id}/links/knowledge/doc-owner')
    assert unlinked.status_code==200
    assert client.get(f'/iphone/api/os/workspaces/{workspace_id}/knowledge').json()['documents']==[]
    assert client.delete(f'/iphone/api/os/workspaces/{workspace_id}/links/knowledge/doc-private').status_code==200
    assert FakeKnowledge.docs['doc-owner']['content']=='canonical body'


def test_os_workspace_activity_contains_only_canonical_events_from_linked_projects(monkeypatch, store, tmp_path):
    class Registry:
        def is_active(self, device_id):
            return device_id == 'device-1'

        def authorize(self, device_id, scope):
            return device_id == 'device-1' and scope == 'ai:chat'

    projects=ProjectStore(tmp_path/'projects.sqlite3')
    linked=projects.create(name='Linked Project')
    unrelated=projects.create(name='Unrelated Project')
    app=FastAPI()
    app.include_router(os_api.workspaces_os_router({'device_registry':Registry(),'project_store':projects},store))
    client=TestClient(app)
    monkeypatch.setattr(os_api,'current_trusted_request',lambda:SimpleNamespace(device_id='device-1'))
    workspace=client.post('/iphone/api/os/workspaces',json={'name':'Scoped Activity'}).json()['workspace']
    workspace_id=workspace['id']
    assert client.post(f'/iphone/api/os/workspaces/{workspace_id}/links',json={
        'kind':'project','resource_id':linked['id']
    }).status_code==200
    feed=client.get(f'/iphone/api/os/workspaces/{workspace_id}/activity?limit=20')
    assert feed.status_code==200,feed.text
    rows=feed.json()['activities']
    assert rows and {row['project_id'] for row in rows}=={linked['id']}
    assert {row['project_name'] for row in rows}=={'Linked Project'}
    assert unrelated['id'] not in {row['project_id'] for row in rows}
    assert client.get(f'/iphone/api/os/workspaces/{workspace_id}/activity?limit=201').status_code==422


def test_command_center_recents_are_allowlisted_owner_scoped_and_persistent(monkeypatch, store, tmp_path):
    class Registry:
        def is_active(self, device_id):
            return device_id=='device-1'

        def authorize(self, device_id, scope):
            return device_id=='device-1' and scope=='ai:chat'

    app=FastAPI()
    app.include_router(os_api.workspaces_os_router({'device_registry':Registry()},store))
    client=TestClient(app)
    monkeypatch.setattr(os_api,'current_trusted_request',lambda:SimpleNamespace(device_id='device-1'))
    workspace=store.create('owner',os_api.WorkspaceCreate(name='Recent Workspace'))
    foreign=store.create('another-owner',os_api.WorkspaceCreate(name='Foreign Workspace'))
    endpoint='/iphone/api/os/workspaces/commands/recent'
    assert client.get(endpoint).json()['commands']==[]
    assert client.post(endpoint,json={'command_id':'workspace','target_id':foreign['id']}).status_code==404
    assert client.post(endpoint,json={'command_id':'run-arbitrary-code'}).status_code==422
    assert client.post(endpoint,json={'command_id':'home','target_id':'unexpected'}).status_code==422
    saved=client.post(endpoint,json={'command_id':'workspace','target_id':workspace['id']})
    assert saved.status_code==200,saved.text
    assert saved.json()['commands'][0]['workspace_name']=='Recent Workspace'
    assert client.post(endpoint,json={'command_id':'home'}).status_code==200
    reopened=os_api.WorkspaceStore(tmp_path/'workspaces.sqlite3')
    assert {item['command_id'] for item in reopened.command_recents('owner')}=={'workspace','home'}
    monkeypatch.setattr(os_api,'current_trusted_request',lambda:None)
    assert client.get(endpoint).status_code==401


def test_workspace_file_links_are_scoped_to_linked_projects_and_never_copy_content(monkeypatch, store, tmp_path):
    class Registry:
        def is_active(self, device_id):
            return device_id=='device-1'

        def authorize(self, device_id, scope):
            return device_id=='device-1' and scope=='ai:chat'

    projects=ProjectStore(tmp_path/'projects.sqlite3')
    project=projects.create(name='File source')
    project=projects.add_upload(project['id'],title='brief.md',media_type='text/markdown',content=b'Canonical file body')
    projects.add_task(project['id'],title='Review implementation',description='Task details stay in the canonical Project')
    file_id=project['files'][0]['id']
    app=FastAPI()
    app.include_router(os_api.workspaces_os_router({'device_registry':Registry(),'project_store':projects},store))
    client=TestClient(app)
    monkeypatch.setattr(os_api,'current_trusted_request',lambda:SimpleNamespace(device_id='device-1'))
    workspace=client.post('/iphone/api/os/workspaces',json={'name':'File workspace'}).json()['workspace']
    workspace_id=workspace['id']
    file_link={'kind':'file','resource_id':file_id}
    assert client.post(f'/iphone/api/os/workspaces/{workspace_id}/links',json=file_link).status_code==404
    assert client.post(f'/iphone/api/os/workspaces/{workspace_id}/links',json={
        'kind':'project','resource_id':project['id']
    }).status_code==200
    linked=client.post(f'/iphone/api/os/workspaces/{workspace_id}/links',json=file_link)
    assert linked.status_code==200,linked.text
    rows=client.get(f'/iphone/api/os/workspaces/{workspace_id}/files').json()['files']
    assert len(rows)==1 and rows[0]['directly_linked'] is True
    assert rows[0]['project_id']==project['id'] and 'content' not in rows[0] and 'url' not in rows[0]
    studio_project=client.get(f'/iphone/api/os/workspaces/{workspace_id}/summary').json()['projects'][0]
    assert studio_project['tasks'][0]['title']=='Review implementation'
    assert 'description' not in studio_project['tasks'][0]
    assert studio_project['files'][0]['title']=='brief.md'
    assert studio_project['files'][0]['media_type']=='text/markdown'
    assert 'content' not in studio_project['files'][0]
    assert client.delete(f'/iphone/api/os/workspaces/{workspace_id}/links/project/{project["id"]}').status_code==409
    assert client.delete(f'/iphone/api/os/workspaces/{workspace_id}/links/file/{file_id}').status_code==200
    assert projects.file_blob(project['id'],file_id)['content']==b'Canonical file body'
    assert client.delete(f'/iphone/api/os/workspaces/{workspace_id}/links/project/{project["id"]}').status_code==200
    assert client.get(f'/iphone/api/os/workspaces/{workspace_id}/files').json()['files']==[]
