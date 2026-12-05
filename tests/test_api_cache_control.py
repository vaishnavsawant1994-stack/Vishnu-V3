from fastapi import FastAPI
from fastapi.testclient import TestClient

from server.api_cache_control import ApiNoStoreMiddleware


def make_app():
    app = FastAPI()
    app.add_middleware(ApiNoStoreMiddleware)

    @app.get('/iphone/api/data-plane/overview')
    @app.get('/web/api/data-plane/overview')
    @app.get('/api/status')
    def api_response():
        return {'ok': True}

    @app.get('/web/home')
    def page_response():
        return {'page': True}

    return app


def test_owner_api_responses_are_private_and_never_cached():
    client = TestClient(make_app())
    for path in ('/iphone/api/data-plane/overview', '/web/api/data-plane/overview', '/api/status'):
        response = client.get(path)
        assert response.status_code == 200
        assert response.headers['cache-control'] == 'private, no-store'
        assert response.headers['pragma'] == 'no-cache'
        assert response.headers['expires'] == '0'


def test_non_api_page_cache_policy_is_not_changed():
    response = TestClient(make_app()).get('/web/home')
    assert response.status_code == 200
    assert 'cache-control' not in response.headers
