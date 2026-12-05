from __future__ import annotations

from fastapi import Cookie, FastAPI, HTTPException, Request, Response
from fastapi.testclient import TestClient

from security.pwa_sessions import PwaSessionStore
from security.request_context import current_trusted_request
from devices.registry import DeviceRegistry
from server.local_direct_home import (
    direct_home_allowed, direct_home_configuration_allowed, local_bootstrap_allowed,
    revoke_stale_direct_home_devices,
)
from server.pwa_session_middleware import PwaSessionMiddleware
from server.web_path_compat import CanonicalWebPathMiddleware


class Devices:
    def __init__(self):
        self.active = {'device-1'}

    def is_active(self, device_id):
        return device_id in self.active


def make_client(tmp_path):
    sessions = PwaSessionStore(tmp_path / 'pwa-sessions.sqlite3', ttl_seconds=600)
    devices = Devices()
    app = FastAPI()
    app.add_middleware(
        PwaSessionMiddleware,
        sessions=sessions,
        device_registry=devices,
        cookie_max_age=600,
    )

    @app.post('/iphone/api/access/password/login')
    def login(response: Response):
        response.set_cookie('pa_device', 'device-1', httponly=True, secure=True, samesite='strict', path='/iphone')
        response.set_cookie('pa_token', 'device-bearer', httponly=True, secure=True, samesite='strict', path='/iphone')
        return {'ok': True}

    @app.get('/iphone/api/protected')
    def protected(request: Request):
        context = current_trusted_request()
        return {
            'session_id': context.session_id if context else None,
            'device_id': context.device_id if context else None,
            'reauthenticated_at': context.reauthenticated_at if context else None,
        }

    @app.get('/iphone/ui-bundle.js')
    def ui_bundle():
        return Response('window.vishnuUiBundle = true;', media_type='application/javascript')

    @app.get('/iphone/ui-bundle.css')
    def ui_styles():
        return Response('body { color: white; }', media_type='text/css')

    @app.post('/iphone/api/logout')
    def logout(response: Response):
        response.delete_cookie('pa_device', path='/iphone')
        response.delete_cookie('pa_token', path='/iphone')
        return {'ok': True}

    return TestClient(app, base_url='https://testserver'), sessions, devices


def test_device_bearer_alone_cannot_access_protected_pwa_api(tmp_path):
    client, _, _ = make_client(tmp_path)
    client.cookies.set('pa_device', 'device-1', path='/iphone')
    client.cookies.set('pa_token', 'stolen-device-bearer', path='/iphone')

    response = client.get('/iphone/api/protected')
    assert response.status_code == 401
    assert response.json()['detail']['code'] == 'session_expired'


def test_signed_out_shell_can_load_static_ui_bundles_but_not_owner_api(tmp_path):
    client, _, _ = make_client(tmp_path)

    assert client.get('/iphone/ui-bundle.js').status_code == 200
    assert client.get('/iphone/ui-bundle.css').status_code == 200
    assert client.get('/iphone/api/protected.js').status_code == 401


def test_login_issues_server_session_and_binds_request_context(tmp_path):
    client, sessions, _ = make_client(tmp_path)
    login = client.post('/iphone/api/access/password/login')
    assert login.status_code == 200
    assert client.cookies.get('pa_session')

    protected = client.get('/iphone/api/protected')
    assert protected.status_code == 200
    payload = protected.json()
    assert payload['device_id'] == 'device-1'
    assert payload['session_id']
    assert payload['reauthenticated_at'] is not None
    assert sessions.get(payload['session_id']) is not None


def test_logout_revokes_server_side_session(tmp_path):
    client, sessions, _ = make_client(tmp_path)
    client.post('/iphone/api/access/password/login')
    protected = client.get('/iphone/api/protected').json()
    session_id = protected['session_id']

    logout = client.post('/iphone/api/logout')
    assert logout.status_code == 200
    assert sessions.get(session_id) is None
    assert client.get('/iphone/api/protected').status_code == 401


def test_device_revocation_invalidates_existing_browser_session(tmp_path):
    client, sessions, devices = make_client(tmp_path)
    client.post('/iphone/api/access/password/login')
    session_id = client.get('/iphone/api/protected').json()['session_id']
    devices.active.remove('device-1')

    response = client.get('/iphone/api/protected')
    assert response.status_code == 401
    assert response.json()['detail']['code'] == 'device_revoked'
    assert sessions.get(session_id) is None


class IncompleteSetup:
    ready = False


def _direct_home_client(tmp_path, *, enabled=True, bind_host='127.0.0.1', allow_insecure=True):
    sessions = PwaSessionStore(tmp_path / 'direct-pwa-sessions.sqlite3', ttl_seconds=600)
    devices = DeviceRegistry(tmp_path / 'direct-devices.sqlite3')
    device, token = devices.enroll('Local Direct Home (development only)', 'local-direct-home-dev')
    devices.set_permissions(device['id'], devices.OWNER_SCOPES)
    app = FastAPI()
    app.add_middleware(
        PwaSessionMiddleware,
        sessions=sessions,
        device_registry=devices,
        cookie_max_age=600,
        first_run_setup=IncompleteSetup(),
        cookie_secure=False,
        direct_home_device=(device['id'], token),
        direct_home_enabled=enabled,
        direct_home_bind_host=bind_host,
        direct_home_allow_insecure=allow_insecure,
    )

    @app.get('/iphone/')
    def home():
        return {'page': 'home'}

    @app.get('/iphone/api/protected')
    def protected():
        context = current_trusted_request()
        return {'device_id': context.device_id, 'session_id': context.session_id}

    @app.get('/iphone/api/device-protected')
    def device_protected(
        pa_device: str | None = Cookie(default=None),
        pa_token: str | None = Cookie(default=None),
    ):
        if not pa_device or not pa_token or not devices.authenticate(pa_device, pa_token):
            raise HTTPException(401, 'trusted device required')
        return {'device_id': pa_device}

    return TestClient(app, base_url='http://127.0.0.1', client=('127.0.0.1', 50000)), sessions, devices, device, token


def test_opt_in_loopback_direct_home_bootstraps_a_revocable_device_session(tmp_path):
    client, sessions, devices, device, token = _direct_home_client(tmp_path)

    home = client.get('/iphone/')
    assert home.status_code == 200
    assert client.cookies.get('pa_device') == device['id']
    assert client.cookies.get('pa_token') == token
    assert client.cookies.get('pa_session')

    protected = client.get('/iphone/api/protected')
    assert protected.status_code == 200
    assert protected.json()['device_id'] == device['id']
    assert sessions.get(protected.json()['session_id']) is not None
    assert devices.authenticate(device['id'], token)
    assert client.get('/iphone/api/device-protected').json() == {'device_id': device['id']}


def test_web_alias_bootstraps_direct_home_before_the_first_protected_request(tmp_path):
    sessions = PwaSessionStore(tmp_path / 'web-direct-pwa-sessions.sqlite3', ttl_seconds=600)
    devices = DeviceRegistry(tmp_path / 'web-direct-devices.sqlite3')
    device, token = devices.enroll('Local Direct Home (development only)', 'local-direct-home-dev')
    devices.set_permissions(device['id'], devices.OWNER_SCOPES)
    app = FastAPI()
    # Exercise the ordering where the session middleware sees /web before the
    # canonical path middleware rewrites it for FastAPI routing.
    app.add_middleware(
        CanonicalWebPathMiddleware,
    )
    app.add_middleware(
        PwaSessionMiddleware,
        sessions=sessions,
        device_registry=devices,
        cookie_max_age=600,
        first_run_setup=IncompleteSetup(),
        cookie_secure=False,
        direct_home_device=(device['id'], token),
        direct_home_enabled=True,
        direct_home_bind_host='127.0.0.1',
        direct_home_allow_insecure=True,
    )

    @app.get('/iphone/')
    def home():
        return {'page': 'home'}

    @app.get('/iphone/api/protected')
    def protected():
        context = current_trusted_request()
        return {'device_id': context.device_id, 'session_id': context.session_id}

    client = TestClient(app, base_url='http://127.0.0.1', client=('127.0.0.1', 50000))
    home = client.get('/web/')
    assert home.status_code == 200
    assert client.cookies.get('pa_device') == device['id']
    assert client.cookies.get('pa_token') == token
    assert client.cookies.get('pa_session')

    protected = client.get('/web/api/protected')
    assert protected.status_code == 200
    assert protected.json()['device_id'] == device['id']
    assert sessions.get(protected.json()['session_id']) is not None


def test_web_alias_keeps_direct_home_locked_when_the_opt_in_is_disabled(tmp_path):
    sessions = PwaSessionStore(tmp_path / 'web-locked-pwa-sessions.sqlite3', ttl_seconds=600)
    devices = DeviceRegistry(tmp_path / 'web-locked-devices.sqlite3')
    device, token = devices.enroll('Local Direct Home (development only)', 'local-direct-home-dev')
    devices.set_permissions(device['id'], devices.OWNER_SCOPES)
    app = FastAPI()
    app.add_middleware(CanonicalWebPathMiddleware)
    app.add_middleware(
        PwaSessionMiddleware,
        sessions=sessions,
        device_registry=devices,
        cookie_max_age=600,
        first_run_setup=IncompleteSetup(),
        cookie_secure=False,
        direct_home_device=(device['id'], token),
        direct_home_enabled=False,
        direct_home_bind_host='127.0.0.1',
        direct_home_allow_insecure=True,
    )

    @app.get('/iphone/')
    def home():
        return {'page': 'home'}

    @app.get('/iphone/api/protected')
    def protected():
        return {'ok': True}

    client = TestClient(app, base_url='http://127.0.0.1', client=('127.0.0.1', 50000))
    assert client.get('/web/').status_code == 200
    assert client.cookies.get('pa_session') is None
    assert client.get('/web/api/protected').status_code == 401


def test_direct_home_is_locked_out_when_opt_in_or_loopback_bind_is_missing(tmp_path):
    disabled, *_ = _direct_home_client(tmp_path / 'disabled', enabled=False)
    exposed_bind, *_ = _direct_home_client(tmp_path / 'public-bind', bind_host='0.0.0.0')
    secure_flag_missing, *_ = _direct_home_client(tmp_path / 'https-only', allow_insecure=False)

    assert disabled.get('/iphone/').status_code == 200
    assert disabled.get('/iphone/api/protected').status_code == 401
    assert exposed_bind.get('/iphone/').status_code == 200
    assert exposed_bind.get('/iphone/api/protected').status_code == 401
    assert secure_flag_missing.get('/iphone/').status_code == 200
    assert secure_flag_missing.get('/iphone/api/protected').status_code == 401


def test_direct_home_forwarded_proxy_requests_never_receive_a_synthetic_session(tmp_path):
    client, *_ = _direct_home_client(tmp_path)

    for name in ('forwarded', 'via', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto',
                 'x-real-ip', 'cf-connecting-ip', 'true-client-ip'):
        response = client.get('/iphone/', headers={name: '127.0.0.1'})
        assert response.status_code == 200
        assert client.cookies.get('pa_session') is None, f'{name} must not enable Direct Home'
        protected = client.get('/iphone/api/protected', headers={name: '127.0.0.1'})
        assert protected.status_code == 401, f'{name} must not bypass the protected-route session gate'


def test_direct_home_gate_requires_loopback_peer_and_rejects_proxy_headers():
    from starlette.requests import Request

    def request(client, headers=()):
        scope = {
            'type': 'http', 'method': 'GET', 'path': '/iphone/',
            'headers': [(key.lower().encode(), value.encode()) for key, value in headers],
            'client': (client, 50000), 'server': ('127.0.0.1', 8771),
            'scheme': 'http', 'query_string': b'',
        }
        return Request(scope)

    kwargs = {'enabled': True, 'bind_host': '127.0.0.1', 'allow_insecure': True}
    assert direct_home_allowed(request('127.0.0.1'), **kwargs)
    assert not direct_home_allowed(request('192.0.2.5'), **kwargs)
    for header in ('x-forwarded-for', 'x-forwarded-prefix', 'via', 'x-real-ip',
                   'cf-connecting-ip', 'true-client-ip', 'x-original-url'):
        assert not direct_home_allowed(request('127.0.0.1', [(header, '127.0.0.1')]), **kwargs), header
    assert not direct_home_allowed(request('127.0.0.1'), **{**kwargs, 'enabled': False})


def test_direct_home_configuration_is_locked_out_on_hosted_runtime():
    base = {'enabled': True, 'bind_host': '127.0.0.1', 'allow_insecure': True}
    assert direct_home_configuration_allowed(**base, hosted_runtime=False)
    assert not direct_home_configuration_allowed(**base, hosted_runtime=True)
    assert not direct_home_configuration_allowed(**base, hosted_runtime=False, cloud_runtime_enabled=True)
    assert not direct_home_configuration_allowed(**{**base, 'bind_host': '0.0.0.0'}, hosted_runtime=False)
    assert not direct_home_configuration_allowed(**{**base, 'enabled': False}, hosted_runtime=False)
    assert not direct_home_configuration_allowed(**{**base, 'allow_insecure': False}, hosted_runtime=False)


def test_startup_revokes_only_previous_direct_home_device_and_keeps_owner_data(tmp_path):
    sessions = PwaSessionStore(tmp_path / 'pwa-sessions.sqlite3', ttl_seconds=600)
    devices = DeviceRegistry(tmp_path / 'devices.sqlite3')
    direct_device, _ = devices.enroll('Local Direct Home (development only)', 'local-direct-home-dev')
    owner_device, _ = devices.enroll('Owner laptop', 'windows')
    _, direct_session = sessions.issue(direct_device['id'], reauthenticated=True)
    _, owner_session = sessions.issue(owner_device['id'], reauthenticated=True)

    revoked = revoke_stale_direct_home_devices(devices, sessions)

    assert revoked == (direct_device['id'],)
    assert not devices.is_active(direct_device['id'])
    assert sessions.get(direct_session.id) is None
    assert devices.is_active(owner_device['id'])
    assert sessions.get(owner_session.id) is not None
    records = {row['id']: row for row in devices.list()}
    assert set(records) == {direct_device['id'], owner_device['id']}, 'revocation must retain device records'
    assert (tmp_path / 'devices.sqlite3').is_file()
    assert (tmp_path / 'pwa-sessions.sqlite3').is_file()


def test_secretless_bootstrap_is_locked_out_on_hosted_cloud_and_forwarded_requests():
    from starlette.requests import Request

    def request(client='127.0.0.1', headers=()):
        scope = {
            'type': 'http', 'method': 'GET', 'path': '/iphone/api/access/options',
            'headers': [(key.lower().encode(), value.encode()) for key, value in headers],
            'client': (client, 50000), 'server': ('127.0.0.1', 8771),
            'scheme': 'http', 'query_string': b'',
        }
        return Request(scope)

    base = {
        'allow_insecure': True,
        'bind_host': '127.0.0.1',
        'hosted_runtime': False,
        'cloud_runtime_enabled': False,
    }
    assert local_bootstrap_allowed(request(), **base)
    assert not local_bootstrap_allowed(request(), **{**base, 'hosted_runtime': True})
    assert not local_bootstrap_allowed(request(), **{**base, 'cloud_runtime_enabled': True})
    assert not local_bootstrap_allowed(request(), **{**base, 'bind_host': '0.0.0.0'})
    assert not local_bootstrap_allowed(request('192.0.2.10'), **base)
    for header in ('forwarded', 'via', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto',
                   'x-real-ip', 'cf-connecting-ip', 'true-client-ip'):
        assert not local_bootstrap_allowed(request(headers=[(header, '127.0.0.1')]), **base), header
