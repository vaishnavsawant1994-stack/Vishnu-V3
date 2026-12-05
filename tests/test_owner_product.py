from types import SimpleNamespace
import io
import json
import zipfile
import time
from pathlib import Path

import pytest

from fastapi import FastAPI
from fastapi.testclient import TestClient
from starlette.middleware.base import BaseHTTPMiddleware

from automation.engine import AutomationEngine
from core.preferences import Preferences
from devices.registry import DeviceRegistry
from knowledge.store import KnowledgeStore
from memory.second_brain import SecondBrain
from memory.second_brain import MemoryCandidate
from memory.store import MemoryStore
from qualification.program import P3QualificationProgram
from projects.store import ProjectStore
from server.owner_product import MemoryPreferencesBody, UiPreferencesBody, owner_product_router
from server.owner_product import stage_owner_data_deletion
from recovery.backup import BackupService
from recovery.disaster_recovery import DisasterRecoveryService, decrypt_recovery_key_file
from notifications.service import NotificationService
from security.request_context import TrustedRequestContext, set_trusted_request, reset_trusted_request
from security.owner_access import OwnerAccessStore
from data_plane.runtime import get_data_plane


class Executor:
    def __init__(self):
        self.cancelled = []

    def chat(self, prompt, cancel_event=None, **kwargs):
        return f'done:{prompt}'

    def cancel_active_turns(self, *, reason='emergency_stop'):
        self.cancelled.append(reason)
        return 1


class Models:
    def status(self):
        return {'state': 'configured', 'primary_provider': 'test'}


class Tools:
    emergency_stop = False
    computer_control_enabled = False

    def all(self):
        return []

    def set_emergency_stop(self, enabled):
        self.emergency_stop = bool(enabled)
        return self.emergency_stop

    def set_computer_control_enabled(self, enabled):
        if type(enabled) is not bool:
            raise ValueError('computer control state must be a boolean')
        self.computer_control_enabled = enabled
        return self.computer_control_enabled


class SessionStoreProbe:
    def __init__(self):
        self.revoked_devices = []

    def revoke_device(self, device_id):
        self.revoked_devices.append(device_id)
        return 1


class GatewayProbe:
    def __init__(self):
        self.disconnected = []

    def disconnect(self, device_id):
        self.disconnected.append(device_id)


def make_client(tmp_path, *, reauthenticated_at=None, direct_home=False):
    registry = DeviceRegistry(tmp_path / 'devices.sqlite3')
    device, token = registry.enroll('Owner iPhone', 'ios-pwa')
    registry.set_permissions(device['id'], registry.OWNER_SCOPES)
    memory = MemoryStore(tmp_path / 'memory.sqlite3')
    executor = Executor()
    automations = AutomationEngine(tmp_path / 'workflows.sqlite3', executor=executor)
    runtime = {
        'device_registry': registry,
        'memory': memory,
        'second_brain': SecondBrain(memory),
        'knowledge': KnowledgeStore(tmp_path / 'knowledge.sqlite3', tmp_path / 'objects'),
        'project_store': ProjectStore(tmp_path / 'projects.sqlite3'),
        'automations': automations,
        'executor': executor,
        'pwa_sessions': SessionStoreProbe(),
        'cloud_sessions': SessionStoreProbe(),
        'device_gateway': GatewayProbe(),
        'p3_qualification': P3QualificationProgram(tmp_path / 'qualification.sqlite3'),
        'models': Models(),
        'tools': Tools(),
        'integrations': SimpleNamespace(list=lambda: []),
        'future_intelligence': SimpleNamespace(status=lambda: {}),
        'model_evaluation': SimpleNamespace(latest=lambda: None),
        'preferences': Preferences(tmp_path / 'preferences.json'),
        'settings': SimpleNamespace(owner_google_email='', google_signin_client_id=''),
    }
    if direct_home:
        runtime.update({
            'direct_home_enabled': True,
            'direct_home_bind_host': '127.0.0.1',
            'direct_home_allow_insecure': True,
            'backups': BackupService(tmp_path),
        })
    runtime['notifications'] = NotificationService(tmp_path / 'notifications.sqlite3', registry, owner_preferences=runtime['preferences'], start_scheduler=False)
    app = FastAPI()
    fresh_at = time.time() if reauthenticated_at is None else reauthenticated_at
    class TrustedContextMiddleware(BaseHTTPMiddleware):
        async def dispatch(self, request, call_next):
            device_id = request.cookies.get('pa_device') or device['id']
            token = set_trusted_request(TrustedRequestContext(device_id, 'test-session', fresh_at))
            try:
                return await call_next(request)
            finally:
                reset_trusted_request(token)
    app.add_middleware(TrustedContextMiddleware)
    app.include_router(owner_product_router(runtime))
    client = TestClient(
        app,
        base_url='http://127.0.0.1' if direct_home else 'https://testserver',
        client=('127.0.0.1', 50000) if direct_home else ('testclient', 50000),
    )
    client.cookies.set('pa_device', device['id'])
    client.cookies.set('pa_token', token)
    return client, runtime, device


def test_owner_memory_lifecycle_and_audit(tmp_path):
    client, runtime, _ = make_client(tmp_path)
    created = client.post('/iphone/api/memory', json={
        'type': 'project',
        'subject': 'Aurora',
        'content': 'Aurora is active',
        'sensitivity': 'normal',
    })
    assert created.status_code == 200
    memory_id = created.json()['id']
    assert client.get('/iphone/api/memory/graph').json()['nodes'][0]['id'] == memory_id
    assert client.get('/iphone/api/memory/tree').json()['roots'][0]['id'] == memory_id
    corrected = client.patch(f'/iphone/api/memory/{memory_id}', json={'content': 'Aurora is paused'})
    assert corrected.status_code == 200
    assert corrected.json()['content'] == 'Aurora is paused'
    assert client.get('/iphone/api/memory/export').json()['memories'][0]['id'] == memory_id
    assert client.delete(f'/iphone/api/memory/{memory_id}').status_code == 409
    assert client.delete(f'/iphone/api/memory/{memory_id}?confirm=true').status_code == 200
    actions = [row['action'] for row in runtime['memory'].audit_entries('owner-product')]
    assert 'memory.created' in actions
    assert 'memory.corrected' in actions
    assert 'memory.removed' in actions


def test_new_knowledge_and_memory_items_use_policy_without_backfilling_existing_data(tmp_path):
    client, runtime, device = make_client(tmp_path)
    legacy_note = runtime['knowledge'].create_note(title='Legacy note', content='keep local history')
    legacy_document = runtime['knowledge'].ingest(
        filename='legacy.txt', data=b'legacy upload', media_type='text/plain',
    )
    legacy_memory_id = runtime['second_brain'].remember(MemoryCandidate(
        type='fact', subject='Legacy item', content='This exact memory predates policy registration',
        source='explicit-user', confidence=0.9, sensitivity='normal',
    ))

    runtime['settings'].data_dir = tmp_path / 'runtime'
    data_plane = get_data_plane(runtime)
    data_plane.update_settings(
        default_policy='device_only',
        entity_type_policies={'knowledge_document': 'sync_everywhere'},
    )

    note = client.post('/iphone/api/knowledge/notes', json={
        'title': 'Governed note', 'content': 'Do not copy note text into Data Plane metadata.',
    })
    assert note.status_code == 201, note.text
    note_item = data_plane.item(f"knowledge:{note.json()['id']}")
    assert note_item['storage_policy'] == 'sync_everywhere'
    assert 'Governed note' not in str(note_item['metadata'])
    assert 'Do not copy' not in str(note_item['metadata'])

    data_plane.update_settings(default_policy='device_only', entity_type_policies={})
    revised_note = client.put(f"/iphone/api/knowledge/notes/{note.json()['id']}", json={
        'title': 'Revised governed note', 'content': 'New version remains in canonical Knowledge storage.',
    })
    assert revised_note.status_code == 200, revised_note.text
    assert revised_note.json()['id'] != note.json()['id']
    assert data_plane.item(f"knowledge:{note.json()['id']}")['storage_policy'] == 'sync_everywhere'
    assert data_plane.item(f"knowledge:{revised_note.json()['id']}")['storage_policy'] == 'device_only'
    data_plane.update_settings(default_policy='sync_everywhere')

    private_note = client.post('/iphone/api/knowledge/notes', json={
        'title': 'Private note', 'content': 'private data', 'access_class': 'private',
    })
    assert private_note.status_code == 201, private_note.text
    private_item = data_plane.item(f"knowledge:{private_note.json()['id']}")
    assert private_item['storage_policy'] == 'device_only'
    assert not private_item['remote_access_allowed']

    upload = client.post('/iphone/api/knowledge', json={
        'filename': 'governed.txt', 'media_type': 'text/plain', 'text': 'new file bytes',
    })
    assert upload.status_code == 200, upload.text
    assert data_plane.item(f"knowledge:{upload.json()['id']}")['storage_policy'] == 'sync_everywhere'

    portable_source = KnowledgeStore(tmp_path / 'portable-source.sqlite3', tmp_path / 'portable-objects')
    portable_source.create_note(title='Portable import', content='Imported note body')
    archive = portable_source.export_portable_archive()
    imported = client.post('/iphone/api/knowledge/portable-import', content=archive,
                           headers={'Content-Type': 'application/zip'})
    assert imported.status_code == 200, imported.text
    imported_item = next(row for row in imported.json()['items'] if row['status'] == 'imported')
    assert data_plane.item(f"knowledge:{imported_item['id']}")['storage_policy'] == 'sync_everywhere'

    memory = client.post('/iphone/api/memory', json={
        'type': 'fact', 'subject': 'New normal item', 'content': 'normal content',
        'sensitivity': 'normal', 'source': 'explicit-user',
    })
    assert memory.status_code == 200, memory.text
    assert data_plane.item(f"memory:{memory.json()['id']}")['storage_policy'] == 'sync_everywhere'

    sensitive = client.post('/iphone/api/memory', json={
        'type': 'fact', 'subject': 'Sensitive item', 'content': 'sensitive private text',
        'sensitivity': 'sensitive', 'source': 'explicit-user',
    })
    assert sensitive.status_code == 200, sensitive.text
    sensitive_item = data_plane.item(f"memory:{sensitive.json()['id']}")
    assert sensitive_item['storage_policy'] == 'device_only'
    assert not sensitive_item['remote_access_allowed']
    assert 'Sensitive item' not in str(sensitive_item['metadata'])
    assert 'sensitive private text' not in str(sensitive_item['metadata'])

    legacy_upload = client.post('/iphone/api/knowledge', json={
        'filename': 'legacy.txt', 'media_type': 'text/plain', 'text': 'legacy upload',
    })
    assert legacy_upload.status_code == 200, legacy_upload.text
    assert legacy_upload.json()['id'] == legacy_document['id']
    with pytest.raises(KeyError):
        data_plane.item(f"knowledge:{legacy_document['id']}")
    with pytest.raises(KeyError):
        data_plane.item(f"knowledge:{legacy_note['id']}")
    with pytest.raises(KeyError):
        data_plane.item(f'memory:{legacy_memory_id}')


def test_knowledge_source_analysis_uses_configured_model_and_canonical_citations(tmp_path):
    client, runtime, _ = make_client(tmp_path)

    class AnalysisModels:
        def __init__(self): self.calls = []
        def chat(self, prompt, **kwargs):
            self.calls.append((prompt, kwargs))
            return 'Generated, unverified summary.'

    models = AnalysisModels()
    runtime['models'] = models
    first = runtime['knowledge'].ingest(
        filename='design.txt', title='Design source', data=b'Vishnu project architecture uses governed workspaces and bounded permissions.',
        media_type='text/plain', metadata={'available_to_vishnu':True},
    )
    second = runtime['knowledge'].ingest(
        filename='review.txt', title='Architecture review', data=b'Vishnu project architecture and governed workspaces support bounded permissions.',
        media_type='text/plain', metadata={'available_to_vishnu':True},
    )

    summary = client.post(f"/iphone/api/knowledge/{first['id']}/analysis", json={'mode':'summary'})
    points = client.post(f"/iphone/api/knowledge/{first['id']}/analysis", json={'mode':'points'})
    assert summary.status_code == points.status_code == 200
    assert summary.json()['content'] == 'Generated, unverified summary.'
    assert summary.json()['generated'] is True
    assert 'Vishnu project architecture' in models.calls[0][0]
    assert models.calls[0][1]['sensitivity'] == 'internal'
    assert models.calls[0][1]['temperature'] == .2

    citations = client.post(f"/iphone/api/knowledge/{first['id']}/analysis", json={'mode':'citations'})
    assert citations.status_code == 200 and citations.json()['generated'] is False
    assert citations.json()['citations']
    assert citations.json()['citations'][0]['source_id'] == first['id']
    related = client.post(f"/iphone/api/knowledge/{first['id']}/analysis", json={'mode':'related'})
    assert related.status_code == 200
    assert second['id'] in {row['source_id'] for row in related.json()['related']}
    assert len(models.calls) == 2


def test_knowledge_source_analysis_respects_availability_and_private_model_policy(tmp_path):
    client, runtime, _ = make_client(tmp_path)

    class AnalysisModels:
        def __init__(self): self.sensitivities = []
        def chat(self, prompt, **kwargs):
            self.sensitivities.append(kwargs['sensitivity'])
            return 'Private summary.'

    models = AnalysisModels(); runtime['models'] = models
    disabled = runtime['knowledge'].ingest(
        filename='disabled.txt', data=b'Do not analyze this until enabled.', media_type='text/plain',
        metadata={'available_to_vishnu':False},
    )
    denied = client.post(f"/iphone/api/knowledge/{disabled['id']}/analysis", json={'mode':'summary'})
    assert denied.status_code == 409
    assert models.sensitivities == []

    private = runtime['knowledge'].ingest(
        filename='private.txt', data=b'Private design details.', media_type='text/plain', access_class='private',
        metadata={'available_to_vishnu':True, 'sensitivity':'secret'},
    )
    result = client.post(f"/iphone/api/knowledge/{private['id']}/analysis", json={'mode':'summary'})
    assert result.status_code == 200
    assert models.sensitivities == ['sensitive']


def test_knowledge_source_reingest_requires_confirmation_and_preserves_metadata(tmp_path):
    client, runtime, _ = make_client(tmp_path)
    collection = runtime['knowledge'].create_collection('Saved collection')
    original = runtime['knowledge'].ingest(
        filename='stored.txt', title='Owner title', data=b'Rebuild source from retained content.',
        metadata={'collection_id':collection['id'],'tags':['kept'],'available_to_vishnu':False},
    )
    runtime['settings'].data_dir = tmp_path / 'runtime'
    data_plane = get_data_plane(runtime)
    data_plane.update_settings(default_policy='device_only')
    rejected = client.post(f"/iphone/api/knowledge/{original['id']}/reingest", json={})
    assert rejected.status_code == 409
    assert len(runtime['knowledge'].history(original['id'])) == 1

    response = client.post(f"/iphone/api/knowledge/{original['id']}/reingest", json={'approved':True})
    assert response.status_code == 200, response.text
    latest = response.json()
    assert latest['id'] != original['id']
    assert latest['lineage_id'] == original['lineage_id']
    assert latest['version'] == 2
    assert latest['title'] == 'Owner title'
    assert latest['metadata']['collection_id'] == collection['id']
    assert latest['metadata']['tags'] == ['kept']
    assert latest['metadata']['available_to_vishnu'] is False
    assert len(runtime['knowledge'].history(original['id'])) == 2
    assert data_plane.item(f"knowledge:{latest['id']}")['storage_policy'] == 'device_only'
    with pytest.raises(KeyError):
        data_plane.item(f"knowledge:{original['id']}")


def test_owner_memory_detail_returns_authorized_retrieval_history(tmp_path):
    client, runtime, _ = make_client(tmp_path)
    normal = client.post('/iphone/api/memory', json={
        'type': 'preference', 'subject': 'Writing', 'content': 'Use concise steps',
    })
    assert normal.status_code == 200
    normal_id = normal.json()['id']
    runtime['memory'].record_usage(normal_id, query='concise steps', score=0.83)

    detail = client.get(f'/iphone/api/memory/{normal_id}')
    assert detail.status_code == 200
    usage = detail.json()['usage_history']
    assert len(usage) == 1
    assert usage[0]['memory_id'] == normal_id
    assert usage[0]['query'] == 'concise steps'
    assert usage[0]['score'] == 0.83
    assert usage[0]['used_at']

    sensitive = client.post('/iphone/api/memory', json={
        'type': 'fact', 'subject': 'Private', 'content': 'Owner-only detail', 'sensitivity': 'sensitive',
    })
    assert sensitive.status_code == 200
    sensitive_id = sensitive.json()['id']
    runtime['memory'].record_usage(sensitive_id, query='private query', score=0.91)

    limited, token = runtime['device_registry'].enroll('Limited history reader', 'web')
    limited_client = TestClient(client.app, base_url='https://testserver')
    limited_client.cookies.set('pa_device', limited['id'])
    limited_client.cookies.set('pa_token', token)
    assert limited_client.get(f'/iphone/api/memory/{normal_id}').json()['usage_history'][0]['query'] == 'concise steps'
    assert limited_client.get(f'/iphone/api/memory/{sensitive_id}').status_code == 404

    unauthenticated = TestClient(client.app, base_url='https://testserver')
    assert unauthenticated.get(f'/iphone/api/memory/{normal_id}').status_code == 401


def test_owner_memory_preferences_removal_restore_and_context_gate(tmp_path):
    client, runtime, _ = make_client(tmp_path)
    created = client.post('/iphone/api/memory', json={
        'type': 'preference', 'subject': 'Writing', 'content': 'Use clear steps',
    })
    memory_id = created.json()['id']
    assert runtime['second_brain'].context('clear steps')
    assert client.get('/iphone/api/memory/preferences').json() == {
        'memory_enabled': True, 'review_before_saving': True,
    }
    assert client.patch('/iphone/api/memory/preferences', json={
        'memory_enabled': False, 'review_before_saving': False,
    }).json() == {'memory_enabled': False, 'review_before_saving': False}
    assert runtime['preferences'].get('memory_enabled') is False
    assert client.get('/iphone/api/memory/preferences').json()['memory_enabled'] is False
    assert client.get('/iphone/api/preferences').json()['privacy_memory_enabled'] is False
    assert runtime['second_brain'].context('clear steps') == []
    assert client.get('/iphone/api/memory?q=clear').json()['memories'][0]['id'] == memory_id

    assert client.delete(f'/iphone/api/memory/{memory_id}?confirm=true').status_code == 200
    assert client.get('/iphone/api/memory').json()['memories'] == []
    assert client.get('/iphone/api/memory/removed').json()['memories'][0]['id'] == memory_id
    restored = client.post(f'/iphone/api/memory/{memory_id}/restore')
    assert restored.status_code == 200
    assert client.get('/iphone/api/memory').json()['memories'][0]['id'] == memory_id
    assert client.delete(f'/iphone/api/memory/{memory_id}/permanent?confirm=true').status_code == 200
    assert client.get('/iphone/api/memory/removed').json()['memories'] == []


def test_memory_preferences_api_endpoints_keep_both_runtime_gates_in_sync(tmp_path):
    client, runtime, owner = make_client(tmp_path)
    routes = owner_product_router(runtime).routes
    def endpoint(path_suffix, method, *, exclude_path_part=None):
        return next(
            route.endpoint
            for route in routes
            if getattr(route, 'path', '').endswith(path_suffix)
            and (exclude_path_part is None or exclude_path_part not in route.path)
            and method in getattr(route, 'methods', set())
        )

    device_id = owner['id']
    token = client.cookies.get('pa_token')
    memory_read = endpoint('/memory/preferences', 'GET')
    memory_write = endpoint('/memory/preferences', 'PATCH')
    preferences_read = endpoint('/preferences', 'GET', exclude_path_part='/memory/')
    preferences_write = endpoint('/preferences', 'PUT', exclude_path_part='/memory/')

    saved = preferences_write(
        UiPreferencesBody(privacy_memory_enabled=False, privacy_review_before_saving=False),
        pa_device=device_id,
        pa_token=token,
    )
    assert saved['privacy_memory_enabled'] is False
    assert runtime['preferences'].get('memory_enabled') is False
    assert runtime['memory'].preferences() == {
        'memory_enabled': False,
        'review_before_saving': False,
    }
    assert preferences_read(pa_device=device_id, pa_token=token)['privacy_memory_enabled'] is False

    # The Memory screen can re-enable memory through the same authenticated
    # authority, and the general Privacy projection then reflects that choice.
    result = memory_read(pa_device=device_id, pa_token=token)
    assert result['memory_enabled'] is False
    updated = memory_write(
        MemoryPreferencesBody(memory_enabled=True, review_before_saving=True),
        pa_device=device_id,
        pa_token=token,
    )
    assert updated == {'memory_enabled': True, 'review_before_saving': True}
    assert runtime['preferences'].get('memory_enabled') is True
    assert runtime['memory'].preferences()['memory_enabled'] is True
    refreshed = preferences_read(pa_device=device_id, pa_token=token)
    assert refreshed['privacy_memory_enabled'] is True
    assert refreshed['privacy_review_before_saving'] is True


def test_project_memory_scope_is_validated_and_excluded_from_global_retrieval(tmp_path):
    client, runtime, _ = make_client(tmp_path)
    project = runtime['project_store'].create(name='Atlas')
    created = client.post('/iphone/api/memory', json={
        'type': 'decision', 'subject': 'Atlas decision',
        'content': 'Keep Atlas workspace scoped.', 'scope': 'project',
        'project_id': project['id'],
    })
    assert created.status_code == 200
    memory_id = created.json()['id']
    assert runtime['second_brain'].context('Keep Atlas workspace scoped.') == []
    assert runtime['second_brain'].context('Keep Atlas workspace scoped.', project_id=project['id'])
    assert client.patch(f'/iphone/api/memory/{memory_id}', json={
        'scope': 'project', 'project_id': 'not-authorized-or-missing',
    }).status_code == 404
    assert runtime['second_brain'].context('Keep Atlas workspace scoped.') == []
    assert client.patch(f'/iphone/api/memory/{memory_id}', json={'scope': 'personal'}).status_code == 200
    assert runtime['second_brain'].context('Keep Atlas workspace scoped.')


def test_owner_api_refuses_to_create_or_mark_durable_never_store_memory(tmp_path):
    client, runtime, _ = make_client(tmp_path)

    refused = client.post('/iphone/api/memory', json={
        'type': 'fact',
        'subject': 'Temporary secret',
        'content': 'Do not retain this',
        'sensitivity': 'never_store',
    })
    assert refused.status_code == 409
    assert runtime['memory'].graph()['nodes'] == []

    created = client.post('/iphone/api/memory', json={
        'type': 'fact', 'subject': 'Stored', 'content': 'Owner chose to retain this',
    })
    memory_id = created.json()['id']
    update = client.patch(
        f'/iphone/api/memory/{memory_id}', json={'sensitivity': 'never_store'}
    )
    assert update.status_code == 409
    assert runtime['memory'].get(memory_id)['sensitivity'] == 'normal'


def test_owner_knowledge_lifecycle_and_citations(tmp_path):
    client, runtime, _ = make_client(tmp_path)
    created = client.post('/iphone/api/knowledge', json={
        'filename': 'facts.txt',
        'text': 'The approved launch city is Berlin.',
        'source': 'owner:test-case',
    })
    assert created.status_code == 200
    document_id = created.json()['id']
    search = client.get('/iphone/api/knowledge/search?q=launch+city').json()['results'][0]
    assert search['citation']['document_id'] == document_id
    assert search['citation']['source'] == 'owner:test-case'
    assert client.patch(f'/iphone/api/knowledge/{document_id}', json={'title': 'Launch facts'}).json()['title'] == 'Launch facts'
    assert client.delete(f'/iphone/api/knowledge/{document_id}').status_code == 409
    assert client.delete(f'/iphone/api/knowledge/{document_id}?confirm=true').status_code == 200
    assert client.get(f'/iphone/api/knowledge/{document_id}').status_code == 404
    assert client.get('/iphone/api/knowledge?trash=true').json()['documents'][0]['id'] == document_id
    assert client.get(f'/iphone/api/knowledge/{document_id}?trash=true').status_code == 200
    assert client.post(f'/iphone/api/knowledge/{document_id}/restore').status_code == 200
    assert client.get(f'/iphone/api/knowledge/{document_id}').status_code == 200
    assert client.delete(f'/iphone/api/knowledge/{document_id}?confirm=true').status_code == 200
    assert client.delete(f'/iphone/api/knowledge/{document_id}/permanent?confirm=true').status_code == 200
    assert client.get(f'/iphone/api/knowledge/{document_id}?trash=true').status_code == 404


def test_owner_knowledge_collections_availability_and_unfetched_links(tmp_path):
    client, _, _ = make_client(tmp_path)
    collection = client.post('/iphone/api/knowledge/collections', json={
        'title': 'Personal AI project', 'description': 'Project reference files',
    })
    assert collection.status_code == 201, collection.text
    collection_id = collection.json()['id']
    document = client.post('/iphone/api/knowledge', json={
        'filename': 'brief.txt', 'title': 'Launch brief',
        'text': 'The launch brief includes the workspace review checklist.',
        'item_kind': 'note', 'collection_id': collection_id,
    })
    assert document.status_code == 200, document.text
    document_id = document.json()['id']
    source_metadata = {**document.json()['metadata'], 'description': 'Edited while keeping collection assignment'}
    metadata_update = client.patch(f'/iphone/api/knowledge/{document_id}', json={
        'metadata': source_metadata, 'collection_id': collection_id,
    })
    assert metadata_update.status_code == 200, metadata_update.text
    assert metadata_update.json()['metadata']['description'] == 'Edited while keeping collection assignment'
    assert metadata_update.json()['metadata']['collection_id'] == collection_id
    assert metadata_update.json()['metadata']['knowledge_kind'] == 'note'
    assert client.get('/iphone/api/knowledge/collections').json()['collections'][0]['item_count'] == 1
    assert client.get('/iphone/api/knowledge/search?q=workspace+review').json()['results']
    assert client.patch(f'/iphone/api/knowledge/{document_id}/availability', json={
        'available_to_vishnu': False,
    }).status_code == 200
    assert client.get('/iphone/api/knowledge/search?q=workspace+review').json()['results'] == []
    assert client.patch(f'/iphone/api/knowledge/{document_id}/availability', json={
        'available_to_vishnu': True,
    }).status_code == 200
    assert client.get('/iphone/api/knowledge/search?q=workspace+review').json()['results']

    link = client.post('/iphone/api/knowledge', json={
        'filename': 'saved-link.txt', 'title': 'Vishnu reference', 'item_kind': 'link',
        'link_url': 'https://example.com/reference',
    })
    assert link.status_code == 200, link.text
    assert link.json()['metadata']['link_status'] == 'saved_only'
    assert link.json()['metadata']['available_to_vishnu'] is False
    assert client.patch(f"/iphone/api/knowledge/{link.json()['id']}/availability", json={
        'available_to_vishnu': True,
    }).status_code == 409
    deleted = client.delete(f'/iphone/api/knowledge/collections/{collection_id}?confirm=true')
    assert deleted.json()['items_retained'] is True
    assert client.get(f'/iphone/api/knowledge/{document_id}').status_code == 200


def test_owner_markdown_note_editor_links_versions_and_portable_export(tmp_path):
    client, _, _ = make_client(tmp_path)
    target = client.post('/iphone/api/knowledge/notes', json={
        'title': 'Project Decisions', 'content': '# Approved\nLaunch on Friday.', 'tags': ['project', 'launch'],
    })
    assert target.status_code == 201, target.text
    target_id = target.json()['id']
    source = client.post('/iphone/api/knowledge/notes', json={
        'title': 'Meeting', 'content': 'See [[Project Decisions|the decision]] and [[Unwritten Note]].',
    })
    assert source.status_code == 201, source.text
    source_id = source.json()['id']
    assert client.get('/iphone/api/knowledge/notes?q=Meeting').json()['notes'][0]['content'].startswith('See')
    links = client.get(f'/iphone/api/knowledge/notes/{source_id}/links').json()
    assert links['outgoing'] == [{'id': target_id, 'title': 'Project Decisions', 'label': 'the decision'}]
    assert links['unresolved'] == [{'target': 'Unwritten Note', 'label': 'Unwritten Note'}]

    update = client.put(f'/iphone/api/knowledge/notes/{source_id}', json={
        'title': 'Meeting Notes', 'content': 'Updated [[Project Decisions]].', 'tags': ['meeting'],
    })
    assert update.status_code == 200, update.text
    assert update.json()['version'] == 2
    assert update.json()['content'] == 'Updated [[Project Decisions]].'
    archive = client.get('/iphone/api/knowledge/portable-export')
    assert archive.status_code == 200
    assert archive.headers['content-type'].startswith('application/zip')
    with zipfile.ZipFile(io.BytesIO(archive.content)) as bundle:
        assert 'manifest.json' in bundle.namelist()
        assert any(path.startswith(f'notes/{target_id}/') for path in bundle.namelist())
    assert client.delete(f'/iphone/api/knowledge/{target_id}?confirm=true').status_code == 200
    deleted = client.delete(f'/iphone/api/knowledge/{target_id}/permanent?confirm=true')
    assert deleted.status_code == 200
    restored = client.post('/iphone/api/knowledge/portable-import', content=archive.content, headers={'Content-Type': 'application/zip'})
    assert restored.status_code == 200, restored.text
    assert restored.json()['imported_count'] == 1
    assert {item['title'] for item in client.get('/iphone/api/knowledge/notes').json()['notes']} == {'Project Decisions', 'Meeting Notes'}


def test_note_endpoints_preserve_device_access_boundaries(tmp_path):
    client, runtime, _ = make_client(tmp_path)
    limited, limited_token = runtime['device_registry'].enroll('Read only browser', 'web')
    runtime['device_registry'].set_permissions(limited['id'], ['knowledge:read'])
    limited_client = client.__class__(client.app, base_url='https://testserver')
    limited_client.cookies.set('pa_device', limited['id'])
    limited_client.cookies.set('pa_token', limited_token)

    hidden = client.post('/iphone/api/knowledge/notes', json={
        'title': 'Private Note', 'content': 'owner only', 'access_class': 'private',
    }).json()
    assert limited_client.get('/iphone/api/knowledge/notes').json()['notes'] == []
    assert limited_client.get(f"/iphone/api/knowledge/notes/{hidden['id']}/links").status_code == 404
    assert client.delete(f"/iphone/api/knowledge/{hidden['id']}?confirm=true").status_code == 200
    assert limited_client.get('/iphone/api/knowledge?trash=true').json()['documents'] == []
    assert limited_client.get(f"/iphone/api/knowledge/{hidden['id']}?trash=true").status_code == 404
    assert limited_client.post(f"/iphone/api/knowledge/{hidden['id']}/restore").status_code == 403
    assert limited_client.post('/iphone/api/knowledge/notes', json={'title': 'Blocked'}).status_code == 403
    archive = client.get('/iphone/api/knowledge/portable-export')
    assert limited_client.post('/iphone/api/knowledge/portable-import', content=archive.content, headers={'Content-Type': 'application/zip'}).status_code == 403


def test_owner_can_manage_other_device_and_revocation_is_immediate(tmp_path):
    client, runtime, owner = make_client(tmp_path)
    other, other_token = runtime['device_registry'].enroll('Desktop browser', 'web')

    listed = client.get('/iphone/api/devices')
    assert listed.status_code == 200
    assert listed.json()['current_device_id'] == owner['id']
    assert {row['id'] for row in listed.json()['devices']} == {owner['id'], other['id']}
    assert set(listed.json()['available_permissions']) == runtime['device_registry'].AVAILABLE_OWNER_SCOPES

    scopes = client.patch(
        f"/iphone/api/devices/{other['id']}/permissions",
        json={'scopes': ['ai:chat', 'memory:read']},
    )
    assert scopes.status_code == 200
    assert scopes.json()['scopes'] == ['ai:chat', 'memory:read']
    revoked = client.post(f"/iphone/api/devices/{other['id']}/revoke", json={'confirm': True})
    assert revoked.status_code == 200
    assert runtime['device_registry'].authenticate(other['id'], other_token) is False
    assert runtime['pwa_sessions'].revoked_devices == [other['id']]
    assert runtime['cloud_sessions'].revoked_devices == [other['id']]
    assert runtime['device_gateway'].disconnected == [other['id']]
    assert revoked.json()['revoked_sessions'] == {'pwa_sessions': 1, 'cloud_sessions': 1}


def test_workflow_permission_revocation_cancels_device_bound_work(tmp_path):
    client, runtime, _ = make_client(tmp_path)
    other, _ = runtime['device_registry'].enroll('Workflow browser', 'web')
    runtime['device_registry'].set_permissions(other['id'], {'ai:chat', 'workflow:write'})

    cancelled = []
    runtime['automations'].cancel_device_runs = (
        lambda device_id, *, reason='device_revoked':
        cancelled.append((device_id, reason)) or 2
    )

    response = client.patch(
        f"/iphone/api/devices/{other['id']}/permissions",
        json={'scopes': ['ai:chat']},
    )

    assert response.status_code == 200
    assert response.json()['cancelled_turns'] == 0
    assert response.json()['cancelled_workflows'] == 2
    assert cancelled == [(other['id'], 'workflow_permission_revoked')]


def test_ui_preferences_are_scoped_to_the_trusted_device_and_persist(tmp_path):
    client, runtime, owner = make_client(tmp_path)

    defaults = client.get('/iphone/api/preferences')
    assert defaults.json() == {
        'continuous_voice': True,
        'voice_rate': 1.0,
        'quiet_hours': True,
        'privacy_memory_enabled': True,
        'privacy_review_before_saving': True,
        'privacy_allow_project_context_general': False,
        'privacy_save_conversations': True,
        'privacy_retention': 'until_deleted',
        'privacy_share_anonymous_usage_data': False,
        'profile_display_name': '',
        'appearance_theme': 'dark',
        'appearance_accent': 'blue',
        'appearance_density': 'comfortable',
        'appearance_motion': 'standard',
        'appearance_high_contrast': False,
        'appearance_text_size': 'default',
        'chat_enter_sends': True,
        'chat_keep_composer_visible': True,
        'chat_response_detail': 'detailed',
        'chat_response_style': 'clear_step_by_step',
        'chat_show_sources': True,
        'chat_show_timestamps': True,
        'chat_show_actions': True,
        'chat_message_spacing': 'comfortable',
        'chat_new_context': 'general',
        'chat_project_context_enabled': False,
        'locale_app_language': 'en',
        'locale_region': 'IN',
        'locale_time_zone': 'Asia/Kolkata',
        'locale_use_device_time_zone': False,
        'locale_date_format': 'day_month_year',
        'locale_time_format': '12h',
        'locale_week_start': 'monday',
        'locale_number_format': 'indian',
        'locale_temperature': 'celsius',
        'locale_measurement': 'metric',
        'pinned_sidebar_items': [],
    }
    updated = client.put('/iphone/api/preferences', json={
        'continuous_voice': False,
        'voice_rate': 1.15,
        'quiet_hours': False,
        'locale_region': 'US',
        'locale_time_zone': 'America/New_York',
        'locale_date_format': 'numeric',
        'locale_number_format': 'western',
        'pinned_sidebar_items': ['chat:conversation-1', 'project:project-1'],
    })
    assert updated.status_code == 200
    assert client.get('/iphone/api/preferences').json() == updated.json()
    assert 'ui.preferences' in runtime['device_registry'].metadata(owner['id'])
    assert client.get('/iphone/api/preferences').json()['locale_region'] == 'US'

    other, token = runtime['device_registry'].enroll('Other browser', 'web')
    other_client = TestClient(client.app, base_url='https://testserver')
    other_client.cookies.set('pa_device', other['id'])
    other_client.cookies.set('pa_token', token)
    assert other_client.get('/iphone/api/preferences').json()['continuous_voice'] is True
    assert other_client.get('/iphone/api/preferences').json()['privacy_memory_enabled'] is True


def test_profile_metadata_account_id_and_photo_use_authenticated_owner_services(tmp_path):
    client, runtime, _ = make_client(tmp_path)
    metadata = client.get('/iphone/api/profile/metadata')
    assert metadata.status_code == 200
    profile = metadata.json()
    assert profile['account_id_masked'].startswith('•••• ')
    assert 'account_id' not in profile
    copied = client.post('/iphone/api/profile/account-id/copy', json={})
    assert copied.status_code == 200
    assert copied.json()['account_id'].endswith(profile['account_id_masked'][-4:])
    assert client.get('/iphone/api/profile/metadata').json()['account_id_masked'] == profile['account_id_masked']

    # A valid 1×1 PNG keeps this endpoint test focused on the upload path.
    pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGBgAAAABQABpfZFQAAAAABJRU5ErkJggg=='
    uploaded = client.put('/iphone/api/profile/avatar', json={'media_type': 'image/png', 'data_base64': pixel})
    assert uploaded.status_code == 200
    assert client.get('/iphone/api/profile/metadata').json()['avatar_available'] is True
    avatar_response = client.get('/iphone/api/profile/avatar')
    assert avatar_response.status_code == 200, avatar_response.text
    assert avatar_response.headers['content-type'] == 'image/png'

    unauthorized = TestClient(client.app, base_url='https://testserver')
    assert unauthorized.get('/iphone/api/profile/metadata').status_code == 401
    assert unauthorized.post('/iphone/api/profile/account-id/copy', json={}).status_code == 401


def test_profile_update_persists_and_validates_names(tmp_path):
    client, runtime, _ = make_client(tmp_path)
    payload = {'first_name': 'Taylor', 'last_name': 'Rao', 'display_name': 'Tay'}
    assert client.put('/iphone/api/profile', json=payload).status_code == 200
    metadata = client.get('/iphone/api/profile/metadata').json()
    assert (metadata['first_name'], metadata['last_name'], metadata['display_name']) == ('Taylor', 'Rao', 'Tay')
    assert runtime['preferences'].get('preferred_name') == 'Tay'
    assert client.put('/iphone/api/profile', json={**payload, 'first_name': '  '}).status_code == 422
    unauthorized = TestClient(client.app, base_url='https://testserver')
    assert unauthorized.put('/iphone/api/profile', json=payload).status_code == 401


def test_notification_preferences_are_authenticated_validated_and_persistent(tmp_path):
    client, runtime, device = make_client(tmp_path)
    loaded = client.get('/iphone/api/notifications/preferences')
    assert loaded.status_code == 200
    prefs = loaded.json()['preferences']
    prefs['events']['needs_review'] = {'enabled': True, 'channels': ['in_app']}
    prefs['events']['product_updates'] = {'enabled': True, 'channels': ['in_app']}
    prefs['quiet_hours'] = {'enabled': True, 'start': '22:00', 'end': '08:00', 'timezone': 'Asia/Kolkata'}
    saved = client.put('/iphone/api/notifications/preferences', json=prefs)
    assert saved.status_code == 200
    assert 'product_updates' in saved.json()['availability']['supported_events']
    assert client.get('/iphone/api/notifications/preferences').json()['preferences'] == prefs
    assert runtime['preferences'].get('notifications_preferences')['events']['needs_review']['channels'] == ['in_app']
    other, _ = runtime['device_registry'].enroll('Other trusted browser', 'web')
    assert runtime['notifications'].preferences(other['id']) == prefs
    invalid = {**prefs, 'events': {**prefs['events'], 'needs_review': {'enabled': True, 'channels': ['email']}}}
    assert client.put('/iphone/api/notifications/preferences', json=invalid).status_code == 422
    unknown = {**prefs, 'quiet_hours': {'enabled': True, 'start': '22:00', 'end': '08:00', 'timezone': 'Mars/Olympus'}}
    assert client.put('/iphone/api/notifications/preferences', json=unknown).status_code == 422
    unauthorized = TestClient(client.app, base_url='https://testserver')
    assert unauthorized.get('/iphone/api/notifications/preferences').status_code == 401
    assert unauthorized.get('/iphone/api/notifications/inbox').status_code == 401


def test_account_deletion_stages_only_the_configured_owner_data_directory(tmp_path):
    data_dir = tmp_path / 'owner-data'
    data_dir.mkdir()
    (data_dir / 'private.sqlite3').write_text('owner data')
    tombstone = stage_owner_data_deletion(data_dir)
    assert not data_dir.exists()
    assert tombstone.is_dir()
    assert (tombstone / 'private.sqlite3').read_text() == 'owner data'
    with pytest.raises(ValueError, match='unsafe'):
        stage_owner_data_deletion(Path('/'))


def test_privacy_preferences_persist_and_validate_for_authenticated_device(tmp_path):
    client, runtime, owner_device = make_client(tmp_path)
    runtime['device_registry'].set_metadata(
        owner_device['id'], 'ui.preferences', json.dumps({'privacy_save_conversations': False}),
    )
    # Legacy preference state is honored by the per-device projection.
    assert client.get('/iphone/api/preferences').json()['privacy_save_conversations'] is False
    response = client.put('/iphone/api/preferences', json={
        'continuous_voice': True,
        'voice_rate': 1.0,
        'quiet_hours': True,
        'privacy_memory_enabled': False,
        'privacy_review_before_saving': True,
        'privacy_allow_project_context_general': False,
        'privacy_save_conversations': True,
        'privacy_retention': '30_days',
        'privacy_share_anonymous_usage_data': False,
    })
    assert response.status_code == 200
    saved = client.get('/iphone/api/preferences').json()
    assert saved['privacy_retention'] == '30_days'
    assert runtime['preferences'].get('privacy_retention') == '30_days'
    assert saved['privacy_memory_enabled'] is False
    assert runtime['memory'].preferences()['memory_enabled'] is False
    assert saved['privacy_save_conversations'] is True
    other_device, other_token = runtime['device_registry'].enroll('Another browser', 'web')
    other_client = TestClient(client.app, base_url='https://testserver')
    other_client.cookies.set('pa_device', other_device['id'])
    other_client.cookies.set('pa_token', other_token)
    assert other_client.get('/iphone/api/preferences').json()['privacy_retention'] == '30_days'
    save_off = client.put('/iphone/api/preferences', json={**saved, 'privacy_save_conversations': False})
    assert save_off.status_code == 200
    assert client.get('/iphone/api/preferences').json()['privacy_save_conversations'] is False
    assert saved['privacy_share_anonymous_usage_data'] is False
    assert client.patch('/iphone/api/memory/preferences', json={'memory_enabled': True, 'review_before_saving': False}).json() == {
        'memory_enabled': True, 'review_before_saving': False,
    }
    assert runtime['preferences'].get('memory_enabled') is True
    refreshed = client.get('/iphone/api/preferences').json()
    assert refreshed['privacy_memory_enabled'] is True
    assert refreshed['privacy_review_before_saving'] is False
    updated = client.put('/iphone/api/preferences', json={**saved, 'appearance_theme': 'system', 'appearance_accent': 'teal', 'appearance_high_contrast': True, 'chat_enter_sends': False, 'chat_message_spacing': 'compact'})
    assert updated.status_code == 200
    persisted = client.get('/iphone/api/preferences').json()
    updated_name = client.put('/iphone/api/preferences', json={**persisted, 'profile_display_name': 'Alex'})
    assert updated_name.status_code == 200
    assert client.get('/iphone/api/preferences').json()['profile_display_name'] == 'Alex'
    assert runtime['preferences'].get('preferred_name') == 'Alex'
    assert persisted['appearance_theme'] == 'system'
    assert persisted['appearance_accent'] == 'teal'
    assert persisted['appearance_high_contrast'] is True
    assert persisted['chat_enter_sends'] is False
    assert persisted['chat_message_spacing'] == 'compact'

    invalid = client.put('/iphone/api/preferences', json={
        **saved,
        'privacy_retention': 'forever-unless-deleted-by-admin',
    })
    assert invalid.status_code == 422
    unsupported = client.put('/iphone/api/preferences', json={
        **saved,
        'privacy_allow_project_context_general': True,
    })
    assert unsupported.status_code == 200
    assert client.get('/iphone/api/preferences').json()['privacy_allow_project_context_general'] is True
    automatic_project_context = client.put('/iphone/api/preferences', json={
        **saved,
        'chat_project_context_enabled': True,
    })
    assert automatic_project_context.status_code == 422


def test_privacy_export_is_authenticated_and_contains_only_supported_data(tmp_path):
    client, _, _ = make_client(tmp_path)
    unauthenticated = TestClient(client.app, base_url='https://testserver')
    assert unauthenticated.get('/iphone/api/privacy/export').status_code == 401

    response = client.get('/iphone/api/privacy/export')
    assert response.status_code == 200
    payload = response.json()
    assert payload['format'] == 'vishnu-account-data-v1'
    assert set(payload) == {'format', 'exported_at', 'preferences', 'memories', 'knowledge', 'conversations'}
    assert 'password' not in str(payload).lower()


def test_ui_preferences_reject_unsafe_voice_rate(tmp_path):
    client, _, _ = make_client(tmp_path)

    response = client.put('/iphone/api/preferences', json={
        'continuous_voice': True,
        'voice_rate': 4,
        'quiet_hours': True,
    })

    assert response.status_code == 422


def test_ui_preferences_validate_language_region_and_iana_time_zone(tmp_path):
    client, _, _ = make_client(tmp_path)
    base = client.get('/iphone/api/preferences').json()
    assert client.put('/iphone/api/preferences', json={**base, 'locale_time_zone': 'Not/A_Zone'}).status_code == 422
    assert client.put('/iphone/api/preferences', json={**base, 'locale_app_language': 'hi'}).status_code == 422
    assert client.put('/iphone/api/preferences', json={**base, 'locale_region': 'XX'}).status_code == 422


def test_p3_stage_evidence_endpoint_records_but_does_not_self_award(tmp_path):
    client, _, _ = make_client(tmp_path)
    started = client.post('/iphone/api/qualification/stages', json={
        'stage': 'P3.5',
        'evidence_class': 'real_device',
        'environment': {'os': 'iOS 26.6.1', 'browser': 'Safari'},
    })
    assert started.status_code == 200
    session_id = started.json()['session_id']
    trial = client.post(f'/iphone/api/qualification/sessions/{session_id}/trials', json={
        'task': 'recall owner project',
        'passed': True,
        'latency_ms': 120,
        'metrics': {
            'recall_relevant': True,
            'conflict_resolved': True,
            'temporal_answer_correct': True,
            'source_traceable': True,
            'fabricated_memory': False,
            'deleted_history_on_supersession': False,
        },
        'evidence': {'artifact': 'owner-screen-recording-1'},
    })
    assert trial.status_code == 200
    client.post(f'/iphone/api/qualification/sessions/{session_id}/finish', json={'duration_seconds': 60})
    result = client.get('/iphone/api/qualification').json()['P3.5']
    assert result['trials'] == 1
    assert result['passed'] is False
    assert any('need 50 trials' in item for item in result['failures'])


def test_limited_trusted_device_cannot_read_sensitive_memory_or_private_knowledge(tmp_path):
    owner_client, runtime, _ = make_client(tmp_path)
    sensitive = owner_client.post('/iphone/api/memory', json={
        'type': 'fact',
        'subject': 'Private fact',
        'content': 'Owner-only memory',
        'sensitivity': 'sensitive',
    })
    assert sensitive.status_code == 200
    private = owner_client.post('/iphone/api/knowledge', json={
        'filename': 'private.txt',
        'text': 'Owner-only document',
        'access_class': 'private',
    })
    assert private.status_code == 200

    limited, token = runtime['device_registry'].enroll('Limited browser', 'web')
    limited_client = TestClient(owner_client.app, base_url='https://testserver')
    limited_client.cookies.set('pa_device', limited['id'])
    limited_client.cookies.set('pa_token', token)

    assert limited_client.get('/iphone/api/memory').json()['memories'] == []
    assert limited_client.get('/iphone/api/knowledge').json()['documents'] == []
    assert limited_client.get(f"/iphone/api/memory/{sensitive.json()['id']}").status_code == 404
    assert limited_client.get(f"/iphone/api/knowledge/{private.json()['id']}").status_code == 404
    assert limited_client.post('/iphone/api/memory', json={
        'type': 'fact', 'subject': 'Blocked', 'content': 'Sensitive', 'sensitivity': 'sensitive',
    }).status_code == 403
    assert limited_client.get('/iphone/api/qualification').status_code == 403


def test_legacy_owner_pwa_permissions_migrate_without_new_login(tmp_path):
    path = tmp_path / 'devices.sqlite3'
    registry = DeviceRegistry(path)
    device, token = registry.enroll('Legacy owner iPhone', 'ios-pwa')
    with registry._con() as con:
        con.execute('DELETE FROM device_permissions WHERE device_id=?', (device['id'],))
    restarted = DeviceRegistry(path)
    assert restarted.authenticate(device['id'], token) is True
    assert restarted.authorize(device['id'], 'device:admin') is True


def test_retention_removes_memory_and_vector(tmp_path):
    class Vector:
        def __init__(self): self.deleted = []
        def delete(self, memory_id): self.deleted.append(memory_id)

    store = MemoryStore(tmp_path / 'retention.sqlite3')
    vector = Vector()
    brain = SecondBrain(store, vector_store=vector)
    memory_id = store.remember(type='note', subject='old', content='old', source='test')
    with store.con() as con:
        con.execute("UPDATE memories SET created_at='2000-01-01T00:00:00+00:00' WHERE id=?", (memory_id,))
    result = brain.apply_retention(older_than_days=1, dry_run=False)
    assert result['matched'] == 1
    assert store.get(memory_id) is None
    assert vector.deleted == [memory_id]


def test_stage8_owner_emergency_stop_cancels_canonical_turns(tmp_path):
    client, runtime, _ = make_client(tmp_path)

    stopped = client.post('/iphone/api/system/emergency-stop', json={'enabled': True})
    assert stopped.status_code == 200
    assert runtime['tools'].emergency_stop is True
    assert runtime['executor'].cancelled == ['emergency_stop']

    resumed = client.post('/iphone/api/system/emergency-stop', json={'enabled': False})
    assert resumed.status_code == 200
    assert runtime['tools'].emergency_stop is False
    assert runtime['executor'].cancelled == ['emergency_stop']


def test_stage8_stale_reauthentication_blocks_security_controls(tmp_path):
    client, runtime, _ = make_client(tmp_path, reauthenticated_at=time.time() - 1000)
    other, _ = runtime['device_registry'].enroll('Other', 'web')

    permissions = client.patch(
        f"/iphone/api/devices/{other['id']}/permissions",
        json={'scopes': ['ai:chat']},
    )
    assert permissions.status_code == 401
    assert permissions.json()['detail']['code'] == 'reauthentication_required'

    revoke = client.post(f"/iphone/api/devices/{other['id']}/revoke", json={'confirm': True})
    assert revoke.status_code == 401
    assert runtime['device_registry'].is_active(other['id']) is True

    runtime['tools'].set_emergency_stop(True)
    release = client.post('/iphone/api/system/emergency-stop', json={'enabled': False})
    assert release.status_code == 401
    assert runtime['tools'].emergency_stop is True

    stop_again = client.post('/iphone/api/system/emergency-stop', json={'enabled': True})
    assert stop_again.status_code == 200
    assert runtime['tools'].emergency_stop is True


def test_owner_workflow_edit_pause_and_resume_are_authorized_and_persisted(tmp_path):
    client, runtime, _ = make_client(tmp_path)
    created = client.post('/iphone/api/workflows', json={
        'title': 'First title',
        'trigger': {'type': 'manual'},
        'steps': [{'kind': 'prompt', 'prompt': 'First instruction'}],
    })
    assert created.status_code == 200
    workflow_id = created.json()['id']

    updated = client.put(f'/iphone/api/workflows/{workflow_id}', json={
        'title': 'Updated title',
        'trigger': {'type': 'schedule', 'repeat': 'weekly', 'timezone': 'Asia/Kolkata', 'local_time': '09:15', 'weekday': 1, 'policy': {'max_runtime_seconds': 1200, 'max_steps': 25, 'max_retries': 5, 'max_concurrent_runs': 3, 'max_model_calls': 70, 'max_tool_calls': 30, 'approval_threshold': 'read_only'}},
        'next_run_at': '2026-11-17T03:45:00+00:00',
        'interval_seconds': 3600,
        'steps': [
            {'kind': 'prompt', 'prompt': 'Updated instruction', 'review_scope': 'linked-project-only'},
            {'kind': 'condition', 'condition': {'path': 'project.ready', 'op': 'truthy'}},
            {'kind': 'set', 'key': 'reviewed', 'value': True},
            {'kind': 'emit', 'event': 'project.reviewed', 'payload': {'source': 'workflow'}},
        ],
    })
    assert updated.status_code == 200
    assert updated.json()['title'] == 'Updated title'
    assert updated.json()['trigger']['repeat'] == 'weekly'
    assert updated.json()['trigger']['timezone'] == 'Asia/Kolkata'
    assert updated.json()['policy']['max_runtime_seconds'] == 1200
    assert updated.json()['policy']['max_steps'] == 25
    assert updated.json()['policy']['approval_threshold'] == 'read_only'
    assert updated.json()['next_run_at'] == '2026-11-17T03:45:00+00:00'
    assert [step['kind'] for step in updated.json()['steps']] == ['prompt', 'condition', 'set', 'emit']
    assert updated.json()['steps'][0]['prompt'] == 'Updated instruction'
    assert updated.json()['steps'][0]['review_scope'] == 'linked-project-only'
    assert runtime['automations'].workflow(workflow_id)['title'] == 'Updated title'

    paused = client.post('/iphone/api/workflows/pause', json={'workflow_id': workflow_id, 'paused': True})
    assert paused.status_code == 200
    assert paused.json()['paused'] is True
    blocked_run = client.post(f'/iphone/api/workflows/{workflow_id}/run', json={
        'context': {}, 'idempotency_key': 'paused-workflow-run-0001',
    })
    assert blocked_run.status_code == 409

    resumed = client.post('/iphone/api/workflows/pause', json={'workflow_id': workflow_id, 'paused': False})
    assert resumed.status_code == 200
    assert resumed.json()['paused'] is False

    disabled = client.post('/iphone/api/workflows/enable', json={'workflow_id': workflow_id, 'enabled': False})
    assert disabled.status_code == 200
    assert disabled.json()['enabled'] is False
    disabled_run = client.post(f'/iphone/api/workflows/{workflow_id}/run', json={
        'context': {}, 'idempotency_key': 'disabled-workflow-run-0001',
    })
    assert disabled_run.status_code == 409
    enabled = client.post('/iphone/api/workflows/enable', json={'workflow_id': workflow_id, 'enabled': True})
    assert enabled.status_code == 200
    assert enabled.json()['enabled'] is True

    client.cookies.clear()
    assert client.put(f'/iphone/api/workflows/{workflow_id}', json={
        'title': 'Unauthorized edit', 'trigger': {'type': 'manual'},
        'steps': [{'kind': 'prompt', 'prompt': 'Unauthorized'}],
    }).status_code == 401
    assert client.post('/iphone/api/workflows/pause', json={
        'workflow_id': workflow_id, 'paused': True,
    }).status_code == 401
    assert client.post('/iphone/api/workflows/enable', json={
        'workflow_id': workflow_id, 'enabled': True,
    }).status_code == 401


def test_owner_workflow_archive_and_restore_are_reversible_and_authorized(tmp_path):
    client, runtime, _ = make_client(tmp_path)
    created = client.post('/iphone/api/workflows', json={
        'title': 'Keep my workflow',
        'trigger': {'type': 'manual'},
        'steps': [{'kind': 'prompt', 'prompt': 'Preserve this workflow definition.'}],
    })
    assert created.status_code == 200
    workflow_id = created.json()['id']

    archived = client.delete(f'/iphone/api/workflows/{workflow_id}')
    assert archived.status_code == 200
    assert archived.json()['archived_at']
    assert archived.json()['enabled'] == 0
    assert archived.json()['paused'] == 1
    assert client.get('/iphone/api/workflows').json()['workflows'] == []
    listed = client.get('/iphone/api/workflows?include_archived=true')
    assert listed.status_code == 200
    assert listed.json()['workflows'][0]['id'] == workflow_id
    assert listed.json()['workflows'][0]['steps'][0]['prompt'] == 'Preserve this workflow definition.'
    assert client.post(f'/iphone/api/workflows/{workflow_id}/run', json={'context': {}, 'idempotency_key': 'archive-run-blocked-0001'}).status_code == 409

    restored = client.post(f'/iphone/api/workflows/{workflow_id}/restore', json={})
    assert restored.status_code == 200
    assert restored.json()['archived_at'] is None
    assert restored.json()['enabled'] == 1
    assert restored.json()['paused'] == 0
    assert restored.json()['steps'][0]['prompt'] == 'Preserve this workflow definition.'
    assert [item['id'] for item in client.get('/iphone/api/workflows').json()['workflows']] == [workflow_id]

    client.cookies.clear()
    assert client.delete(f'/iphone/api/workflows/{workflow_id}').status_code == 401
    assert client.post(f'/iphone/api/workflows/{workflow_id}/restore', json={}).status_code == 401


def test_owner_workflow_archive_refuses_active_or_recoverable_runs(tmp_path):
    client, runtime, _ = make_client(tmp_path)
    created = client.post('/iphone/api/workflows', json={
        'title': 'Do not archive a running workflow',
        'trigger': {'type': 'manual'},
        'steps': [{'kind': 'prompt', 'prompt': 'Still running.'}],
    })
    workflow_id = created.json()['id']
    with runtime['automations']._con() as con:
        con.execute(
            "INSERT INTO workflow_runs(id,workflow_id,status,started_at,updated_at) VALUES(?,?,?,?,?)",
            ('run-in-progress', workflow_id, 'running', '2026-11-16T00:00:00+00:00', '2026-11-16T00:00:00+00:00'),
        )
    response = client.delete(f'/iphone/api/workflows/{workflow_id}')
    assert response.status_code == 409
    assert 'active or recoverable run' in response.json()['detail']
    assert runtime['automations'].workflow(workflow_id)['archived_at'] is None


def test_stage8_owner_manual_workflow_retry_reuses_one_durable_run(tmp_path):
    client, runtime, _ = make_client(tmp_path)
    created = client.post('/iphone/api/workflows', json={
        'title': 'Idempotent owner run',
        'trigger': {'type': 'manual'},
        'steps': [{'kind': 'set', 'key': 'ok', 'value': True}],
    })
    assert created.status_code == 200
    workflow_id = created.json()['id']

    missing = client.post(f'/iphone/api/workflows/{workflow_id}/run', json={'context': {}})
    assert missing.status_code == 422

    body = {'context': {'source': 'owner-ui'}, 'idempotency_key': 'owner-run-request-0001'}
    first = client.post(f'/iphone/api/workflows/{workflow_id}/run', json=body)
    second = client.post(f'/iphone/api/workflows/{workflow_id}/run', json=body)
    assert first.status_code == 200
    assert second.status_code == 200
    assert first.json()['run_id'] == second.json()['run_id']
    matching = [row for row in runtime['automations'].runs(workflow_id, 20) if row['idempotency_key'] == body['idempotency_key']]
    assert len(matching) == 1


def test_stage8_owner_workflow_payloads_are_bounded(tmp_path):
    client, _, _ = make_client(tmp_path)
    nested = {}
    cursor = nested
    for _ in range(12):
        cursor['next'] = {}
        cursor = cursor['next']

    create = client.post('/iphone/api/workflows', json={
        'title': 'nested',
        'trigger': nested,
        'steps': [{'kind': 'set', 'key': 'ok', 'value': True}],
    })
    assert create.status_code == 413

    valid = client.post('/iphone/api/workflows', json={
        'title': 'valid',
        'trigger': {'type': 'manual'},
        'steps': [{'kind': 'set', 'key': 'ok', 'value': True}],
    })
    assert valid.status_code == 200
    run = client.post(
        f"/iphone/api/workflows/{valid.json()['id']}/run",
        json={'context': nested, 'idempotency_key': 'owner-run-request-0002'},
    )
    assert run.status_code == 413


def test_stage8_owner_structured_metadata_is_bounded(tmp_path):
    client, _, _ = make_client(tmp_path)
    nested = {}
    cursor = nested
    for _ in range(12):
        cursor['next'] = {}
        cursor = cursor['next']

    knowledge = client.post('/iphone/api/knowledge', json={
        'filename': 'bounded.txt',
        'text': 'safe content',
        'metadata': nested,
    })
    assert knowledge.status_code == 413

    qualification = client.post('/iphone/api/qualification/stages', json={
        'stage': 'P3.5',
        'evidence_class': 'real_device',
        'environment': nested,
    })
    assert qualification.status_code == 413


def test_stage8_owner_workflow_read_respects_persisted_device_session_binding(tmp_path):
    client, runtime, owner = make_client(tmp_path)
    owner_token = client.cookies.get('pa_token')
    engine = runtime['automations']
    workflow_id = engine.create_workflow(
        'Stage8 owner-bound visibility',
        {'type': 'manual'},
        [{'kind': 'set', 'key': 'stage8', 'value': 'owner-only-run'}],
    )
    run_id = engine.run_workflow(
        workflow_id,
        background=False,
        owner_id='owner',
        device_id=owner['id'],
        session_id='test-session',
        idempotency_key='stage8-owner-visibility-run',
    )

    own = client.get('/iphone/api/workflows')
    assert own.status_code == 200
    assert run_id in {row['id'] for row in own.json()['runs']}

    foreign, foreign_token = runtime['device_registry'].enroll('Foreign workflow browser', 'web')
    runtime['device_registry'].set_permissions(
        foreign['id'],
        {'workflow:read', 'workflow:approve'},
    )
    client.cookies.set('pa_device', foreign['id'])
    client.cookies.set('pa_token', foreign_token)

    foreign_list = client.get('/iphone/api/workflows')
    assert foreign_list.status_code == 200
    assert run_id not in {row['id'] for row in foreign_list.json()['runs']}

    foreign_approve = client.post(f'/iphone/api/workflows/runs/{run_id}/approve')
    foreign_reject = client.post(f'/iphone/api/workflows/runs/{run_id}/reject')
    for response in (foreign_approve, foreign_reject):
        assert response.status_code == 403
        assert run_id not in response.text
        assert 'not waiting' not in response.text.lower()

    # Positive control: the correctly bound owner gets the real run-state answer.
    client.cookies.set('pa_device', owner['id'])
    client.cookies.set('pa_token', owner_token)
    own_approve = client.post(f'/iphone/api/workflows/runs/{run_id}/approve')
    assert own_approve.status_code == 409
    assert 'not waiting' in own_approve.text.lower()


def test_stage8_owner_workflow_approval_state_hidden_from_foreign_device(tmp_path):
    client, runtime, owner = make_client(tmp_path)
    owner_token = client.cookies.get('pa_token')
    engine = runtime['automations']
    workflow_id = engine.create_workflow(
        'Stage8 owner-bound approval state',
        {'type': 'manual'},
        [{'kind': 'set', 'key': 'stage8', 'value': 'completed'}],
    )
    run_id = engine.run_workflow(
        workflow_id,
        background=False,
        owner_id='owner',
        device_id=owner['id'],
        session_id='test-session',
        idempotency_key='stage8-owner-approval-state',
    )

    foreign, foreign_token = runtime['device_registry'].enroll('Foreign approval browser', 'web')
    runtime['device_registry'].set_permissions(foreign['id'], {'workflow:approve'})
    client.cookies.set('pa_device', foreign['id'])
    client.cookies.set('pa_token', foreign_token)

    approve = client.post(f'/iphone/api/workflows/runs/{run_id}/approve')
    reject = client.post(f'/iphone/api/workflows/runs/{run_id}/reject')
    for response in (approve, reject):
        assert response.status_code == 403
        assert run_id not in response.text
        assert 'not waiting' not in response.text.lower()

    client.cookies.set('pa_device', owner['id'])
    client.cookies.set('pa_token', owner_token)
    own = client.post(f'/iphone/api/workflows/runs/{run_id}/approve')
    assert own.status_code == 409
    assert 'not waiting' in own.text.lower()


def test_owner_backup_create_verify_and_download_are_authenticated(tmp_path):
    class RootKey:
        def get_or_create(self):
            return b'k' * 32

    client, runtime, _ = make_client(tmp_path)
    data_dir = tmp_path / 'backup-source'
    data_dir.mkdir()
    (data_dir / 'owner-note.txt').write_text('owner data', encoding='utf-8')
    runtime['backups'] = BackupService(data_dir, RootKey())

    listing = client.get('/iphone/api/owner/backups')
    assert listing.status_code == 200
    assert listing.json()['backups'] == []

    created = client.post('/iphone/api/owner/backups', json={})
    assert created.status_code == 200
    backup = created.json()['backup']
    assert backup['encrypted'] is True
    assert backup['status'] == 'verified'
    assert backup['size_bytes'] > 0

    verify = client.post(f"/iphone/api/owner/backups/{backup['id']}/verify", json={})
    assert verify.status_code == 200
    assert verify.json()['ok'] is True
    assert verify.json()['encrypted'] is True

    download = client.get(f"/iphone/api/owner/backups/{backup['id']}/download")
    assert download.status_code == 200
    assert download.content.startswith(b'PAIBACKUP2\n')
    assert 'no-store' in download.headers['cache-control']

    rows = client.get('/iphone/api/owner/backups').json()['backups']
    assert len(rows) == 1
    assert rows[0]['id'] == backup['id']


def test_owner_backup_routes_reject_untrusted_clients(tmp_path):
    client, runtime, _ = make_client(tmp_path)
    runtime['backups'] = SimpleNamespace(backup_dir=tmp_path / 'backups')
    client.cookies.delete('pa_token')
    assert client.get('/iphone/api/owner/backups').status_code == 401
    assert client.post('/iphone/api/owner/backups', json={}).status_code == 401


def test_owner_refresh_link_is_versioned_owner_gated_and_never_auto_enables_knowledge(tmp_path, monkeypatch):
    from knowledge.link_refresh import KnowledgeLinkFetchError
    import server.owner_product_knowledge as owner_knowledge

    client, runtime, _ = make_client(tmp_path)
    runtime['settings'].data_dir = tmp_path / 'runtime'
    data_plane = get_data_plane(runtime)
    data_plane.update_settings(default_policy='on_demand')
    created = client.post('/iphone/api/knowledge', json={
        'filename': 'saved-link.txt', 'title': 'Owner article', 'item_kind': 'link',
        'link_url': 'https://example.com/article?topic=privacy#intro',
    })
    assert created.status_code == 200, created.text
    original_id = created.json()['id']
    assert data_plane.item(f'knowledge:{original_id}')['storage_policy'] == 'on_demand'

    def fetched(knowledge, document_id):
        item = knowledge.detail(document_id)
        metadata = dict(item['metadata'])
        metadata.update({'link_status': 'fetched', 'link_page_title': 'Fetched title', 'link_content_type': 'text/html', 'link_fetched_at': '2026-11-18T00:00:00Z', 'content_is_untrusted': True})
        return knowledge.ingest(filename=item['filename'], data=b'Page content remains opt-in.', title=item['title'], media_type='text/plain', source=item['source'], access_class=item['access_class'], metadata=metadata, replace_document_id=document_id)

    monkeypatch.setattr(owner_knowledge, 'refresh_knowledge_link', fetched)
    data_plane.update_settings(default_policy='device_only')
    response = client.post(f'/iphone/api/knowledge/{original_id}/refresh-link')
    assert response.status_code == 200, response.text
    refreshed = response.json()
    assert refreshed['id'] != original_id
    assert refreshed['metadata']['link_url'] == 'https://example.com/article?topic=privacy#intro'
    assert refreshed['metadata']['link_status'] == 'fetched'
    assert refreshed['metadata']['content_is_untrusted'] is True
    assert refreshed['metadata']['available_to_vishnu'] is False
    assert refreshed['version'] == 2
    # The new version follows the new default while the previous version stays unchanged.
    assert data_plane.item(f'knowledge:{refreshed["id"]}')['storage_policy'] == 'device_only'
    assert data_plane.item(f'knowledge:{original_id}')['storage_policy'] == 'on_demand'
    assert client.patch(f"/iphone/api/knowledge/{refreshed['id']}/availability", json={'available_to_vishnu': True}).status_code == 200
    assert client.get('/iphone/api/knowledge/search?q=Page+content').json()['results']

    def failed(_knowledge, _document_id):
        raise KnowledgeLinkFetchError('The page could not be fetched safely. The saved item is unchanged.')

    monkeypatch.setattr(owner_knowledge, 'refresh_knowledge_link', failed)
    failure = client.post(f"/iphone/api/knowledge/{refreshed['id']}/refresh-link")
    assert failure.status_code == 502
    current = client.get(f"/iphone/api/knowledge/{refreshed['id']}").json()
    assert current['id'] == refreshed['id']
    assert current['metadata']['available_to_vishnu'] is True

    document = client.post('/iphone/api/knowledge', json={'filename': 'plain.txt', 'text': 'Not a link'})
    assert client.post(f"/iphone/api/knowledge/{document.json()['id']}/refresh-link").status_code == 409

def test_owner_backup_restore_queue_is_loopback_direct_home_only(tmp_path):
    client, runtime, _ = make_client(tmp_path, direct_home=True)
    marker = tmp_path / 'restore-sentinel.txt'
    marker.write_text('current data remains active until restart', encoding='utf-8')
    backup = runtime['backups'].create('restore-me.paibackup')
    response = client.post(
        f"/iphone/api/owner/backups/{backup.name}/restore",
        json={'confirm': 'RESTORE'},
    )
    assert response.status_code == 200
    assert response.json()['status'] == 'restart_required'
    assert marker.read_text(encoding='utf-8') == 'current data remains active until restart'
    assert client.get('/iphone/api/owner/backups').json()['restore_status']['status'] == 'restart_required'


def test_owner_backup_restore_queue_rejects_production_and_proxied_requests(tmp_path):
    client, runtime, _ = make_client(tmp_path, direct_home=True)
    backup = runtime['backups'].create('restore-me.paibackup')
    path = f"/iphone/api/owner/backups/{backup.name}/restore"
    runtime['direct_home_enabled'] = False
    assert client.post(path, json={'confirm': 'RESTORE'}).status_code == 403
    runtime['direct_home_enabled'] = True
    assert client.post(path, json={'confirm': 'RESTORE'}, headers={'x-forwarded-for': '203.0.113.8'}).status_code == 403


def test_computer_control_scope_is_optional_and_requires_fresh_owner_verification(tmp_path):
    client, runtime, device = make_client(tmp_path, reauthenticated_at=time.time())
    registry = runtime['device_registry']
    available = set(client.get('/iphone/api/devices').json()['available_permissions'])
    assert 'computer:control' in available

    initial = set(registry.permissions(device['id'])['scopes'])
    assert 'computer:control' not in initial
    grant = client.patch(
        f"/iphone/api/devices/{device['id']}/permissions",
        json={'scopes': sorted(initial | {'computer:control'})},
    )
    assert grant.status_code == 200
    assert registry.authorize(device['id'], 'computer:control')

    stale, stale_runtime, stale_device = make_client(
        tmp_path / 'stale', reauthenticated_at=time.time() - 3600,
    )
    stale_registry = stale_runtime['device_registry']
    stale_scopes = set(stale_registry.permissions(stale_device['id'])['scopes'])
    stale_registry.set_permissions(stale_device['id'], stale_scopes | {'computer:control'})
    refused = stale.patch(
        f"/iphone/api/devices/{stale_device['id']}/permissions",
        json={'scopes': sorted(stale_scopes)},
    )
    assert refused.status_code == 401
    assert stale_registry.authorize(stale_device['id'], 'computer:control')

    disabled = client.patch(
        f"/iphone/api/devices/{device['id']}/permissions",
        json={'scopes': sorted(initial)},
    )
    assert disabled.status_code == 200
    assert not registry.authorize(device['id'], 'computer:control')


def test_per_computer_control_setting_requires_fresh_owner_verification(tmp_path):
    client, runtime, _device = make_client(tmp_path, reauthenticated_at=time.time())
    status = client.get('/iphone/api/system/status')
    assert status.status_code == 200
    assert status.json()['computer_control_enabled'] is False
    assert status.json()['computer_control_device_scope_required'] is True

    enabled = client.patch('/iphone/api/system/computer-control', json={'enabled': True})
    assert enabled.status_code == 200
    assert enabled.json() == {'enabled': True}
    assert client.get('/iphone/api/system/status').json()['computer_control_enabled'] is True

    disabled = client.patch('/iphone/api/system/computer-control', json={'enabled': False})
    assert disabled.status_code == 200
    assert client.get('/iphone/api/system/status').json()['computer_control_enabled'] is False

    stale, stale_runtime, _ = make_client(tmp_path / 'stale-computer-control', reauthenticated_at=time.time() - 3600)
    rejected = stale.patch('/iphone/api/system/computer-control', json={'enabled': True})
    assert rejected.status_code == 401
    assert stale_runtime['tools'].computer_control_enabled is False


def test_portable_recovery_export_returns_authenticated_pair_for_local_direct_home(tmp_path):
    client, runtime, _device = make_client(tmp_path, direct_home=True)
    response = client.post('/iphone/api/owner/recovery/export', json={
        'passphrase': 'correct horse battery staple',
    })
    assert response.status_code == 200
    assert response.headers['content-type'].startswith('application/zip')
    with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
        assert set(archive.namelist()) == {'vishnu-recovery.vdr', 'vishnu-recovery.vrk'}
        key = decrypt_recovery_key_file(
            archive.read('vishnu-recovery.vrk'), 'correct horse battery staple',
        )
        bundle_path = tmp_path / 'downloaded.vdr'
        bundle_path.write_bytes(archive.read('vishnu-recovery.vdr'))
    report = DisasterRecoveryService(runtime['backups']).validate_bundle(
        bundle_path, recovery_key=key, owner_id='LOCAL-DIRECT-HOME',
    )
    assert report['valid'] is True
    assert report['encrypted'] is True
    events = runtime['memory'].audit_entries('owner-product')
    assert any(item['action'] == 'recovery.portable_exported' for item in events)


def test_portable_recovery_export_rejects_stale_owner_verification(tmp_path):
    client, runtime, _device = make_client(
        tmp_path, reauthenticated_at=time.time() - 3600,
    )
    owner = OwnerAccessStore(tmp_path / 'owner.sqlite3')
    owner.initialize_identity(first_name='Asha')
    owner.set_password('correct horse battery staple')
    runtime['owner_access'] = owner
    runtime['backups'] = BackupService(tmp_path)
    response = client.post('/iphone/api/owner/recovery/export', json={
        'passphrase': 'correct horse battery staple',
    })
    assert response.status_code == 401
    assert response.json()['detail']['code'] == 'reauthentication_required'


def test_portable_recovery_export_succeeds_after_fresh_owner_verification(tmp_path):
    client, runtime, _device = make_client(tmp_path)
    owner = OwnerAccessStore(tmp_path / 'owner.sqlite3')
    identity, _created = owner.initialize_identity(first_name='Asha')
    owner.set_password('correct horse battery staple')
    runtime['owner_access'] = owner
    runtime['backups'] = BackupService(tmp_path)
    response = client.post('/iphone/api/owner/recovery/export', json={
        'passphrase': 'another correct horse phrase',
    })
    assert response.status_code == 200
    with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
        key = decrypt_recovery_key_file(
            archive.read('vishnu-recovery.vrk'), 'another correct horse phrase',
        )
        bundle_path = tmp_path / 'owner-download.vdr'
        bundle_path.write_bytes(archive.read('vishnu-recovery.vdr'))
    report = DisasterRecoveryService(runtime['backups']).validate_bundle(
        bundle_path, recovery_key=key, owner_id=identity['owner_id'],
    )
    assert report['valid'] is True


def test_owner_workflow_edit_returns_conflict_for_active_or_recoverable_run(tmp_path):
    client, runtime, _ = make_client(tmp_path)
    created = client.post('/iphone/api/workflows', json={
        'title': 'Do not edit while running',
        'trigger': {'type': 'manual'},
        'steps': [{'kind': 'set', 'key': 'phase', 'value': 1}],
    })
    assert created.status_code == 200
    workflow_id = created.json()['id']
    with runtime['automations']._con() as con:
        con.execute(
            "INSERT INTO workflow_runs(id,workflow_id,status,started_at,updated_at) VALUES(?,?,?,?,?)",
            ('run-edit-conflict', workflow_id, 'recovery_required', '2026-11-19T00:00:00Z', '2026-11-19T00:00:00Z'),
        )
    response = client.put(f'/iphone/api/workflows/{workflow_id}', json={
        'title': 'Changed while running', 'trigger': {'type': 'manual'},
        'steps': [{'kind': 'set', 'key': 'phase', 'value': 2}],
    })
    assert response.status_code == 409
    assert 'active or recoverable run' in response.json()['detail']
    assert runtime['automations'].workflow(workflow_id)['title'] == 'Do not edit while running'


def test_native_recovery_status_requires_scoped_active_session_and_returns_safe_projection(tmp_path, monkeypatch):
    import server.owner_product as owner_product

    client, runtime, device = make_client(tmp_path)
    backups = BackupService(tmp_path)
    backups.backup_dir.mkdir(parents=True, exist_ok=True)
    (backups.backup_dir / 'sample.paibackup').write_bytes(b'PAIBACKUP2\n' + b'x' * 32)
    runtime['backups'] = backups

    monkeypatch.setattr(owner_product, 'current_trusted_request', lambda: TrustedRequestContext(
        device['id'], 'native-session', scopes=frozenset({'device:read'}), auth_type='native'))
    denied = client.get('/iphone/api/native/recovery/status')
    assert denied.status_code == 403

    monkeypatch.setattr(owner_product, 'current_trusted_request', lambda: TrustedRequestContext(
        device['id'], 'native-session', scopes=frozenset({'device:read', 'backup:read'}), auth_type='native'))
    response = client.get('/iphone/api/native/recovery/status')
    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload['available'] is True
    assert payload['backup_count'] == 1
    assert payload['backups'][0]['status'] == 'stored_unverified'
    assert payload['backups'][0]['encrypted'] is True
    assert 'id' not in payload['backups'][0]
    assert 'sample.paibackup' not in response.text
    assert 'pa_token' not in response.text

    monkeypatch.setattr(owner_product, 'current_trusted_request', lambda: TrustedRequestContext(
        device['id'], 'browser-session', scopes=frozenset({'backup:read'}), auth_type='browser'))
    assert client.get('/iphone/api/native/recovery/status').status_code == 401

    runtime['device_registry'].revoke(device['id'])
    assert client.get('/iphone/api/native/recovery/status').status_code == 401
