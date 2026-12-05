from types import SimpleNamespace
import time

import pytest
from fastapi import HTTPException, Response
from pydantic import ValidationError

from data_plane.runtime import get_data_plane
from security.request_context import TrustedRequestContext, reset_trusted_request, set_trusted_request
from server.data_plane_owner_api import DataPlaneProviderAccessUpdate, DataPlaneSettingsUpdate, data_plane_owner_router


class Registry:
    def __init__(self, allowed=True):
        self.allowed = allowed

    def is_active(self, device_id):
        return device_id == 'owner-device'

    def authorize(self, device_id, scope):
        return self.allowed and device_id == 'owner-device'


def route_endpoint(router, path, method):
    return next(
        route.endpoint for route in router.routes
        if route.path == path and method in route.methods
    )


def trusted_context(*, auth_type='browser', scopes=None):
    return TrustedRequestContext('owner-device', 'session-1', scopes=scopes, auth_type=auth_type)


def test_data_plane_owner_overview_is_owner_gated_and_secret_free(tmp_path):
    runtime = {
        'settings': SimpleNamespace(data_dir=tmp_path),
        'device_registry': Registry(),
    }
    router = data_plane_owner_router(runtime)
    endpoint = route_endpoint(router, '/iphone/api/data-plane/overview', 'GET')
    with pytest.raises(HTTPException) as missing:
        endpoint(Response())
    assert missing.value.status_code == 401

    token = set_trusted_request(trusted_context())
    try:
        response = Response()
        result = endpoint(response)
    finally:
        reset_trusted_request(token)

    assert response.headers['Cache-Control'] == 'no-store, private'
    assert result['settings']['default_policy'] == 'progress_only'
    assert result['counts'] == {'items': 0, 'locations': 0, 'pending_events': 0, 'conflicts': 0}
    assert all('credential_ref' not in provider for provider in result['providers'])
    assert all('config' not in provider for provider in result['providers'])


def test_data_plane_owner_provider_detail_is_read_only_and_secret_free(tmp_path):
    runtime = {
        'settings': SimpleNamespace(data_dir=tmp_path),
        'device_registry': Registry(),
    }
    data = get_data_plane(runtime)
    data.update_settings(cloud_enabled=True, cloud_mode='own_cloud')
    data.configure_provider(
        's3',
        enabled=True,
        credential_ref='vault:storage/s3',
        config={'bucket': 'owner-backups', 'region': 'eu-central-1'},
        verified=True,
    )
    endpoint = route_endpoint(data_plane_owner_router(runtime), '/iphone/api/data-plane/providers/{provider_id}', 'GET')
    token = set_trusted_request(trusted_context())
    try:
        response = Response()
        result = endpoint('s3', response)
    finally:
        reset_trusted_request(token)

    assert response.headers['Cache-Control'] == 'no-store, private'
    provider = result['provider']
    assert provider['provider_id'] == 's3'
    assert provider['destination'] == {'bucket': 'owner-backups', 'region': 'eu-central-1'}
    assert provider['available'] is True
    assert 'encrypted_backup' in provider['capabilities']
    assert 'credential_ref' not in provider
    assert 'config' not in provider
    assert 'vault:storage/s3' not in repr(result)


def test_data_plane_owner_provider_detail_rejects_unknown_provider(tmp_path):
    runtime = {'settings': SimpleNamespace(data_dir=tmp_path), 'device_registry': Registry()}
    endpoint = route_endpoint(data_plane_owner_router(runtime), '/iphone/api/data-plane/providers/{provider_id}', 'GET')
    token = set_trusted_request(trusted_context())
    try:
        with pytest.raises(HTTPException) as missing:
            endpoint('does-not-exist', Response())
        assert missing.value.status_code == 404
    finally:
        reset_trusted_request(token)


def test_data_plane_owner_policy_update_persists_and_requires_admin_scope(tmp_path):
    runtime = {
        'settings': SimpleNamespace(data_dir=tmp_path),
        'device_registry': Registry(),
    }
    router = data_plane_owner_router(runtime)
    endpoint = route_endpoint(router, '/iphone/api/data-plane/settings', 'PUT')
    body = DataPlaneSettingsUpdate(default_policy='device_only')

    token = set_trusted_request(trusted_context(auth_type='native', scopes=frozenset({'device:read'})))
    try:
        with pytest.raises(HTTPException) as denied:
            endpoint(body)
        assert denied.value.status_code == 403
    finally:
        reset_trusted_request(token)

    token = set_trusted_request(trusted_context())
    try:
        result = endpoint(body)
    finally:
        reset_trusted_request(token)

    assert result['settings']['default_policy'] == 'device_only'
    assert get_data_plane(runtime).settings()['default_policy'] == 'device_only'


def test_data_plane_owner_entity_type_policy_update_is_admin_gated_and_validated(tmp_path):
    runtime = {
        'settings': SimpleNamespace(data_dir=tmp_path),
        'device_registry': Registry(),
    }
    endpoint = route_endpoint(data_plane_owner_router(runtime), '/iphone/api/data-plane/settings', 'PUT')
    body = DataPlaneSettingsUpdate(
        default_policy='progress_only',
        entity_type_policies={'project': 'device_only', 'memory': 'on_demand'},
    )

    token = set_trusted_request(trusted_context(auth_type='native', scopes=frozenset({'device:read'})))
    try:
        with pytest.raises(HTTPException) as denied:
            endpoint(body)
        assert denied.value.status_code == 403
    finally:
        reset_trusted_request(token)

    token = set_trusted_request(trusted_context())
    try:
        result = endpoint(body)
        with pytest.raises(HTTPException) as unknown:
            endpoint(DataPlaneSettingsUpdate(
                default_policy='progress_only', entity_type_policies={'typo': 'device_only'},
            ))
        assert unknown.value.status_code == 422
    finally:
        reset_trusted_request(token)

    assert result['settings']['entity_type_policies'] == {
        'memory': 'on_demand', 'project': 'device_only',
    }
    assert get_data_plane(runtime).settings()['entity_type_policies'] == result['settings']['entity_type_policies']

    token = set_trusted_request(trusted_context())
    try:
        with pytest.raises(HTTPException) as fixed_privacy_policy:
            endpoint(DataPlaneSettingsUpdate(
                default_policy='progress_only',
                entity_type_policies={'sensorium_episode': 'sync_everywhere'},
            ))
        assert fixed_privacy_policy.value.status_code == 422
        assert 'fixed to device_only' in str(fixed_privacy_policy.value.detail)
    finally:
        reset_trusted_request(token)


def test_data_plane_owner_rejects_revoked_device(tmp_path):
    runtime = {
        'settings': SimpleNamespace(data_dir=tmp_path),
        'device_registry': Registry(),
    }
    runtime['device_registry'].is_active = lambda device_id: False
    endpoint = route_endpoint(data_plane_owner_router(runtime), '/iphone/api/data-plane/overview', 'GET')
    token = set_trusted_request(trusted_context())
    try:
        with pytest.raises(HTTPException) as denied:
            endpoint(Response())
        assert denied.value.status_code == 401
    finally:
        reset_trusted_request(token)


def test_data_plane_provider_verify_requires_fresh_owner_and_redacts_provider_result(tmp_path):
    runtime = {
        'settings': SimpleNamespace(data_dir=tmp_path),
        'device_registry': Registry(),
    }
    data = get_data_plane(runtime)
    data.update_settings(cloud_enabled=True, cloud_mode='own_cloud')
    data.configure_provider(
        's3', enabled=True, credential_ref='vault:private/s3',
        config={'bucket': 'owner-backups', 'region': 'eu-central-1'},
        verified=True,
    )

    class ProviderStore:
        def __init__(self):
            self.calls = []

        def verify_provider(self, provider_id):
            self.calls.append(provider_id)
            return {'account_id': 'private-account-id', 'secret': 'NEVER_RETURN'}

    store = runtime['data_plane_provider_store'] = ProviderStore()
    endpoint = route_endpoint(
        data_plane_owner_router(runtime),
        '/iphone/api/data-plane/providers/{provider_id}/verify', 'POST',
    )

    token = set_trusted_request(trusted_context())
    try:
        with pytest.raises(HTTPException) as stale:
            endpoint('s3')
        assert stale.value.status_code == 401
        assert store.calls == []
    finally:
        reset_trusted_request(token)

    context = TrustedRequestContext(
        'owner-device', 'session-fresh', auth_type='browser', reauthenticated_at=time.time(),
    )
    token = set_trusted_request(context)
    try:
        result = endpoint('s3')
    finally:
        reset_trusted_request(token)

    assert result['ok'] is True
    assert result['provider']['provider_id'] == 's3'
    assert result['provider']['verified_at']
    assert store.calls == ['s3']
    assert 'vault:private/s3' not in repr(result)
    assert 'NEVER_RETURN' not in repr(result)
    assert 'private-account-id' not in repr(result)


def test_data_plane_provider_verify_rejects_unavailable_provider(tmp_path):
    runtime = {'settings': SimpleNamespace(data_dir=tmp_path), 'device_registry': Registry()}
    data = get_data_plane(runtime)
    data.update_settings(cloud_enabled=True, cloud_mode='own_cloud')
    data.configure_provider('s3', enabled=False, credential_ref='vault:s3', config={}, verified=False)

    class ProviderStore:
        calls = 0

        def verify_provider(self, provider_id):
            self.calls += 1

    store = runtime['data_plane_provider_store'] = ProviderStore()
    endpoint = route_endpoint(
        data_plane_owner_router(runtime),
        '/iphone/api/data-plane/providers/{provider_id}/verify', 'POST',
    )
    context = TrustedRequestContext(
        'owner-device', 'session-fresh', auth_type='browser', reauthenticated_at=time.time(),
    )
    token = set_trusted_request(context)
    try:
        with pytest.raises(HTTPException) as unavailable:
            endpoint('s3')
        assert unavailable.value.status_code == 409
        assert store.calls == 0
    finally:
        reset_trusted_request(token)


def test_provider_access_toggle_requires_fresh_owner_and_reverification(tmp_path):
    runtime = {
        'settings': SimpleNamespace(data_dir=tmp_path),
        'device_registry': Registry(),
    }
    data = get_data_plane(runtime)
    data.update_settings(cloud_enabled=True, cloud_mode='own_cloud')
    data.configure_provider(
        's3', enabled=True, credential_ref='vault:private/s3',
        config={'bucket': 'owner-backups', 'region': 'eu-central-1', 'access_key': 'MUST_NOT_ESCAPE'},
        verified=True,
    )
    endpoint = route_endpoint(
        data_plane_owner_router(runtime), '/iphone/api/data-plane/providers/{provider_id}/access', 'PATCH',
    )

    token = set_trusted_request(trusted_context())
    try:
        with pytest.raises(HTTPException) as stale:
            endpoint('s3', DataPlaneProviderAccessUpdate(enabled=False))
        assert stale.value.status_code == 401
    finally:
        reset_trusted_request(token)

    fresh = TrustedRequestContext(
        'owner-device', 'session-fresh', auth_type='browser', reauthenticated_at=time.time(),
    )
    token = set_trusted_request(fresh)
    try:
        disabled = endpoint('s3', DataPlaneProviderAccessUpdate(enabled=False))
        assert disabled['ok'] is True
        assert disabled['provider']['enabled'] is False
        assert disabled['provider']['configured'] is True
        assert 'credential_ref' not in repr(disabled)
        assert 'MUST_NOT_ESCAPE' not in repr(disabled)
        status = data.provider_status('s3')
        assert status['enabled'] is False
        assert status['credential_ref'] == 'vault:private/s3'
        assert status['verified_at'] is None

        enabled = endpoint('s3', DataPlaneProviderAccessUpdate(enabled=True))
        assert enabled['ok'] is True
        assert enabled['requires_verification'] is True
        assert enabled['provider']['enabled'] is True
        assert enabled['provider']['available'] is False
        assert data.provider_status('s3')['credential_ref'] == 'vault:private/s3'
    finally:
        reset_trusted_request(token)


def test_provider_access_toggle_rejects_unconfigured_provider_and_unknown_fields(tmp_path):
    runtime = {
        'settings': SimpleNamespace(data_dir=tmp_path),
        'device_registry': Registry(),
    }
    endpoint = route_endpoint(
        data_plane_owner_router(runtime), '/iphone/api/data-plane/providers/{provider_id}/access', 'PATCH',
    )
    fresh = TrustedRequestContext(
        'owner-device', 'session-fresh', auth_type='browser', reauthenticated_at=time.time(),
    )
    token = set_trusted_request(fresh)
    try:
        with pytest.raises(HTTPException) as not_configured:
            endpoint('s3', DataPlaneProviderAccessUpdate(enabled=True))
        assert not_configured.value.status_code == 409
    finally:
        reset_trusted_request(token)

    with pytest.raises(ValidationError):
        DataPlaneProviderAccessUpdate.model_validate({'enabled': False, 'credential_ref': 'secret'})


def test_enabled_unverified_provider_can_be_tested_before_it_is_available(tmp_path):
    runtime = {
        'settings': SimpleNamespace(data_dir=tmp_path),
        'device_registry': Registry(),
    }
    data = get_data_plane(runtime)
    data.update_settings(cloud_enabled=True, cloud_mode='own_cloud')
    data.configure_provider('s3', enabled=True, credential_ref='vault:s3', config={}, verified=False)

    class ProviderStore:
        def verify_provider(self, provider_id):
            assert provider_id == 's3'

    runtime['data_plane_provider_store'] = ProviderStore()
    endpoint = route_endpoint(
        data_plane_owner_router(runtime), '/iphone/api/data-plane/providers/{provider_id}/verify', 'POST',
    )
    fresh = TrustedRequestContext(
        'owner-device', 'session-fresh', auth_type='browser', reauthenticated_at=time.time(),
    )
    token = set_trusted_request(fresh)
    try:
        result = endpoint('s3')
    finally:
        reset_trusted_request(token)
    assert result['ok'] is True
    assert result['provider']['available'] is True


def test_remove_provider_detaches_only_data_plane_mapping_and_preserves_remote_records(tmp_path):
    runtime = {
        'settings': SimpleNamespace(data_dir=tmp_path),
        'device_registry': Registry(),
    }
    data = get_data_plane(runtime)
    data.update_settings(cloud_enabled=True, cloud_mode='own_cloud')
    data.configure_provider('s3', enabled=True, credential_ref='vault:shared/s3', config={'bucket': 'owner-files'}, verified=True)
    data.register_item(
        'file-1', entity_type='file', primary_device_id='owner-device',
        policy='on_demand', copy_allowed=True,
    )
    data.mark_location(
        'file-1', location_type='provider', location_id='s3:object-1',
        provider_id='s3', has_bytes=True, available=True,
    )
    endpoint = route_endpoint(
        data_plane_owner_router(runtime), '/iphone/api/data-plane/providers/{provider_id}/access', 'DELETE',
    )

    context = TrustedRequestContext(
        'owner-device', 'session-fresh', auth_type='browser', reauthenticated_at=time.time(),
    )
    token = set_trusted_request(context)
    try:
        result = endpoint('s3')
        repeated = endpoint('s3')
    finally:
        reset_trusted_request(token)

    assert result['ok'] is True
    assert result['removed'] is True
    assert result['provider']['configured'] is False
    assert result['remote_objects_preserved'] is True
    assert result['vault_credentials_preserved'] is True
    assert 'vault:shared/s3' not in repr(result)
    assert repeated['removed'] is False
    assert data.provider_status('s3')['configured'] is False
    assert data.item('file-1')['locations'][-1]['location_id'] == 's3:object-1'


def test_remove_provider_requires_fresh_admin_and_rejects_local_provider(tmp_path):
    runtime = {
        'settings': SimpleNamespace(data_dir=tmp_path),
        'device_registry': Registry(),
    }
    data = get_data_plane(runtime)
    endpoint = route_endpoint(
        data_plane_owner_router(runtime), '/iphone/api/data-plane/providers/{provider_id}/access', 'DELETE',
    )
    with pytest.raises(HTTPException) as stale:
        token = set_trusted_request(trusted_context())
        try:
            endpoint('s3')
        finally:
            reset_trusted_request(token)
    assert stale.value.status_code == 401

    context = TrustedRequestContext(
        'owner-device', 'session-fresh', auth_type='browser', reauthenticated_at=time.time(),
    )
    token = set_trusted_request(context)
    try:
        with pytest.raises(HTTPException) as local:
            endpoint('local')
        assert local.value.status_code == 409
    finally:
        reset_trusted_request(token)
