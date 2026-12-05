from __future__ import annotations

from fastapi import FastAPI
from fastapi.testclient import TestClient

from core.events import EventBus
from devices.registry import DeviceRegistry
from evidence.ingestion import EvidenceIngestor
from evidence.store import EvidenceStore
from identity import IdentityRuntime, IdentityStore
from server.evidence_api import evidence_router
from server.identity_api import identity_router


def _manifest(path):
    path.write_text(
        '{"body_version":1,"identity":{"name":"Vishnu","role":"personal_ai"},'
        '"contracts":{"work":1},"mission":["assist owner"],'
        '"principles":["Self never grants authority"]}',
        encoding="utf-8",
    )
    return path


def test_identity_and_evidence_apis_require_trusted_device_and_keep_authority_bounded(tmp_path):
    events = EventBus()
    registry = DeviceRegistry(tmp_path / "devices.sqlite3", events=events)
    identity_store = IdentityStore(tmp_path / "identity.sqlite3")
    identity = IdentityRuntime(
        store=identity_store,
        running_git_revision="a" * 40,
        body_manifest_path=_manifest(tmp_path / "body.json"),
        events=events,
    )
    evidence_store = EvidenceStore(tmp_path / "evidence.sqlite3")
    ingestor = EvidenceIngestor(evidence_store)
    runtime = {
        "device_registry": registry,
        "identity_store": identity_store,
        "identity_runtime": identity,
        "evidence_store": evidence_store,
        "evidence_ingestor": ingestor,
        "events": events,
    }
    app = FastAPI()
    app.include_router(identity_router(runtime))
    app.include_router(evidence_router(runtime))
    client = TestClient(app)

    assert client.get("/api/identity/status").status_code == 401
    assert client.get("/api/evidence").status_code == 401

    device, token = registry.enroll("Owner desktop", "windows")
    headers = {"Authorization": f"Bearer {token}", "X-Device-ID": device["id"]}
    status = client.get("/api/identity/status", headers=headers)
    assert status.status_code == 200
    assert status.json()["body_compatible"] is True

    body = client.get("/api/identity/body", headers=headers)
    assert body.status_code == 200
    assert body.json()["authority"] == "read_only"
    assert body.json()["activation_authority"] == "separate_owner_governed_adoption"

    saved = client.put(
        "/api/identity/self",
        headers=headers,
        json={"communication_style": {"tone": "clear"}},
    )
    assert saved.status_code == 200
    assert saved.json()["authority"] == "behavior_only"
    assert "tool access" in saved.json()["note"]
    assert client.get("/api/identity/self", headers=headers).json()["profile"]["communication_style"]["tone"] == "clear"

    feedback = client.post("/api/evidence/feedback", headers=headers, json={"text": "Keep answers concise."})
    assert feedback.status_code == 200
    evidence_id = feedback.json()["evidence"]["id"]
    listing = client.get("/api/evidence", headers=headers)
    assert listing.status_code == 200
    assert listing.json()["authority"] == "read_only"
    assert listing.json()["deletion_authority"] == "not_exposed"
    assert listing.json()["evidence"][0]["evidence"]["id"] == evidence_id
    assert client.get(f"/api/evidence/{evidence_id}", headers=headers).status_code == 200

    assert not any(
        getattr(route, "path", None) == "/api/evidence" and "DELETE" in (getattr(route, "methods", None) or set())
        for route in app.routes
    )
    assert not any(
        getattr(route, "path", None) == "/api/identity/body" and "PUT" in (getattr(route, "methods", None) or set())
        for route in app.routes
    )

    registry.revoke(device["id"])
    assert client.get("/api/identity/status", headers=headers).status_code == 401
    client.close()
    identity_store.close()
    evidence_store.close()
