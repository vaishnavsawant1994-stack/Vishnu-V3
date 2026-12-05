from __future__ import annotations

from fastapi import FastAPI
from fastapi import HTTPException
from starlette.requests import Request
import pytest

from server.voice_lab_api import voice_lab_router
from voice.lab.evidence import EvidenceRecord, EvidenceStore
from voice.lab.evaluation import BASELINE_REQUIRED_GATES, GateStatus, QualificationGate


class DeviceRegistry:
    def __init__(self, *, can_admin=True):
        self.can_admin = can_admin

    def is_active(self, device_id: str) -> bool:
        return device_id == "owner-device"

    def authenticate(self, device_id: str, token: str) -> bool:
        return device_id == "owner-device" and token == "trusted-token"

    def authorize(self, device_id: str, permission: str) -> bool:
        return self.can_admin and device_id == "owner-device" and permission == "device:admin"


def client_for(tmp_path, *, registry=None, local_fixture_simulation_enabled=False, runtime_direct_home_enabled=None):
    runtime = {"device_registry": registry or DeviceRegistry(),
               "direct_home_enabled": local_fixture_simulation_enabled if runtime_direct_home_enabled is None else runtime_direct_home_enabled,
               "direct_home_bind_host": "127.0.0.1", "direct_home_allow_insecure": True}
    router = voice_lab_router(runtime, data_dir=tmp_path,
                              local_fixture_simulation_enabled=local_fixture_simulation_enabled)
    app = FastAPI()
    app.include_router(router)
    return app, router


def endpoint(router, suffix):
    route = next(route for route in router.routes if route.path.endswith(suffix))
    return route.endpoint


def owner_cookies():
    return {"pa_device": "owner-device", "pa_token": "trusted-token"}


def local_request(*, forwarded=False):
    headers = [(b"x-forwarded-for", b"127.0.0.1")] if forwarded else []
    scope = {"type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": "POST",
             "scheme": "http", "path": "/iphone/api/owner/voice-lab/experiments/simulate-fixtures",
             "raw_path": b"/iphone/api/owner/voice-lab/experiments/simulate-fixtures", "query_string": b"",
             "headers": headers, "client": ("127.0.0.1", 12345), "server": ("127.0.0.1", 8784)}
    return Request(scope)


def test_voice_lab_web_api_requires_trusted_owner_device(tmp_path):
    _app, router = client_for(tmp_path)
    overview = endpoint(router, "/overview")

    with pytest.raises(HTTPException) as anonymous:
        overview()
    assert anonymous.value.status_code == 401
    with pytest.raises(HTTPException) as bad_token:
        overview(pa_device="owner-device", pa_token="wrong")
    assert bad_token.value.status_code == 401
    with pytest.raises(HTTPException) as revoked_device:
        overview(pa_device="revoked-device", pa_token="trusted-token")
    assert revoked_device.value.status_code == 401

    _app, limited_router = client_for(tmp_path / "limited", registry=DeviceRegistry(can_admin=False))
    with pytest.raises(HTTPException) as forbidden:
        endpoint(limited_router, "/overview")(pa_device="owner-device", pa_token="trusted-token")
    assert forbidden.value.status_code == 403


def test_voice_lab_web_api_exposes_read_only_inventory_and_clamps_evidence_limit(tmp_path):
    app, router = client_for(tmp_path)
    overview = endpoint(router, "/overview")(**owner_cookies())
    capabilities = endpoint(router, "/capabilities")(**owner_cookies())
    evidence = endpoint(router, "/evidence")(limit=9999, **owner_cookies())

    route_paths = set(app.openapi()["paths"])
    assert "/iphone/api/owner/voice-lab/overview" in route_paths
    assert all(set(methods) == {"get"} for methods in app.openapi()["paths"].values())
    assert overview["web_actions"] == "read_only"
    assert overview["local_fixture_simulation_available"] is False
    assert overview["raw_audio_retained_by_evidence_store"] is False
    assert "Overview" in overview["sections"]
    assert capabilities["items"]
    assert evidence == {"items": []}


def test_fixture_simulation_flag_cannot_override_hosted_runtime_lockout(tmp_path):
    app, router = client_for(tmp_path, local_fixture_simulation_enabled=True, runtime_direct_home_enabled=False)
    overview = endpoint(router, "/overview")(**owner_cookies())
    assert overview["web_actions"] == "read_only"
    assert overview["local_fixture_simulation_available"] is False
    assert all(set(methods) == {"get"} for methods in app.openapi()["paths"].values())


def test_fixture_simulation_is_opt_in_trusted_and_never_qualifies(tmp_path):
    app, router = client_for(tmp_path, local_fixture_simulation_enabled=True)
    assert endpoint(router, "/overview")(**owner_cookies())["web_actions"] == "fixture_simulation_only"
    simulate = endpoint(router, "/experiments/simulate-fixtures")
    with pytest.raises(HTTPException) as anonymous:
        simulate(local_request(), {"fixture_ids": ["clean-short"]})
    assert anonymous.value.status_code == 401
    with pytest.raises(HTTPException) as proxied:
        simulate(local_request(forwarded=True), {"fixture_ids": ["clean-short"]}, **owner_cookies())
    assert proxied.value.status_code == 404
    with pytest.raises(HTTPException) as invalid:
        simulate(local_request(), {"fixture_ids": ["invented"]}, **owner_cookies())
    assert invalid.value.status_code == 422
    response = simulate(local_request(), {"fixture_ids": ["clean-short", "noise-metadata"]}, **owner_cookies())
    assert response["simulation_only"] is True
    assert response["qualified"] is False
    assert response["raw_audio_retained"] is False
    assert app.openapi()["paths"]["/iphone/api/owner/voice-lab/experiments/simulate-fixtures"].keys() == {"post"}
    item = endpoint(router, "/evidence")(**owner_cookies())["items"][0]
    assert item["status"] == "not_qualified"
    assert item["provider"] == "local-fixture-simulator"
    assert len([gate for gate in item["gates"] if gate["status"] == "blocked"]) == len(BASELINE_REQUIRED_GATES)


def test_voice_lab_web_evidence_projection_omits_private_payload_and_fails_closed(tmp_path):
    _app, router = client_for(tmp_path)
    store = EvidenceStore(tmp_path / "voice_lab" / "evidence.sqlite3")
    record = EvidenceRecord.build(
        experiment_id="exp-safe-projection",
        provider="fixture-provider",
        model="fixture-model",
        device="test-device",
        language="en",
        route="local-fixture",
        gates=(QualificationGate("stt-wer", GateStatus.PASS),),
        configuration={"api_key": "secret-config-value"},
        provenance={"private_source": "secret-provenance-value"},
        artifact_digests={"sample": "secret-digest-value"},
        metrics={"wer": 0.1},
    )
    store.append(record)

    response = endpoint(router, "/evidence")(**owner_cookies())

    payload = str(response)
    item = response["items"][0]
    assert item["status"] == "not_qualified"
    assert item["metrics"] == {"wer": 0.1}
    assert "configuration" not in item
    assert "provenance" not in item
    assert "artifact_digests" not in item
    assert "digest" not in item
    assert "secret-config-value" not in payload
    assert "secret-provenance-value" not in payload
    assert "secret-digest-value" not in payload
