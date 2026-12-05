from __future__ import annotations

from types import SimpleNamespace

from fastapi import FastAPI
from fastapi.testclient import TestClient

import server.products_api as api_module
from products.capability_catalog import CapabilityCatalog
from products.store import ProductStore
from server.products_api import products_router


class TrustedRegistry:
    def authenticate(self, device_id: str, token: str) -> bool:
        return device_id == "owner-device" and token == "owner-token"

    def authorize(self, device_id: str, capability: str) -> bool:
        return device_id == "owner-device" and capability == "ai:chat"


def _client(tmp_path, monkeypatch):
    store = ProductStore(tmp_path / "products.sqlite3")
    catalog = CapabilityCatalog(store.path)
    runtime = {"device_registry": TrustedRegistry(), "product_capability_catalog": catalog}
    app = FastAPI()
    app.include_router(products_router(runtime, store))
    client = TestClient(app)
    client.cookies.set("pa_device", "owner-device")
    client.cookies.set("pa_token", "owner-token")
    monkeypatch.setattr(api_module, "current_trusted_request", lambda: None)
    return client, store, catalog


def _capability(catalog, name, ref, **kwargs):
    return catalog.upsert(
        name=name,
        capability_type="tool",
        source_kind="manual",
        source_ref=ref,
        **kwargs,
    )


def test_component_catalog_filters_and_adds_only_reusable_exportable_scoped_capabilities(tmp_path, monkeypatch):
    client, store, catalog = _client(tmp_path, monkeypatch)
    product = store.create(name="Internal component product")
    shared = _capability(catalog, "Shared research tool", "tools/research")
    scoped = _capability(catalog, "Internal project workflow", "workflows/internal", client_scope="__vishnu_internal__")
    hidden_scope = _capability(catalog, "Other client tool", "tools/other", client_scope="Other Client")
    _capability(catalog, "Private tool", "tools/private", exportable=False)
    _capability(catalog, "One-off tool", "tools/one-off", reusable=False)

    listed = client.get(
        "/iphone/api/products/composer/capabilities",
        params={"client_scope": "__vishnu_internal__", "reusable_only": "true", "exportable_only": "true"},
    )
    assert listed.status_code == 200
    listed_ids = {item["id"] for item in listed.json()["capabilities"]}
    assert {shared["id"], scoped["id"]} <= listed_ids
    assert hidden_scope["id"] not in listed_ids
    assert all(item["exportable"] and item["reusable"] for item in listed.json()["capabilities"])

    denied = client.post(
        f"/iphone/api/products/{product['id']}/components/from-capability/{shared['id']}"
    )
    assert denied.status_code == 401
    assert store.components(product["id"]) == []

    monkeypatch.setattr(api_module, "current_trusted_request", lambda: SimpleNamespace(device_id="owner-device"))
    added = client.post(f"/iphone/api/products/{product['id']}/components/from-capability/{shared['id']}")
    assert added.status_code == 201
    component = added.json()["component"]
    assert component["name"] == shared["name"]
    assert component["component_type"] == "tool"
    assert component["component_ref"] == shared["id"]
    assert component["config"] == {
        "capability_id": shared["id"],
        "source_kind": "manual",
        "source_ref": "tools/research",
    }

    duplicate = client.post(f"/iphone/api/products/{product['id']}/components/from-capability/{shared['id']}")
    assert duplicate.status_code == 409
    assert len(store.components(product["id"])) == 1
    assert client.post(f"/iphone/api/products/{product['id']}/components/from-capability/{hidden_scope['id']}").status_code == 404


def test_component_catalog_refuses_non_exportable_or_deprecated_capabilities(tmp_path, monkeypatch):
    client, store, catalog = _client(tmp_path, monkeypatch)
    product = store.create(name="Capability boundary product")
    private = _capability(catalog, "Private component", "private/component", exportable=False)
    deprecated = _capability(catalog, "Old component", "old/component", qualification_state="deprecated")
    monkeypatch.setattr(api_module, "current_trusted_request", lambda: SimpleNamespace(device_id="owner-device"))

    assert client.post(f"/iphone/api/products/{product['id']}/components/from-capability/{private['id']}").status_code == 422
    assert client.post(f"/iphone/api/products/{product['id']}/components/from-capability/{deprecated['id']}").status_code == 422
    assert store.components(product["id"]) == []
