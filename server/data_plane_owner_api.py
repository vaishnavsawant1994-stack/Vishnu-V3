from __future__ import annotations

import time
from typing import Literal

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, ConfigDict

from data_plane.runtime import get_data_plane
from security.request_context import current_trusted_request


class DataPlaneSettingsUpdate(BaseModel):
    model_config = ConfigDict(extra='forbid')
    default_policy: Literal['device_only', 'progress_only', 'sync_everywhere', 'on_demand']
    entity_type_policies: dict[str, Literal['device_only', 'progress_only', 'sync_everywhere', 'on_demand']] | None = None


SUPPORTED_ENTITY_POLICY_TYPES = frozenset({
    'file', 'knowledge_document', 'memory', 'product', 'project', 'project_file',
    'project_milestone', 'project_task', 'sensorium_episode',
})
FIXED_ENTITY_POLICY_TYPES = {'sensorium_episode': 'device_only'}


class DataPlaneProviderAccessUpdate(BaseModel):
    model_config = ConfigDict(extra='forbid')
    enabled: bool


def safe_provider_projection(item: dict) -> dict:
    """Return owner-useful provider state without credential or arbitrary config data."""
    config = item.get('config') if isinstance(item.get('config'), dict) else {}
    safe_config_keys = ('account_label', 'destination', 'bucket', 'database', 'region')
    destination = {key: config.get(key) for key in safe_config_keys if config.get(key) not in (None, '')}
    category = str(item.get('category') or '')
    capabilities = []
    if 'files' in category:
        capabilities.append('files')
    if 'database' in category:
        capabilities.append('database')
    if 'backup' in category:
        capabilities.append('encrypted_backup')
    if not capabilities and item.get('provider_id') == 'local':
        capabilities.append('local_storage')
    configured = bool(item.get('configured')) or item.get('provider_id') == 'local'
    available = bool(item.get('available')) or item.get('provider_id') == 'local'
    can_enable = configured and (
        bool(item.get('credential_ref'))
        or item.get('credential_kind') in {'managed', 'native_bridge'}
    ) and item.get('provider_id') != 'local'
    return {
        'provider_id': item.get('provider_id'),
        'label': item.get('label') or item.get('provider_id'),
        'category': item.get('category'),
        'cloud': bool(item.get('cloud')),
        'credential_kind': item.get('credential_kind'),
        'configured': configured,
        'can_enable': can_enable,
        'enabled': bool(item.get('enabled')) if item.get('provider_id') != 'local' else True,
        'available': available,
        'effective': available,
        'verified_at': item.get('verified_at'),
        'notes': item.get('notes') or '',
        'capabilities': capabilities,
        'destination': destination,
        'consent_state': 'configured' if configured else 'not_connected',
        'encryption_statement': 'Credentials and secret values are never returned. Remote bytes remain subject to the canonical Data Plane transport and envelope protections.',
        'last_sync_at': None,
        'last_error': item.get('reason'),
    }


def data_plane_owner_router(runtime):
    """Owner-safe view and limited settings for Vishnu's canonical Data Plane."""
    router = APIRouter(prefix='/iphone/api/data-plane', tags=['data-plane-owner'])
    registry = runtime['device_registry']

    def require_owner(scope: str):
        context = current_trusted_request()
        if context is None:
            raise HTTPException(401, 'Trusted owner session required')
        if not registry.is_active(context.device_id):
            raise HTTPException(401, 'Trusted device is revoked')
        if context.auth_type == 'native' and (context.scopes is None or scope not in context.scopes):
            raise HTTPException(403, f'This native session is not scoped for {scope}')
        if not registry.authorize(context.device_id, scope):
            raise HTTPException(403, f'This device is not permitted to use {scope}')
        return context

    def manager():
        value = get_data_plane(runtime)
        if value is None:
            raise HTTPException(503, 'Local-first storage authority is unavailable')
        return value

    def require_fresh_owner(context, action: str):
        ttl = int(getattr(runtime.get('executor'), 'reauth_ttl_seconds', 300) or 300)
        ttl = max(30, min(ttl, 900))
        try:
            age = time.time() - float(context.reauthenticated_at)
        except (TypeError, ValueError):
            age = ttl + 1
        if age < 0 or age > ttl:
            raise HTTPException(401, {
                'code': 'reauthentication_required',
                'message': f'Fresh owner verification is required to {action}.',
            })

    @router.get('/overview')
    def overview(response: Response):
        response.headers['Cache-Control'] = 'no-store, private'
        require_owner('device:read')
        data = manager()
        details = data.diagnostics()
        return {
            'settings': data.settings(),
            'counts': {
                'items': int(details.get('items', 0)),
                'locations': int(details.get('locations', 0)),
                'pending_events': int(details.get('events', 0)),
                'conflicts': int(details.get('conflicts', 0)),
            },
            'providers': [safe_provider_projection(item) for item in data.provider_inventory()],
        }

    @router.get('/providers/{provider_id}')
    def provider_detail(provider_id: str, response: Response):
        response.headers['Cache-Control'] = 'no-store, private'
        require_owner('device:read')
        data = manager()
        try:
            item = data.provider_status(provider_id)
        except KeyError as exc:
            raise HTTPException(404, 'Storage provider not found') from exc
        return {'provider': safe_provider_projection(item)}

    @router.put('/settings')
    def update_settings(body: DataPlaneSettingsUpdate):
        require_owner('device:admin')
        data = manager()
        if body.entity_type_policies is not None:
            unknown = sorted(set(body.entity_type_policies) - SUPPORTED_ENTITY_POLICY_TYPES)
            if unknown:
                raise HTTPException(422, f'Unsupported entity type policy: {unknown[0]}')
            for entity_type, fixed_policy in FIXED_ENTITY_POLICY_TYPES.items():
                selected_policy = body.entity_type_policies.get(entity_type)
                if selected_policy is not None and selected_policy != fixed_policy:
                    raise HTTPException(422, f'{entity_type} storage is fixed to {fixed_policy} by privacy controls')
        try:
            # This is the default for newly governed objects. Existing object
            # residency is unchanged and requires its owning domain's migration flow.
            return {'settings': data.update_settings(
                default_policy=body.default_policy,
                entity_type_policies=body.entity_type_policies,
            )}
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc

    @router.patch('/providers/{provider_id}/access')
    def update_provider_access(provider_id: str, body: DataPlaneProviderAccessUpdate):
        context = require_owner('device:admin')
        require_fresh_owner(context, 'change storage provider access')
        data = manager()
        try:
            status = data.provider_status(provider_id)
        except KeyError as exc:
            raise HTTPException(404, 'Storage provider not found') from exc
        if provider_id == 'local':
            raise HTTPException(409, 'Local storage cannot be disabled')
        if not status.get('configured'):
            raise HTTPException(409, 'Connect this storage provider in Apps & Tools before enabling it')
        if body.enabled and not status.get('credential_ref') and status.get('credential_kind') not in {'managed', 'native_bridge'}:
            raise HTTPException(409, 'Storage provider credentials are unavailable; reconnect it in Apps & Tools')
        if body.enabled and not data.settings().get('cloud_enabled'):
            raise HTTPException(409, 'Enable online storage in Data & Storage before enabling a provider')
        try:
            updated = data.configure_provider(
                provider_id,
                enabled=body.enabled,
                credential_ref=status.get('credential_ref'),
                config=status.get('config') or {},
                verified=False,
            )
        except (PermissionError, ValueError) as exc:
            raise HTTPException(409, str(exc)) from exc
        memory = runtime.get('memory')
        if memory is not None and callable(getattr(memory, 'audit', None)):
            memory.audit('data-plane', 'storage.provider_access_changed', {
                'provider_id': provider_id,
                'enabled': bool(body.enabled),
                'device_id': context.device_id,
            })
        return {
            'ok': True,
            'requires_verification': bool(body.enabled),
            'provider': safe_provider_projection(updated),
        }

    @router.delete('/providers/{provider_id}/access')
    def remove_provider_configuration(provider_id: str):
        context = require_owner('device:admin')
        require_fresh_owner(context, 'remove this storage provider from the Data Plane')
        data = manager()
        try:
            removed = data.remove_provider_configuration(provider_id)
            provider = data.provider_status(provider_id)
        except KeyError as exc:
            raise HTTPException(404, 'Storage provider not found') from exc
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc
        memory = runtime.get('memory')
        if removed and memory is not None and callable(getattr(memory, 'audit', None)):
            memory.audit('data-plane', 'storage.provider_configuration_removed', {
                'provider_id': provider_id,
                'device_id': context.device_id,
            })
        return {
            'ok': True,
            'removed': removed,
            'provider': safe_provider_projection(provider),
            'remote_objects_preserved': True,
            'vault_credentials_preserved': True,
        }

    @router.post('/providers/{provider_id}/verify')
    def verify_provider(provider_id: str):
        context = require_owner('device:admin')
        require_fresh_owner(context, 'test a storage connection')
        data = manager()
        try:
            status = data.provider_status(provider_id)
        except KeyError as exc:
            raise HTTPException(404, 'Storage provider not found') from exc
        if not status.get('configured') or not status.get('enabled'):
            raise HTTPException(409, 'Connect and enable this storage provider before testing it')
        store = runtime.get('data_plane_provider_store')
        if store is None:
            raise HTTPException(503, 'Storage provider verification is unavailable on this runtime')
        memory = runtime.get('memory')
        try:
            # Provider adapters perform a read-only identity/endpoint probe. Do
            # not return provider account identifiers, credentials or response data.
            store.verify_provider(provider_id)
            data.configure_provider(
                provider_id,
                enabled=bool(status.get('enabled')),
                credential_ref=status.get('credential_ref'),
                config=status.get('config') or {},
                verified=True,
            )
            if memory is not None and callable(getattr(memory, 'audit', None)):
                memory.audit('data-plane', 'storage.provider_verified', {
                    'provider_id': provider_id, 'device_id': context.device_id,
                })
        except Exception as exc:
            if memory is not None and callable(getattr(memory, 'audit', None)):
                memory.audit('data-plane', 'storage.provider_verification_failed', {
                    'provider_id': provider_id, 'device_id': context.device_id,
                    'error_type': type(exc).__name__,
                })
            raise HTTPException(502, 'The storage provider could not be verified') from exc
        return {'ok': True, 'provider': safe_provider_projection(data.provider_status(provider_id))}

    return router
