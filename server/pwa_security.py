from __future__ import annotations

import base64
import re
import time
import uuid

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from security.request_context import current_trusted_request


class PasswordReauthBody(BaseModel):
    password: str = Field(min_length=1, max_length=256)


class NativeAuthorizationBody(BaseModel):
    client_id: str = Field(min_length=1, max_length=160)
    redirect_uri: str = Field(min_length=1, max_length=1000)
    code_challenge: str = Field(min_length=43, max_length=128)
    scopes: list[str] = Field(min_length=1, max_length=2)


class NativeExchangeBody(BaseModel):
    code: str = Field(min_length=1, max_length=256)
    code_verifier: str = Field(min_length=43, max_length=128)
    client_id: str = Field(min_length=1, max_length=160)
    redirect_uri: str = Field(min_length=1, max_length=1000)


def pwa_security_router(runtime):
    router = APIRouter(prefix='/iphone/api', tags=['iphone-pwa-security'])
    sessions = runtime['pwa_sessions']
    owner_access = runtime['owner_access']
    events = runtime.get('events')
    # Older isolated router consumers (for example, browser session tests) may
    # construct this router without a device registry. Native authorization is
    # fail-closed in that case while the existing browser session endpoints
    # remain usable.
    devices = runtime.get('device_registry')

    def context():
        current = current_trusted_request()
        if current is None:
            raise HTTPException(401, {
                'code': 'session_expired',
                'message': 'This browser session is missing, expired, or revoked.',
            })
        return current

    def require_fresh_owner_verification(current):
        if current.auth_type not in {'browser', 'native'} or devices is None:
            raise HTTPException(404, 'Session not found')
        if current.auth_type == 'native' and 'device:admin' not in (current.scopes or frozenset()):
            raise HTTPException(404, 'Session not found')
        authorize = getattr(devices, 'authorize', None)
        if not callable(authorize) or not authorize(current.device_id, 'device:admin'):
            raise HTTPException(404, 'Session not found')
        ttl = int(getattr(runtime.get('agent_executor'), 'reauth_ttl_seconds', 300) or 300)
        ttl = max(30, min(ttl, 900))
        try:
            age = time.time() - float(current.reauthenticated_at)
        except (TypeError, ValueError):
            age = ttl + 1
        if age < 0 or age > ttl:
            raise HTTPException(401, {
                'code': 'reauthentication_required',
                'message': 'Fresh owner verification is required before managing sessions on another device.',
            })

    def audit(event, current, **payload):
        state = getattr(runtime.get('integrations'), 'state_store', None)
        if state is not None:
            state.audit(event, device_id=current.device_id, session_id=current.session_id,
                        payload=payload)

    def record_session_revocation(current, target, *, method):
        remote = target.device_id != current.device_id
        audit('owner.session.revoked', current, target_session_id=target.id,
              target_device_id=target.device_id, session_kind=target.kind,
              remote=remote, method=method)
        events = runtime.get('events')
        if events is not None:
            events.emit('owner.session.revoked', event_id=target.id,
                        session_id=target.id, device_id=target.device_id,
                        session_kind=target.kind, remote=remote)

    @router.delete('/access/passkeys/{credential_id}')
    def remove_passkey(credential_id: str):
        current = context()
        if current.auth_type != 'browser':
            raise HTTPException(403, 'Passkeys can only be managed from the trusted owner browser')
        ttl = int(getattr(runtime.get('agent_executor'), 'reauth_ttl_seconds', 300) or 300)
        ttl = max(30, min(ttl, 900))
        try:
            age = time.time() - float(current.reauthenticated_at)
        except (TypeError, ValueError):
            age = ttl + 1
        if age < 0 or age > ttl:
            raise HTTPException(401, {
                'code': 'reauthentication_required',
                'message': 'Fresh owner verification is required before removing a passkey.',
            })
        if not re.fullmatch(r'[A-Za-z0-9_-]{8,512}', credential_id):
            raise HTTPException(404, 'Passkey not found')
        try:
            padded = credential_id + '=' * (-len(credential_id) % 4)
            decoded = base64.urlsafe_b64decode(padded.encode('ascii'))
            result = owner_access.remove_passkey(decoded)
        except KeyError as exc:
            raise HTTPException(404, 'Passkey not found') from exc
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc
        audit('owner.passkey.removed', current, passkey_name=result['name'])
        if events is not None:
            events.emit('owner.passkey.removed', event_id=uuid.uuid4().hex, device_id=current.device_id)
        return {'removed': True, 'remaining': result['remaining']}

    @router.post('/access/reauth/password')
    def reauth_password(body: PasswordReauthBody):
        current = context()
        if not owner_access.password_configured():
            raise HTTPException(409, {
                'code': 'password_not_configured',
                'message': 'Owner password re-authentication is not configured.',
            })
        if not owner_access.verify_password(body.password):
            raise HTTPException(401, {
                'code': 'reauthentication_failed',
                'message': 'Owner verification failed.',
            })
        if not sessions.mark_reauthenticated(current.session_id):
            raise HTTPException(401, {
                'code': 'session_expired',
                'message': 'This browser session is no longer active.',
            })
        return {'ok': True, 'session_id': current.session_id}

    @router.post('/native/sessions/authorize')
    def authorize_native(body: NativeAuthorizationBody):
        current = context()
        if current.auth_type != 'browser':
            raise HTTPException(403, 'Only a signed-in owner browser can authorize a native session')
        if devices is None:
            raise HTTPException(503, 'Native authorization is unavailable')
        if not devices.is_active(current.device_id):
            raise HTTPException(401, 'Trusted device is revoked')
        if set(body.scopes) - sessions.NATIVE_SCOPES:
            raise HTTPException(403, 'Requested native permissions are not supported')
        for scope in body.scopes:
            if not devices.authorize(current.device_id, scope):
                raise HTTPException(403, f'This device is not permitted to grant {scope}')
        try:
            code = sessions.create_native_authorization_code(
                browser_session_id=current.session_id, device_id=current.device_id,
                client_id=body.client_id, redirect_uri=body.redirect_uri,
                challenge=body.code_challenge, scopes=body.scopes,
            )
        except PermissionError as exc:
            raise HTTPException(401, str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        audit('native_session.authorization_issued', current,
              client_id=body.client_id, scopes=sorted(set(body.scopes)))
        return {'code': code, 'expires_in': sessions.NATIVE_CODE_TTL_SECONDS,
                'redirect_uri': body.redirect_uri}

    @router.post('/native/sessions/exchange')
    def exchange_native(body: NativeExchangeBody):
        try:
            token, session = sessions.exchange_native_authorization_code(
                code=body.code, verifier=body.code_verifier,
                client_id=body.client_id, redirect_uri=body.redirect_uri,
            )
        except PermissionError as exc:
            raise HTTPException(400, {'code': 'native_authorization_failed',
                                      'message': 'Native authorization could not be completed.'}) from exc
        if not devices.is_active(session.device_id):
            sessions.revoke(session.id)
            raise HTTPException(401, 'The authorizing device is no longer active')
        audit('native_session.created', type('Context', (), {
            'device_id': session.device_id, 'session_id': session.id
        })(), client_id=body.client_id, scopes=list(session.scopes))
        return {'access_token': token, 'token_type': 'Bearer', 'expires_in': int(session.expires_at - session.created_at),
                'session_id': session.id, 'scopes': list(session.scopes)}

    @router.post('/native/sessions/reauth')
    def reauth_native(body: PasswordReauthBody):
        current = context()
        if current.auth_type != 'native':
            raise HTTPException(400, 'A native session is required')
        if not owner_access.password_configured() or not owner_access.verify_password(body.password):
            raise HTTPException(401, 'Owner verification failed')
        if not sessions.mark_reauthenticated(current.session_id):
            raise HTTPException(401, 'Native session is no longer active')
        audit('native_session.reauthenticated', current)
        return {'ok': True, 'session_id': current.session_id}

    @router.post('/native/sessions/logout')
    def logout_native():
        current = context()
        if current.auth_type != 'native':
            raise HTTPException(400, 'A native session is required')
        target = sessions.get(current.session_id)
        if target is not None and sessions.revoke(current.session_id):
            record_session_revocation(current, target, method='native_logout')
        audit('native_session.revoked', current, reason='logout')
        return {'ok': True}

    @router.post('/native/sessions/rotate')
    def rotate_native():
        current = context()
        if current.auth_type != 'native':
            raise HTTPException(400, 'A native session is required')
        try:
            token, session = sessions.rotate_native(current.session_id)
        except PermissionError as exc:
            raise HTTPException(401, 'Native session is expired or revoked') from exc
        audit('native_session.rotated', current)
        return {'access_token': token, 'token_type': 'Bearer',
                'expires_in': int(session.expires_at - session.created_at),
                'session_id': session.id, 'scopes': list(session.scopes)}

    @router.get('/sessions')
    def list_sessions():
        current = context()
        device_admin = bool(
            current.auth_type in {'browser', 'native'}
            and (current.auth_type != 'native' or 'device:admin' in (current.scopes or frozenset()))
            and devices is not None
            and callable(getattr(devices, 'authorize', None))
            and devices.authorize(current.device_id, 'device:admin')
        )
        if device_admin:
            registered = [item for item in devices.list() if not item.get('revoked')]
            device_rows = {item['id']: item for item in registered}
            rows = [row for row in sessions.active_sessions()
                    if row.device_id in device_rows]
        else:
            device_rows = {}
            rows = sessions.active_for_device(current.device_id)
        if not device_admin and devices is not None:
            device_rows = {
                item['id']: item for item in devices.list()
                if item['id'] == current.device_id and not item.get('revoked')
            }
        return {
            'current_session_id': current.session_id,
            'scope': 'all_trusted_devices' if device_admin else 'current_device',
            'sessions': [
                {
                    'id': row.id,
                    'same_device': row.device_id == current.device_id,
                    'device_name': (device_rows.get(row.device_id) or {}).get('name', 'Trusted device'),
                    'device_platform': (device_rows.get(row.device_id) or {}).get('platform', 'unknown'),
                    'created_at': row.created_at,
                    'last_seen_at': row.last_seen_at,
                    'expires_at': row.expires_at,
                    'reauthenticated_at': row.reauthenticated_at,
                    'kind': row.kind,
                    'current': row.id == current.session_id,
                }
                for row in rows
            ],
        }

    @router.post('/sessions/{session_id}/revoke')
    def revoke_session(session_id: str):
        current = context()
        target = sessions.get(session_id)
        if target is None:
            raise HTTPException(404, {
                'code': 'session_not_found',
                'message': 'That session was not found.',
            })
        if target.device_id != current.device_id:
            require_fresh_owner_verification(current)
            if not devices.is_active(target.device_id):
                raise HTTPException(404, {
                    'code': 'session_not_found',
                    'message': 'That session was not found on an active trusted device.',
                })
        if not sessions.revoke(session_id):
            raise HTTPException(404, {'code': 'session_not_found', 'message': 'That session was not found.'})
        record_session_revocation(current, target, method='owner_request')
        executor = runtime.get('executor')
        cancel_session_turns = getattr(executor, 'cancel_session_turns', None)
        cancelled_turns = int(cancel_session_turns(session_id, reason='session_revoked')) if callable(cancel_session_turns) else 0
        automations = runtime.get('automations')
        cancel_session_runs = getattr(automations, 'cancel_session_runs', None)
        cancelled_workflows = int(cancel_session_runs(session_id, reason='session_revoked')) if callable(cancel_session_runs) else 0
        return {'ok': True, 'revoked': session_id, 'current': session_id == current.session_id, 'cancelled_turns': cancelled_turns, 'cancelled_workflows': cancelled_workflows}

    @router.post('/sessions/revoke-others')
    def revoke_other_sessions():
        current = context()
        count = 0
        for row in sessions.active_for_device(current.device_id):
            if row.id != current.session_id and sessions.revoke(row.id):
                count += 1
                record_session_revocation(current, row, method='bulk_same_device')
                executor = runtime.get('executor')
                cancel_session_turns = getattr(executor, 'cancel_session_turns', None)
                if callable(cancel_session_turns):
                    cancel_session_turns(row.id, reason='session_revoked')
                automations = runtime.get('automations')
                cancel_session_runs = getattr(automations, 'cancel_session_runs', None)
                if callable(cancel_session_runs):
                    cancel_session_runs(row.id, reason='session_revoked')
        return {'ok': True, 'revoked': count, 'current_session_id': current.session_id}

    return router
