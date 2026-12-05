from types import SimpleNamespace

from fastapi import FastAPI
from fastapi.testclient import TestClient

import server.products_api as api_module
from data_plane.runtime import get_data_plane
from products.store import ProductStore
from projects.store import ProjectStore
from server.products_api import products_router


class TrustedRegistry:
    def authenticate(self, device_id, token):
        return device_id == 'owner-device' and token == 'owner-token'

    def authorize(self, device_id, capability):
        return device_id == 'owner-device' and capability == 'ai:chat'


def test_product_creation_routes_register_policy_without_copying_product_content(tmp_path, monkeypatch):
    store = ProductStore(tmp_path / 'products.sqlite3')
    project_store = ProjectStore(tmp_path / 'projects.sqlite3')
    runtime = {
        'device_registry': TrustedRegistry(),
        'settings': SimpleNamespace(data_dir=tmp_path / 'runtime'),
    }
    app = FastAPI()
    app.include_router(products_router(runtime, store, project_store))
    client = TestClient(app)
    client.cookies.set('pa_device', 'owner-device')
    client.cookies.set('pa_token', 'owner-token')
    monkeypatch.setattr(api_module, 'current_trusted_request', lambda: SimpleNamespace(device_id='owner-device'))

    data_plane = get_data_plane(runtime)
    data_plane.update_settings(
        default_policy='device_only',
        entity_type_policies={'product': 'on_demand'},
    )

    direct = client.post('/iphone/api/products', json={
        'name': 'Customer private product',
        'description': 'Canonical product description must not be copied to Data Plane metadata.',
        'client_name': 'Private customer',
    })
    assert direct.status_code == 201, direct.text
    direct_product = direct.json()['product']
    direct_item = data_plane.item(f"product:{direct_product['id']}")
    assert direct_item['storage_policy'] == 'on_demand'
    assert direct_item['primary_device_id'] == 'owner-device'
    assert direct_item['metadata'] == {'status': 'development', 'version': '0.1.0'}
    assert 'Canonical product description' not in str(direct_item['metadata'])
    assert 'Private customer' not in str(direct_item['metadata'])

    project = project_store.create(name='Promoted product', goal='Private source project')
    promoted = client.post(f"/iphone/api/products/from-project/{project['id']}", json={})
    assert promoted.status_code == 201, promoted.text
    promoted_product = promoted.json()['product']
    promoted_item = data_plane.item(f"product:{promoted_product['id']}")
    assert promoted_item['storage_policy'] == 'on_demand'
    assert promoted_item['metadata'] == {'status': 'development', 'version': '0.1.0'}
