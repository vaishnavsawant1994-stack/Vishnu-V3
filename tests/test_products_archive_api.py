from __future__ import annotations

from types import SimpleNamespace

from fastapi import FastAPI
from fastapi.testclient import TestClient

import server.products_api as api_module
from products.store import ProductStore
from products.manifest import manifest_for_product
from products.runtime import ProductRuntimeSpec
from server.products_api import products_router


class TrustedRegistry:
    def authenticate(self, device_id: str, token: str) -> bool:
        return device_id == "owner-device" and token == "owner-token"

    def authorize(self, device_id: str, capability: str) -> bool:
        return device_id == "owner-device" and capability == "ai:chat"


def test_product_archive_restore_api_is_owner_authenticated_and_reversible(tmp_path, monkeypatch):
    store = ProductStore(tmp_path / "products.sqlite3")
    product = store.create(name="Archive API product", product_type="custom", status="ready")
    runtime = {"device_registry": TrustedRegistry()}
    app = FastAPI()
    app.include_router(products_router(runtime, store))
    client = TestClient(app)
    client.cookies.set("pa_device", "owner-device")
    client.cookies.set("pa_token", "owner-token")

    monkeypatch.setattr(api_module, "current_trusted_request", lambda: None)
    denied = client.delete(f"/iphone/api/products/{product['id']}")
    assert denied.status_code == 401
    assert store.get(product["id"])["status"] == "ready"

    owner = SimpleNamespace(device_id="owner-device")
    monkeypatch.setattr(api_module, "current_trusted_request", lambda: owner)
    archived = client.delete(f"/iphone/api/products/{product['id']}")
    assert archived.status_code == 204
    assert client.get("/iphone/api/products").json()["products"] == []
    listed = client.get("/iphone/api/products", params={"include_archived": "true"})
    assert listed.status_code == 200
    assert listed.json()["products"][0]["status"] == "archived"

    restored = client.post(f"/iphone/api/products/{product['id']}/restore")
    assert restored.status_code == 200
    assert restored.json()["product"]["status"] == "ready"
    assert client.get("/iphone/api/products").json()["products"][0]["id"] == product["id"]


def test_archived_product_list_filter_is_independent_of_product_status_filter(tmp_path):
    store = ProductStore(tmp_path / "products.sqlite3")
    archived = store.create(name="Hidden by default", product_type="custom", status="paused")
    store.archive(archived["id"])
    live = store.create(name="Still active", product_type="custom", status="live")

    assert [item["id"] for item in store.list()] == [live["id"]]
    assert {item["id"] for item in store.list(include_archived=True)} == {archived["id"], live["id"]}
    assert [item["id"] for item in store.list(status="archived")] == [archived["id"]]


def test_product_ai_policy_requires_mode_fields_and_saves_buildable_manifests(tmp_path, monkeypatch):
    store = ProductStore(tmp_path / "products.sqlite3")
    product = store.create(name="AI policy API product", product_type="ai_employee")
    runtime = {"device_registry": TrustedRegistry()}
    app = FastAPI()
    app.include_router(products_router(runtime, store))
    client = TestClient(app)
    client.cookies.set("pa_device", "owner-device")
    client.cookies.set("pa_token", "owner-token")
    monkeypatch.setattr(api_module, "current_trusted_request", lambda: SimpleNamespace(device_id="owner-device"))

    invalid_policies = [
        {"mode": "client_api", "provider": "openai"},
        {"mode": "client_api", "provider": "openai", "secret_ref": "sk-raw-secret"},
        {"mode": "client_api", "provider": "openai", "secret_ref": "vault://client/acme/openai", "endpoint": "http://provider.local/v1"},
        {"mode": "local"},
        {"mode": "local", "endpoint_ref": "http://127.0.0.1:11434"},
        {"mode": "hybrid", "routes": []},
        {"mode": "hybrid", "routes": [{"id": "client", "mode": "client_api"}]},
        {"mode": "hybrid", "routes": [{"id": "managed", "mode": "managed"}], "fallback_route": "missing"},
        {"mode": "hybrid", "routes": [{"id": "same", "mode": "managed"}, {"id": "same", "mode": "managed"}]},
    ]
    for policy in invalid_policies:
        response = client.put(f"/iphone/api/products/{product['id']}/ai-policy", json=policy)
        assert response.status_code == 422, (policy, response.text)
        assert store.get(product["id"])["ai_mode"] == "disabled"

    valid_policies = [
        {"mode": "disabled"},
        {"mode": "client_api", "provider": "openai", "model": "test-model", "secret_ref": "vault://clients/acme/openai"},
        {"mode": "managed", "route": "owner-default", "monthly_budget": 25},
        {"mode": "local", "endpoint_ref": "runtime://local/default", "model": "qwen-local"},
        {"mode": "hybrid", "routes": [
            {"id": "client", "mode": "client_api", "provider": "openai", "secret_ref": "vault://clients/acme/openai"},
            {"id": "local", "mode": "local", "endpoint_ref": "runtime://local/default"},
            {"id": "managed", "mode": "managed"},
        ], "fallback_route": "managed"},
    ]
    for policy in valid_policies:
        response = client.put(f"/iphone/api/products/{product['id']}/ai-policy", json=policy)
        assert response.status_code == 200, (policy, response.text)
        manifest = manifest_for_product(store, product["id"])
        spec = ProductRuntimeSpec.load(manifest)
        assert spec.ai_mode == policy["mode"]


def test_product_component_preview_is_direct_home_local_only_and_nonpersistent(tmp_path, monkeypatch):
    from models.contracts import ModelResponse, UsageRecord

    class LocalModels:
        def __init__(self):
            self.requests = []

        def status(self):
            return {"providers": [
                {"id": "self_hosted", "configured": True},
                {"id": "openai", "configured": True},
            ]}

        def request(self, request):
            self.requests.append(request)
            return ModelResponse(
                request_id=request.request_id,
                provider_id="self_hosted",
                model_id="local-model",
                content="A local draft only.",
                usage=UsageRecord(output_tokens=7),
            )

    store = ProductStore(tmp_path / "products.sqlite3")
    product = store.create(name="Local preview product", product_type="agent")
    store.set_ai_policy(product["id"], {"mode": "local", "endpoint_ref": "runtime://local/default", "model": "auto"})
    component = store.add_component(
        product["id"], component_type="agent", name="Research draft",
        config={"instructions": "Summarize the supplied text in two sentences."},
    )
    models = LocalModels()
    runtime = {"device_registry": TrustedRegistry(), "direct_home_enabled": True, "models": models}
    app = FastAPI()
    app.include_router(products_router(runtime, store))
    client = TestClient(app)
    client.cookies.set("pa_device", "owner-device")
    client.cookies.set("pa_token", "owner-token")
    monkeypatch.setattr(api_module, "current_trusted_request", lambda: SimpleNamespace(device_id="owner-device"))

    assert client.get("/iphone/api/products/runtime-preview/status").json() == {
        "enabled": True, "local_model_ready": True,
    }
    endpoint = f"/iphone/api/products/{product['id']}/runtime-preview"
    response = client.post(endpoint, json={"component_id": component["id"], "prompt": "Research Acme."})
    assert response.status_code == 200, response.text
    assert response.json() == {
        "component_id": component["id"], "preview": "A local draft only.",
        "provider": "local", "model": "local-model", "output_tokens": 7,
        "saved": False, "authority": "none",
    }
    request = models.requests[0]
    assert request.sensitivity == "sensitive"
    assert request.max_tokens == 512
    assert request.history == ()
    assert request.tools_allowed == ()
    assert request.allowed_providers == ("self_hosted",)
    assert request.preferred_provider == "self_hosted"
    assert "no tools, memory, network" in request.system

    runtime["direct_home_enabled"] = False
    assert client.get("/iphone/api/products/runtime-preview/status").json()["enabled"] is False
    assert client.post(endpoint, json={"component_id": component["id"], "prompt": "Research Acme."}).status_code == 404
    assert len(models.requests) == 1
