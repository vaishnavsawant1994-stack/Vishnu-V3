import sqlite3
from types import SimpleNamespace

from fastapi import FastAPI
from fastapi.testclient import TestClient
from starlette.middleware.base import BaseHTTPMiddleware

from knowledge.governance import KnowledgeAuthority
from knowledge.store import KnowledgeStore
from data_plane.runtime import get_data_plane
from security.request_context import TrustedRequestContext, reset_trusted_request, set_trusted_request
from server.connector_api import connector_router


SENTINEL = 'STAGE8_CONNECTOR_KNOWLEDGE_AUTHORITY_SENTINEL'


class Devices:
    def __init__(self, scopes):
        self.scopes = set(scopes)

    def authenticate(self, device_id, token):
        return device_id == 'device-1' and token == 'token-1'

    def authorize(self, device_id, scope):
        return device_id == 'device-1' and scope in self.scopes


class TrustedContextMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request, call_next):
        token = set_trusted_request(TrustedRequestContext('device-1', 'session-1'))
        try:
            return await call_next(request)
        finally:
            reset_trusted_request(token)


class Drive:
    def __init__(self):
        self.events = []
        self.read_count = 0

    def audit(self, event_type, **kwargs):
        self.events.append((event_type, kwargs))

    def read_file(self, file_id, **ctx):
        self.read_count += 1
        return {
            'filename': 'stage8-connector-authority.txt',
            'content': SENTINEL.encode(),
            'media_type': 'text/plain',
            'provenance': {
                'connector_id': 'drive',
                'provider': 'google',
                'provider_file_id': str(file_id),
                'version': '1',
                'modified_time': '2026-09-19T00:00:00Z',
                'checksum': 'fixture-checksum',
                'source_reference': 'https://drive.invalid/file-1',
            },
        }


class Sheets:
    def __init__(self):
        self.events = []
        self.ranges = []

    def audit(self, event_type, **kwargs):
        self.events.append((event_type, kwargs))

    def read_values(self, spreadsheet_id, a1_range, **ctx):
        self.ranges.append((spreadsheet_id, a1_range))
        return {'values': [['Header', SENTINEL]], 'range': a1_range, 'bounds': {}, 'retrieval_time': 1, 'value_mode': 'formatted'}


def make_client(base, scopes):
    store = KnowledgeStore(base / 'knowledge.sqlite3', base / 'objects')
    knowledge = KnowledgeAuthority(store)
    drive = Drive()
    runtime = {
        'device_registry': Devices(scopes),
        'integrations': SimpleNamespace(list=lambda: []),
        'oauth': None,
        'oauth_providers': {},
        'integration_adapters': {'drive': drive},
        'knowledge': knowledge,
        'executor': SimpleNamespace(
            approvals=SimpleNamespace(current_security_epoch=lambda: 0)
        ),
    }
    app = FastAPI()
    app.state.runtime = runtime
    app.add_middleware(TrustedContextMiddleware)
    app.include_router(connector_router(runtime))
    client = TestClient(app)
    client.cookies.set('pa_device', 'device-1')
    client.cookies.set('pa_token', 'token-1')
    return client, knowledge, drive, store


def durable_counts(store):
    with sqlite3.connect(store.path) as con:
        return {
            'sources': con.execute('SELECT COUNT(*) FROM knowledge_sources').fetchone()[0],
            'source_documents': con.execute('SELECT COUNT(*) FROM knowledge_source_documents').fetchone()[0],
            'sync_requests': con.execute('SELECT COUNT(*) FROM knowledge_sync_requests').fetchone()[0],
            'documents': con.execute('SELECT COUNT(*) FROM knowledge_documents').fetchone()[0],
            'chunks': con.execute('SELECT COUNT(*) FROM knowledge_chunks').fetchone()[0],
        }


def test_stage8_connector_knowledge_requires_knowledge_write_not_device_admin(tmp_path):
    client, knowledge, drive, store = make_client(
        tmp_path / 'blocked',
        {'device:admin'},
    )

    response = client.post(
        '/iphone/api/connectors/drive/files/file-1/knowledge',
        json={'approved': True},
    )

    assert response.status_code == 403
    assert 'knowledge:write' in response.json()['detail']
    assert drive.read_count == 0
    assert drive.events == []
    assert knowledge.sources() == []
    assert knowledge.list() == []
    assert knowledge.search(SENTINEL) == []
    assert durable_counts(store) == {
        'sources': 0,
        'source_documents': 0,
        'sync_requests': 0,
        'documents': 0,
        'chunks': 0,
    }
    assert list(store.object_dir.iterdir()) == []


def test_stage8_connector_knowledge_authorized_positive_control(tmp_path):
    client, knowledge, drive, store = make_client(
        tmp_path / 'allowed',
        {'device:admin', 'knowledge:write'},
    )
    runtime = client.app.state.runtime
    runtime['settings'] = SimpleNamespace(data_dir=tmp_path / 'allowed' / 'runtime')
    data_plane = get_data_plane(runtime)
    data_plane.update_settings(default_policy='sync_everywhere')

    response = client.post(
        '/iphone/api/connectors/drive/files/file-1/knowledge',
        json={'approved': True},
    )

    assert response.status_code == 200
    document = response.json()
    assert drive.read_count == 1
    assert knowledge.detail(document['id']) is not None
    governed = data_plane.item(f"knowledge:{document['id']}")
    assert governed['storage_policy'] == 'sync_everywhere'
    assert governed['primary_device_id'] == 'device-1'
    assert SENTINEL not in str(governed['metadata'])
    evidence = knowledge.source_evidence(document['id'])
    assert evidence and evidence[0]['source_type'] == 'google-drive'
    assert knowledge.search(SENTINEL)
    counts = durable_counts(store)
    assert counts['sources'] == 1
    assert counts['source_documents'] == 1
    assert counts['documents'] == 1
    assert counts['chunks'] >= 1
    assert [event for event, _ in drive.events] == [
        'knowledge.ingestion.requested',
        'knowledge.ingestion.completed',
    ]
    assert SENTINEL not in repr(drive.events)


def test_stage8_connector_private_knowledge_requires_private_capability(tmp_path):
    client, knowledge, drive, store = make_client(
        tmp_path / 'private-blocked',
        {'knowledge:write'},
    )

    response = client.post(
        '/iphone/api/connectors/drive/files/private-file/knowledge',
        json={'approved': True, 'access_class': 'private'},
    )

    assert response.status_code == 403
    assert 'knowledge:private' in response.json()['detail']
    assert drive.read_count == 0
    assert drive.events == []
    assert knowledge.sources() == []
    assert knowledge.list() == []
    assert knowledge.search(SENTINEL) == []
    assert durable_counts(store) == {
        'sources': 0,
        'source_documents': 0,
        'sync_requests': 0,
        'documents': 0,
        'chunks': 0,
    }
    assert list(store.object_dir.iterdir()) == []


def test_stage8_connector_private_knowledge_authorized_positive_control(tmp_path):
    client, knowledge, drive, store = make_client(
        tmp_path / 'private-allowed',
        {'knowledge:write', 'knowledge:private'},
    )

    response = client.post(
        '/iphone/api/connectors/drive/files/private-file/knowledge',
        json={'approved': True, 'access_class': 'private'},
    )

    assert response.status_code == 200
    document = response.json()
    assert document['access_class'] == 'private'
    assert drive.read_count == 1
    assert knowledge.detail(document['id'])['access_class'] == 'private'
    counts = durable_counts(store)
    assert counts['sources'] == 1
    assert counts['source_documents'] == 1
    assert counts['documents'] == 1
    assert counts['chunks'] >= 1


def test_stage8_drive_source_sync_requires_confirmation_and_adds_version(tmp_path):
    client, knowledge, drive, store = make_client(
        tmp_path / 'drive-sync', {'knowledge:write'},
    )
    imported = client.post('/iphone/api/connectors/drive/files/file-1/knowledge', json={'approved': True})
    assert imported.status_code == 200
    source_id = imported.json()['metadata']['knowledge_source_id']
    collection = knowledge.create_collection('Provider sources')
    knowledge.update(imported.json()['id'], title='Curated Drive title', metadata={
        **imported.json()['metadata'], 'collection_id':collection['id'], 'available_to_vishnu':False, 'tags':['reviewed'],
    })

    rejected = client.post(f'/iphone/api/connectors/knowledge/sources/{source_id}/sync', json={})
    assert rejected.status_code == 409
    assert drive.read_count == 1

    refreshed = client.post(f'/iphone/api/connectors/knowledge/sources/{source_id}/sync', json={'approved': True})
    assert refreshed.status_code == 200, refreshed.text
    assert drive.read_count == 2
    assert len(knowledge.sources()) == 1
    latest = knowledge.latest_source_document(source_id)
    assert latest['id'] == refreshed.json()['id']
    assert latest['metadata']['knowledge_source_id'] == source_id
    assert latest['title'] == 'Curated Drive title'
    assert latest['metadata']['collection_id'] == collection['id']
    assert latest['metadata']['available_to_vishnu'] is False
    assert latest['metadata']['tags'] == ['reviewed']
    assert durable_counts(store)['sources'] == 1


def test_stage8_drive_source_sync_rechecks_knowledge_write_scope(tmp_path):
    client, knowledge, drive, _ = make_client(tmp_path / 'drive-sync-denied', {'device:admin'})
    imported = knowledge.ingest(filename='source.txt', data=SENTINEL.encode(), media_type='text/plain', source='google-drive:file-1')
    source_id = imported['metadata']['knowledge_source_id']
    response = client.post(f'/iphone/api/connectors/knowledge/sources/{source_id}/sync', json={'approved':True})
    assert response.status_code == 403
    assert drive.read_count == 0


def test_stage8_private_drive_source_sync_rechecks_private_scope(tmp_path):
    client, _, drive, _ = make_client(
        tmp_path / 'private-sync-denied', {'knowledge:write','knowledge:private'},
    )
    imported = client.post('/iphone/api/connectors/drive/files/private-file/knowledge', json={'approved':True,'access_class':'private'})
    assert imported.status_code == 200
    source_id = imported.json()['metadata']['knowledge_source_id']
    client.app.state.runtime['device_registry'].scopes.remove('knowledge:private')
    response = client.post(f'/iphone/api/connectors/knowledge/sources/{source_id}/sync', json={'approved':True})
    assert response.status_code == 403
    assert drive.read_count == 1


def test_stage8_never_store_drive_source_is_not_refreshed(tmp_path):
    client, knowledge, drive, _ = make_client(tmp_path / 'never-store-sync', {'knowledge:write'})
    imported = knowledge.ingest(filename='source.txt', data=SENTINEL.encode(), media_type='text/plain', source='google-drive:file-1')
    knowledge.update(imported['id'], metadata={**imported['metadata'], 'sensitivity':'never_store'})
    source_id = imported['metadata']['knowledge_source_id']
    response = client.post(f'/iphone/api/connectors/knowledge/sources/{source_id}/sync', json={'approved':True})
    assert response.status_code == 409
    assert drive.read_count == 0


def test_stage8_sheet_source_sync_keeps_spreadsheet_and_range_scope(tmp_path):
    store = KnowledgeStore(tmp_path / 'sheets-sync' / 'knowledge.sqlite3', tmp_path / 'sheets-sync' / 'objects')
    knowledge = KnowledgeAuthority(store)
    sheets = Sheets()
    runtime = {
        'device_registry': Devices({'knowledge:write'}),
        'integrations': SimpleNamespace(list=lambda: []),
        'oauth': None,
        'oauth_providers': {},
        'integration_adapters': {'sheets': sheets},
        'knowledge': knowledge,
        'executor': SimpleNamespace(approvals=SimpleNamespace(current_security_epoch=lambda: 0)),
    }
    app = FastAPI(); app.add_middleware(TrustedContextMiddleware); app.include_router(connector_router(runtime))
    sheets_client = TestClient(app); sheets_client.cookies.set('pa_device','device-1'); sheets_client.cookies.set('pa_token','token-1')
    imported = sheets_client.post('/iphone/api/connectors/sheets/sheet-1/knowledge', json={'approved':True,'range':'Data!A1:B2'})
    assert imported.status_code == 200, imported.text
    source_id = imported.json()['metadata']['knowledge_source_id']
    refreshed = sheets_client.post(f'/iphone/api/connectors/knowledge/sources/{source_id}/sync', json={'approved':True})
    assert refreshed.status_code == 200, refreshed.text
    assert sheets.ranges == [('sheet-1','Data!A1:B2'), ('sheet-1','Data!A1:B2')]
    assert knowledge.latest_source_document(source_id)['id'] == refreshed.json()['id']
    assert durable_counts(store)['sources'] == 1
