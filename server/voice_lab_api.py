"""Authenticated, read-only web projection for the local Voice Lab."""
from __future__ import annotations

from pathlib import Path
from threading import RLock

from fastapi import APIRouter, Cookie, HTTPException, Request

from security.request_context import current_trusted_request
from server.local_direct_home import direct_home_allowed
from voice.lab.catalog import all_capabilities, gaps, qualification_required
from voice.lab.dashboard import snapshot
from voice.lab.evidence import EvidenceRecord, EvidenceStore
from voice.lab.evaluation import BASELINE_REQUIRED_GATES, GateStatus, QualificationGate, ReportStatus
from voice.lab.fixtures import FixtureRegistry


def voice_lab_router(runtime: dict, *, data_dir: str | Path, local_fixture_simulation_enabled: bool = False) -> APIRouter:
    router = APIRouter(prefix="/iphone/api/owner/voice-lab", tags=["voice-lab"])
    registry = runtime["device_registry"]
    store_lock = RLock()
    store: EvidenceStore | None = None
    fixtures = FixtureRegistry()

    def authenticate(device_id: str | None, token: str | None) -> str:
        context = current_trusted_request()
        if context is not None:
            device_id = str(getattr(context, "device_id", "") or "")
            if not device_id or not registry.is_active(device_id):
                raise HTTPException(401, "This trusted session or device was revoked")
            if getattr(context, "auth_type", None) == "native":
                scopes = getattr(context, "scopes", None)
                if scopes is None or "device:admin" not in scopes:
                    raise HTTPException(403, "This session is not authorized to view Voice Lab")
        elif not device_id or not token or not registry.authenticate(device_id, token) or not registry.is_active(device_id):
            raise HTTPException(401, "Trusted owner session required")
        if hasattr(registry, "authorize") and not registry.authorize(device_id, "device:admin"):
            raise HTTPException(403, "This device is not permitted to view Voice Lab")
        return device_id

    def evidence_store() -> EvidenceStore:
        nonlocal store
        with store_lock:
            if store is None:
                store = EvidenceStore(Path(data_dir) / "voice_lab" / "evidence.sqlite3")
            return store

    def evidence_projection(row: dict) -> dict:
        gates = row.get("gates", ())
        required = BASELINE_REQUIRED_GATES
        status = ReportStatus.NOT_QUALIFIED.value
        if required and all(
            sum(1 for gate in gates if gate.get("gate_id") == gate_id and gate.get("status") == "pass") == 1
            for gate_id in required
        ):
            status = ReportStatus.QUALIFIED.value
        return {
            "evidence_id": str(row.get("evidence_id", "")),
            "experiment_id": str(row.get("experiment_id", "")),
            "created_at": str(row.get("created_at", "")),
            "provider": str(row.get("provider", "")),
            "model": str(row.get("model", "")),
            "device": str(row.get("device", "")),
            "language": str(row.get("language", "")),
            "route": str(row.get("route", "")),
            "status": status,
            "metrics": {str(key): float(value) for key, value in row.get("metrics", ()) if isinstance(value, (int, float))},
            "gates": [
                {"gate_id": str(gate.get("gate_id", "")), "status": str(gate.get("status", "not_run"))}
                for gate in gates
            ],
        }

    @router.get("/overview")
    def overview(pa_device: str | None = Cookie(default=None), pa_token: str | None = Cookie(default=None)):
        authenticate(pa_device, pa_token)
        recent = evidence_store().list_recent(100)
        snap = snapshot(
            evidence_count=len(recent),
            experiment_count=len({row["experiment_id"] for row in recent}),
        )
        return {
            "sections": list(snap.sections),
            "capabilities": snap.capabilities,
            "known_gaps": snap.gaps,
            "qualification_required": snap.qualification_required,
            "evidence_records": snap.evidence_count,
            "experiments": snap.experiment_count,
            "registered_lab_adapters": sorted(runtime.get("voice_lab_adapters", {})),
            "registered_telephony_adapters": sorted(runtime.get("voice_lab_telephony_providers", {})),
            "fixtures": [item.fixture_id for item in fixtures.list()],
            "raw_audio_retained_by_evidence_store": False,
            "local_fixture_simulation_available": bool(local_fixture_simulation_enabled),
            "web_actions": "fixture_simulation_only" if local_fixture_simulation_enabled else "read_only",
        }

    local_fixture_simulation_enabled = bool(local_fixture_simulation_enabled and runtime.get("direct_home_enabled"))
    if local_fixture_simulation_enabled:
        @router.post("/experiments/simulate-fixtures")
        def simulate_fixtures(request: Request, payload: dict, pa_device: str | None = Cookie(default=None), pa_token: str | None = Cookie(default=None)):
            if not direct_home_allowed(
                request,
                enabled=bool(runtime.get("direct_home_enabled")),
                bind_host=str(runtime.get("direct_home_bind_host", "")),
                allow_insecure=bool(runtime.get("direct_home_allow_insecure")),
            ):
                raise HTTPException(404, "This local development action is unavailable")
            authenticate(pa_device, pa_token)
            fixture_ids = payload.get("fixture_ids") if isinstance(payload, dict) else None
            if (not isinstance(fixture_ids, list) or not 1 <= len(fixture_ids) <= 6
                    or any(not isinstance(item, str) for item in fixture_ids)
                    or len(set(fixture_ids)) != len(fixture_ids)):
                raise HTTPException(422, "Choose one to six distinct built-in fixture IDs")
            try:
                selected = fixtures.resolve(tuple(fixture_ids))
            except KeyError as exc:
                raise HTTPException(422, "Only built-in Voice Lab fixtures are allowed") from exc
            record = EvidenceRecord.build(
                experiment_id="local-fixture-simulation",
                provider="local-fixture-simulator",
                model="text-only-fixture-registry",
                device="not-used",
                language="metadata-only",
                route="fixture-registry-only",
                fixture_refs=tuple(item.fixture_id for item in selected),
                gates=tuple(QualificationGate(gate_id, GateStatus.BLOCKED,
                    threshold="physical/provider evidence required", notes="Text fixture simulation only; no speech provider or device run") for gate_id in BASELINE_REQUIRED_GATES),
                configuration={"simulation_only": "true", "raw_audio_retained": "false"},
                provenance={"execution": "built-in text fixture registry only", "provider_called": "false", "audio_processed": "false"},
                metrics={"fixture_count": float(len(selected))},
            )
            evidence_store().append(record)
            return {"simulation_only": True, "qualified": False, "raw_audio_retained": False,
                    "evidence_id": record.evidence_id, "fixture_ids": list(record.fixture_refs)}

    @router.get("/capabilities")
    def capabilities(pa_device: str | None = Cookie(default=None), pa_token: str | None = Cookie(default=None)):
        authenticate(pa_device, pa_token)
        return {
            "items": [
                {
                    "capability_id": item.capability_id,
                    "category": item.category,
                    "title": item.title,
                    "state": item.state.value,
                    "evidence_paths": list(item.evidence_paths),
                    "qualification_notes": list(item.qualification_notes),
                    "production_authority": item.production_authority,
                }
                for item in all_capabilities()
            ],
            "gap_ids": [item.capability_id for item in gaps()],
            "qualification_required_ids": [item.capability_id for item in qualification_required()],
        }

    @router.get("/evidence")
    def evidence(limit: int = 100, pa_device: str | None = Cookie(default=None), pa_token: str | None = Cookie(default=None)):
        authenticate(pa_device, pa_token)
        safe_limit = max(1, min(int(limit), 200))
        return {"items": [evidence_projection(row) for row in evidence_store().list_recent(safe_limit)]}

    return router
