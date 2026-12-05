from __future__ import annotations

from fastapi import FastAPI
from fastapi.testclient import TestClient

from activities.projection import ActivitiesProjection
from activities.workflow_runs import WorkflowRunAudit
from automation.engine import AutomationEngine
from devices.registry import DeviceRegistry
from memory.store import MemoryStore
from security.request_context import (
    TrustedRequestContext,
    reset_trusted_request,
    set_trusted_request,
)
from server.activities_api import activities_router


def _engine_with_run(tmp_path, *, device_id="device-1", session_id="session-secret"):
    engine = AutomationEngine(tmp_path / "automation.sqlite3")
    workflow_id = engine.create_workflow(
        "Summarize project", {"type": "manual"}, [{"kind": "set", "key": "x", "value": "secret-step"}],
    )
    with engine._con() as connection:
        connection.execute(
            """INSERT INTO workflow_runs(
                id, workflow_id, status, trigger_json, context_json, current_step,
                completed_steps_json, result_json, error, pending_approval_id,
                started_at, updated_at, completed_at, owner_id, device_id, session_id
            ) VALUES (?, ?, ?, ?, ?, 0, '[]', ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                "run-1", workflow_id, "failed", '{"prompt":"secret-trigger"}',
                '{"session_token":"secret-context"}', '{"api_key":"secret-result"}',
                "provider error secret-error", "approval-secret", "2026-11-20T10:00:00+00:00",
                "2026-11-20T10:05:00+00:00", "2026-11-20T10:05:00+00:00",
                "owner", device_id, session_id,
            ),
        )
    return engine, workflow_id


def test_workflow_activity_is_latest_safe_summary_and_correlates_by_run(tmp_path):
    engine, workflow_id = _engine_with_run(tmp_path)
    try:
        source = WorkflowRunAudit(engine)
        rows = source.entries(limit=10)
        assert rows == [{
            "id": "workflow-run:run-1",
            "category": "workflow",
            "action": "workflow.run.failed",
            "created_at": "2026-11-20T10:05:00+00:00",
            "payload": {
                "run_id": "run-1", "workflow_id": workflow_id,
                "title": "Summarize project", "run_status": "failed",
            },
        }]
        projection = ActivitiesProjection(type("Audit", (), {"audit_entries": lambda *_a, **_k: []})(), additional_audits=(source,))
        detail = projection.detail("workflow-run:run-1")
        assert detail["correlations"]["run_id"] == "run-1"
        assert [row["id"] for row in detail["timeline"]] == ["workflow-run:run-1"]
        assert projection.page(limit=10, category="workflow")["activities"][0]["details"]["run_status"] == "failed"
        serialized = str(detail)
        for secret in ("secret-step", "secret-trigger", "secret-context", "secret-result", "secret-error", "approval-secret", "session-secret", "device-1"):
            assert secret not in serialized
    finally:
        engine.stop()


def test_workflow_activity_api_keeps_activities_read_gate(tmp_path):
    registry = DeviceRegistry(tmp_path / "devices.sqlite3")
    device, _ = registry.enroll("Owner browser", "web-pwa")
    registry.set_permissions(device["id"], {"activities:read"})
    engine, _workflow_id = _engine_with_run(
        tmp_path, device_id=device["id"], session_id="current-session",
    )
    app = FastAPI()
    app.include_router(activities_router({
        "device_registry": registry,
        "memory": MemoryStore(tmp_path / "memory.sqlite3"),
        "automations": engine,
    }))
    token = set_trusted_request(TrustedRequestContext(device["id"], "current-session", 123.0))
    try:
        response = TestClient(app).get("/iphone/api/activities", params={"category": "workflow"})
        assert response.status_code == 200
        assert response.json()["activities"][0]["details"]["title"] == "Summarize project"
        with engine._con() as connection:
            connection.execute("UPDATE workflow_runs SET session_id='another-session' WHERE id='run-1'")
        hidden_session = TestClient(app).get("/iphone/api/activities", params={"category": "workflow"})
        assert hidden_session.status_code == 200
        assert hidden_session.json()["activities"] == []
        with engine._con() as connection:
            connection.execute(
                "UPDATE workflow_runs SET session_id='current-session', device_id='another-device' WHERE id='run-1'",
            )
        hidden_device = TestClient(app).get("/iphone/api/activities", params={"category": "workflow"})
        assert hidden_device.status_code == 200
        assert hidden_device.json()["activities"] == []
        registry.set_permissions(device["id"], {"ai:chat"})
        assert TestClient(app).get("/iphone/api/activities", params={"category": "workflow"}).status_code == 403
    finally:
        reset_trusted_request(token)
        engine.stop()
