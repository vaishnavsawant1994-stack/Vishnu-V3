from __future__ import annotations

import base64
import time

from fastapi import FastAPI, Response
from fastapi.testclient import TestClient

from security.owner_access import OwnerAccessStore
from security.pwa_sessions import PwaSessionStore
from server.pwa_security import pwa_security_router
from server.pwa_session_middleware import PwaSessionMiddleware


class Devices:
    def is_active(self, device_id):
        return device_id == 'device-1'


class AdminDevices(Devices):
    def is_active(self, device_id):
        return device_id in {'device-1', 'device-2'}

    def authorize(self, device_id, scope):
        return device_id == 'device-1' and scope in {'device:read', 'device:admin'}

    def list(self):
        return [
            {'id': 'device-1', 'name': 'Owner browser', 'platform': 'web-pwa', 'revoked': 0},
            {'id': 'device-2', 'name': 'Travel phone', 'platform': 'ios', 'revoked': 0},
        ]


class TurnProbe:
    def __init__(self):
        self.cancelled_sessions = []

    def cancel_session_turns(self, session_id, *, reason='session_revoked'):
        self.cancelled_sessions.append((session_id, reason))
        return 1


class AutomationProbe:
    def __init__(self):
        self.cancelled_sessions = []

    def cancel_session_runs(self, session_id, *, reason='session_revoked'):
        self.cancelled_sessions.append((session_id, reason))
        return 1


class EventProbe:
    def __init__(self):
        self.emitted = []

    def emit(self, name, **payload):
        self.emitted.append((name, payload))


def make_client(tmp_path, *, cross_device_admin=False):
    sessions = PwaSessionStore(
        tmp_path / 'pwa-sessions.sqlite3', ttl_seconds=600,
        native_client_redirects={'test-native': ['https://testserver/native-callback']},
    )
    owner = OwnerAccessStore(tmp_path / 'owner-access.sqlite3')
    owner.set_password('correct horse battery staple')
    devices = AdminDevices() if cross_device_admin else Devices()
    app = FastAPI()
    app.add_middleware(PwaSessionMiddleware, sessions=sessions, device_registry=devices, cookie_max_age=600)

    @app.post('/iphone/api/access/password/login')
    def login(response: Response):
        response.set_cookie('pa_device', 'device-1', secure=True, httponly=True, samesite='strict', path='/iphone')
        response.set_cookie('pa_token', 'device-bearer', secure=True, httponly=True, samesite='strict', path='/iphone')
        return {'ok': True}

    turns = TurnProbe()
    automations = AutomationProbe()
    events = EventProbe()
    router_runtime = {'pwa_sessions': sessions, 'owner_access': owner, 'executor': turns,
                      'automations': automations, 'events': events}
    if cross_device_admin:
        router_runtime['device_registry'] = devices
    app.include_router(pwa_security_router(router_runtime))
    app.state.events = events
    return TestClient(app, base_url='https://testserver'), sessions, automations, turns


def exchange_native_session(client, sessions, scopes):
    verifier = 'a' * 48
    redirect_uri = 'https://testserver/native-callback'
    authorization = client.post('/iphone/api/native/sessions/authorize', json={
        'client_id': 'test-native', 'redirect_uri': redirect_uri,
        'code_challenge': sessions._pkce_challenge(verifier), 'scopes': scopes,
    })
    assert authorization.status_code == 200
    exchange = client.post('/iphone/api/native/sessions/exchange', json={
        'client_id': 'test-native', 'redirect_uri': redirect_uri,
        'code': authorization.json()['code'], 'code_verifier': verifier,
    })
    assert exchange.status_code == 200
    result = exchange.json()
    return {'Authorization': 'Bearer ' + result['access_token']}, result['session_id']


def test_password_reauth_updates_only_current_session(tmp_path):
    client, sessions, _, _ = make_client(tmp_path)
    client.post('/iphone/api/access/password/login')
    current = client.get('/iphone/api/sessions').json()['current_session_id']
    before = sessions.get(current).reauthenticated_at

    bad = client.post('/iphone/api/access/reauth/password', json={'password': 'wrong'})
    assert bad.status_code == 401

    good = client.post('/iphone/api/access/reauth/password', json={'password': 'correct horse battery staple'})
    assert good.status_code == 200
    assert sessions.get(current).reauthenticated_at >= before


def test_passkey_removal_requires_fresh_owner_reauthentication(tmp_path):
    client, sessions, _automations, _turns = make_client(tmp_path)
    owner = OwnerAccessStore(tmp_path / 'owner-access.sqlite3')
    credential_id = b'credential-for-removal'
    owner.save_passkey(credential_id, b'public-key', 0, 'Laptop passkey')
    encoded = base64.urlsafe_b64encode(credential_id).decode().rstrip('=')

    client.post('/iphone/api/access/password/login')
    current_session_id = client.get('/iphone/api/sessions').json()['current_session_id']
    sessions.mark_reauthenticated(current_session_id, at=time.time() - 1000)
    path = '/iphone/api/access/passkeys/' + encoded
    stale = client.delete(path)
    assert stale.status_code == 401
    assert len(owner.passkeys()) == 1

    assert client.post(
        '/iphone/api/access/reauth/password',
        json={'password': 'correct horse battery staple'},
    ).status_code == 200
    removed = client.delete(path)
    assert removed.status_code == 200
    assert removed.json() == {'removed': True, 'remaining': 0}
    assert owner.passkeys() == []
    event_name, event = client.app.state.events.emitted[-1]
    assert event_name == 'owner.passkey.removed'
    assert event['event_id']
    assert event['device_id'] == 'device-1'
    assert 'passkey_name' not in event


def test_session_list_and_revoke_others_are_device_scoped(tmp_path):
    client, sessions, _, _ = make_client(tmp_path)
    client.post('/iphone/api/access/password/login')
    current = client.get('/iphone/api/sessions').json()['current_session_id']
    _, other = sessions.issue('device-1')
    _, foreign = sessions.issue('device-2')

    listing = client.get('/iphone/api/sessions').json()
    ids = {row['id'] for row in listing['sessions']}
    assert listing['scope'] == 'current_device'
    assert current in ids and other.id in ids
    assert foreign.id not in ids
    assert next(row for row in listing['sessions'] if row['id'] == other.id)['kind'] == 'browser'

    result = client.post('/iphone/api/sessions/revoke-others').json()
    assert result['revoked'] == 1
    assert sessions.get(current) is not None
    assert sessions.get(other.id) is None
    assert len(sessions.active_for_device('device-2')) == 1
    assert client.app.state.events.emitted == [
        ('owner.session.revoked', {
            'event_id': other.id, 'session_id': other.id, 'device_id': 'device-1',
            'session_kind': 'browser', 'remote': False,
        }),
    ]


def test_cannot_revoke_session_from_another_device(tmp_path):
    client, sessions, _, _ = make_client(tmp_path)
    client.post('/iphone/api/access/password/login')
    _, foreign = sessions.issue('device-2')

    response = client.post(f'/iphone/api/sessions/{foreign.id}/revoke')
    assert response.status_code == 404
    assert sessions.get(foreign.id) is not None


def test_owner_device_can_list_and_revoke_remote_session_after_fresh_reauthentication(tmp_path):
    client, sessions, automations, turns = make_client(tmp_path, cross_device_admin=True)
    client.post('/iphone/api/access/password/login')
    current = client.get('/iphone/api/sessions').json()['current_session_id']
    _, remote = sessions.issue('device-2')

    listing = client.get('/iphone/api/sessions').json()
    remote_row = next(row for row in listing['sessions'] if row['id'] == remote.id)
    assert listing['scope'] == 'all_trusted_devices'
    assert remote_row['same_device'] is False
    assert remote_row['device_name'] == 'Travel phone'
    assert remote_row['device_platform'] == 'ios'
    assert 'device_id' not in remote_row

    sessions.mark_reauthenticated(current, at=time.time() - 1000)
    stale = client.post(f'/iphone/api/sessions/{remote.id}/revoke')
    assert stale.status_code == 401
    assert stale.json()['detail']['code'] == 'reauthentication_required'
    assert sessions.get(remote.id) is not None

    verified = client.post(
        '/iphone/api/access/reauth/password',
        json={'password': 'correct horse battery staple'},
    )
    assert verified.status_code == 200
    revoked = client.post(f'/iphone/api/sessions/{remote.id}/revoke')
    assert revoked.status_code == 200
    assert revoked.json()['revoked'] == remote.id
    assert sessions.get(remote.id) is None
    assert turns.cancelled_sessions == [(remote.id, 'session_revoked')]
    assert automations.cancelled_sessions == [(remote.id, 'session_revoked')]
    event_name, event = client.app.state.events.emitted[-1]
    assert event_name == 'owner.session.revoked'
    assert event['event_id'] == remote.id
    assert event['session_id'] == remote.id
    assert event['device_id'] == 'device-2'


def test_native_admin_session_can_manage_remote_sessions_after_password_reauthentication(tmp_path):
    client, sessions, automations, turns = make_client(tmp_path, cross_device_admin=True)
    client.post('/iphone/api/access/password/login')
    current_browser = client.get('/iphone/api/sessions').json()['current_session_id']
    _, remote = sessions.issue('device-2')
    bearer, native_id = exchange_native_session(client, sessions, ['device:read', 'device:admin'])

    listing = client.get('/iphone/api/sessions', headers=bearer)
    assert listing.status_code == 200
    assert listing.json()['scope'] == 'all_trusted_devices'
    assert listing.json()['current_session_id'] == native_id
    assert current_browser in {row['id'] for row in listing.json()['sessions']}

    sessions.mark_reauthenticated(native_id, at=time.time() - 1000)
    stale = client.post(f'/iphone/api/sessions/{remote.id}/revoke', headers=bearer)
    assert stale.status_code == 401
    assert sessions.get(remote.id) is not None
    verified = client.post('/iphone/api/native/sessions/reauth', json={
        'password': 'correct horse battery staple',
    }, headers=bearer)
    assert verified.status_code == 200
    revoked = client.post(f'/iphone/api/sessions/{remote.id}/revoke', headers=bearer)
    assert revoked.status_code == 200
    assert sessions.get(remote.id) is None
    assert turns.cancelled_sessions == [(remote.id, 'session_revoked')]
    assert automations.cancelled_sessions == [(remote.id, 'session_revoked')]


def test_native_read_only_session_cannot_list_or_revoke_remote_sessions(tmp_path):
    client, sessions, _, _ = make_client(tmp_path, cross_device_admin=True)
    client.post('/iphone/api/access/password/login')
    _, remote = sessions.issue('device-2')
    bearer, native_id = exchange_native_session(client, sessions, ['device:read'])

    listing = client.get('/iphone/api/sessions', headers=bearer)
    assert listing.status_code == 200
    assert listing.json()['scope'] == 'current_device'
    assert native_id in {row['id'] for row in listing.json()['sessions']}
    assert remote.id not in {row['id'] for row in listing.json()['sessions']}

    denied = client.post(f'/iphone/api/sessions/{remote.id}/revoke', headers=bearer)
    assert denied.status_code == 404
    assert sessions.get(remote.id) is not None


def test_stage8_session_revocation_cancels_bound_automation(tmp_path):
    client, sessions, automations, turns = make_client(tmp_path)
    client.post('/iphone/api/access/password/login')
    current = client.get('/iphone/api/sessions').json()['current_session_id']
    _, other = sessions.issue('device-1')

    response = client.post(f'/iphone/api/sessions/{other.id}/revoke')
    assert response.status_code == 200
    assert response.json()['cancelled_turns'] == 1
    assert response.json()['cancelled_workflows'] == 1
    assert turns.cancelled_sessions == [(other.id, 'session_revoked')]
    assert automations.cancelled_sessions == [(other.id, 'session_revoked')]
    assert sessions.get(current) is not None
