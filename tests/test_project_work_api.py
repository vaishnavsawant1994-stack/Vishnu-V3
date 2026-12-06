from __future__ import annotations

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from future_intelligence.autonomy import AdvancedAutonomy
from future_intelligence.autonomy_runtime import install as install_p10_runtime
from future_intelligence.work_orchestration.hierarchical_runtime import install as install_hierarchical_runtime
from future_intelligence.work_orchestration.p10_runtime import install as install_work_runtime
from future_intelligence.work_orchestration.versioned_replanning import install as install_versioned_replanning
from projects.store import ProjectStore
from security.request_context import TrustedRequestContext, reset_trusted_request, set_trusted_request
from server.project_work_api import ProjectWorkService, project_work_router
from server.work_order_detail_api import WorkOrderDetailService


class _Gate:
    pass


class _Models:
    def json(self, _prompt, **_kwargs):
        return {
            "summary": "Research the project and produce the requested deliverable",
            "assumptions": [],
            "work_orders": [
                {
                    "id": "research",
                    "title": "Research",
                    "objective": "Collect and synthesize the project evidence",
                    "worker_type": "research",
                    "dependencies": [],
                    "required_capabilities": ["research"],
                    "expected_output": "evidence-backed deliverable",
                    "success_criteria": ["deliverable is complete"],
                    "verification_required": False,
                }
            ],
            "milestones": [
                {
                    "id": "m1",
                    "title": "Deliverable ready",
                    "objective": "Complete the requested deliverable",
                    "work_order_ids": ["research"],
                    "success_criteria": ["deliverable is complete"],
                }
            ],
        }


class _DeviceRegistry:
    def authenticate(self, device_id, token):
        if (device_id, token) != ("device-1", "token-1"):
            raise PermissionError("invalid owner device")
        return {"id": device_id}


install_p10_runtime(AdvancedAutonomy)
install_work_runtime(AdvancedAutonomy)
install_hierarchical_runtime(AdvancedAutonomy)
install_versioned_replanning(AdvancedAutonomy)


def _service(tmp_path):
    store = ProjectStore(tmp_path / "projects.sqlite3")
    autonomy = AdvancedAutonomy(
        gate=_Gate(),
        path=tmp_path / "autonomy.sqlite3",
        models=_Models(),
    )
    return ProjectWorkService({"advanced_autonomy": autonomy}, store), store, autonomy


def _project(store, name="Research launch"):
    return store.create(
        name=name,
        goal="Research the launch question and prepare a final deliverable",
        description="Use the project workspace as the bounded context.",
        project_type="research",
        success_criteria="deliverable is complete",
        instructions="Prefer evidence-backed conclusions.",
    )


def test_project_work_snapshot_is_empty_before_planning(tmp_path):
    service, store, _autonomy = _service(tmp_path)
    project = _project(store)

    snapshot = service.snapshot(project["id"])

    assert snapshot["state"] == "not_planned"
    assert snapshot["project_id"] == project["id"]
    assert snapshot["work_plan"] is None
    assert snapshot["live_work"]["state"] == "NOT_PLANNED"
    assert snapshot["legacy_project_task_runner_preserved"] is True


def test_project_plan_binds_goal_and_workplan_without_rewriting_existing_project_tasks(tmp_path):
    service, store, autonomy = _service(tmp_path)
    project = _project(store)
    project = store.add_task(
        project["id"],
        title="Owner-created task",
        description="This legacy Project task must remain untouched.",
        owner="owner",
    )
    legacy = next(task for task in project["tasks"] if task["title"] == "Owner-created task")

    result = service.create_plan(project["id"], playbook_id="research_project")
    snapshot = service.snapshot(project["id"])
    persisted_project = store.get(project["id"])
    persisted_legacy = next(task for task in persisted_project["tasks"] if task["id"] == legacy["id"])

    assert result["created"] is True
    assert result["project_id"] == project["id"]
    assert result["playbook"]["id"] == "research_project"
    assert snapshot["state"] == "planned"
    assert snapshot["work_plan"]["project_id"] == project["id"]
    assert snapshot["work_plan"]["critic"]["playbook_id"] == "research_project"
    assert snapshot["p10_plan"]["goal_id"] == result["goal_id"]
    assert snapshot["live_work"]["ready_task_ids"] == ["research"]
    assert persisted_legacy["status"] == legacy["status"]
    assert persisted_legacy["execution_workflow_id"] is None
    goal_record = autonomy._work_bridge.work.latest_project_goal_record(project["id"])
    assert goal_record["source_p10_goal_id"] == result["goal_id"]


def test_project_plan_reuses_matching_goal_and_can_force_a_new_goal(tmp_path):
    service, store, _autonomy = _service(tmp_path)
    project = _project(store)

    first = service.create_plan(project["id"])
    second = service.create_plan(project["id"])
    third = service.create_plan(project["id"], force_new_goal=True)

    assert second["goal_id"] == first["goal_id"]
    assert third["goal_id"] != first["goal_id"]


def test_project_input_change_creates_new_session_bound_goal(tmp_path):
    service, store, autonomy = _service(tmp_path)
    project = _project(store)
    first = service.create_plan(project["id"], session_id="session-a")
    first_goal = autonomy.goal(first["goal_id"], owner_id="owner")
    assert first_goal["session_id"] == "session-a"

    store.update(
        project["id"],
        {
            "success_criteria": "deliverable is complete and independently reviewed",
            "instructions": "Require an explicit review before completion.",
        },
    )
    second = service.create_plan(project["id"], session_id="session-b")
    second_goal = autonomy.goal(second["goal_id"], owner_id="owner")

    assert second["goal_id"] != first["goal_id"]
    assert second_goal["session_id"] == "session-b"
    assert second_goal["success_criteria"] == ["deliverable is complete and independently reviewed"]
    assert second_goal["constraints"] == ["Require an explicit review before completion."]


def test_engineering_scope_is_local_v3_only_and_binds_exact_paths(tmp_path, monkeypatch):
    service, store, autonomy = _service(tmp_path)
    project = _project(store)
    paths = ["src/example_feature.py", "pwa/example_feature.js"]

    with pytest.raises(PermissionError, match="only in the local Main Vishnu self-development run"):
        service.create_plan(project["id"], engineering_paths=paths)

    monkeypatch.setenv("VISHNU_DIRECT_HOME_DEV", "1")
    monkeypatch.setenv("VISHNU_LOCAL_CODE_VERIFICATION_ENABLED", "true")
    monkeypatch.setenv("CONTROL_SERVER_HOST", "127.0.0.1")
    monkeypatch.setenv("VISHNU_SOFTWARE_REPOSITORY", "vaishnavsawant1994-stack/Vishnu-V3")
    monkeypatch.setenv("VISHNU_REPOSITORY_ROOT", str(tmp_path))
    monkeypatch.setattr(
        "server.project_work_api.subprocess.run",
        lambda *_args, **_kwargs: type("Result", (), {"stdout": "https://github.com/vaishnavsawant1994-stack/Vishnu-V3.git"})(),
    )

    created = service.create_plan(project["id"], engineering_paths=paths)
    goal = autonomy.goal(created["goal_id"], owner_id="owner")
    snapshot = service.snapshot(project["id"])
    projected_goal = autonomy._work_bridge.work.get_goal(created["goal_id"])

    assert goal["resource_scope"] == {
        "allowed_repositories": ["vaishnavsawant1994-stack/Vishnu-V3"],
        "allowed_paths": paths,
    }
    assert list(projected_goal.resource_scope.allowed_repositories) == ["vaishnavsawant1994-stack/Vishnu-V3"]
    assert list(projected_goal.resource_scope.allowed_paths) == paths
    assert snapshot["work_plan"]["work_orders"][0]["resource_scope"]["allowed_repositories"] == ["vaishnavsawant1994-stack/Vishnu-V3"]
    assert snapshot["work_plan"]["work_orders"][0]["resource_scope"]["allowed_paths"] == paths

    revised = service.replan_plan(project["id"], created["p10_plan"]["id"], query="Refine the scoped implementation plan")
    revised_snapshot = service.snapshot(project["id"])
    assert revised["created"] is True
    assert revised_snapshot["work_plan"]["work_orders"][0]["resource_scope"]["allowed_repositories"] == ["vaishnavsawant1994-stack/Vishnu-V3"]
    assert revised_snapshot["work_plan"]["work_orders"][0]["resource_scope"]["allowed_paths"] == paths


def test_engineering_scope_rejects_hosted_runs_and_protected_or_broad_paths(tmp_path, monkeypatch):
    service, store, _autonomy = _service(tmp_path)
    project = _project(store)
    monkeypatch.setenv("VISHNU_DIRECT_HOME_DEV", "1")
    monkeypatch.setenv("VISHNU_LOCAL_CODE_VERIFICATION_ENABLED", "true")
    monkeypatch.setenv("CONTROL_SERVER_HOST", "127.0.0.1")
    monkeypatch.setenv("VISHNU_SOFTWARE_REPOSITORY", "vaishnavsawant1994-stack/Vishnu-V3")
    monkeypatch.setenv("VISHNU_REPOSITORY_ROOT", str(tmp_path))
    monkeypatch.setenv("VERCEL", "1")
    with pytest.raises(PermissionError, match="hosted runtimes"):
        service.create_plan(project["id"], engineering_paths=["src/example.py"])
    monkeypatch.delenv("VERCEL")

    monkeypatch.setattr(
        "server.project_work_api.subprocess.run",
        lambda *_args, **_kwargs: type("Result", (), {"stdout": "https://github.com/vaishnavsawant1994-stack/Vishnu-V3.git"})(),
    )
    for path in (".env", "../outside.py", "src/**", r"src\..\outside.py", r"C:\outside.py"):
        with pytest.raises((PermissionError, ValueError)):
            service.create_plan(project["id"], engineering_paths=[path])


def test_live_work_execute_uses_existing_p10_path_and_updates_snapshot(tmp_path):
    service, store, _autonomy = _service(tmp_path)
    project = _project(store)
    created = service.create_plan(project["id"])
    plan_id = created["p10_plan"]["id"]

    snapshot = service.execute_task(
        project["id"],
        plan_id,
        "research",
        device_id="device-1",
        session_id="session-1",
        reauthenticated_at=None,
    )

    assert snapshot["live_work"]["state"] == "COMPLETED"
    assert snapshot["live_work"]["task_counts"]["COMPLETED"] == 1
    assert snapshot["p10_plan"]["tasks"][0]["result_ref"] == "read-only-orchestration"


def test_completed_project_task_opens_canonical_work_order_for_read_only_review(tmp_path):
    service, store, autonomy = _service(tmp_path)
    project = _project(store)
    created = service.create_plan(project["id"])
    plan_id = created["p10_plan"]["id"]

    snapshot = service.execute_task(
        project["id"],
        plan_id,
        "research",
        device_id="device-1",
        session_id="session-1",
        reauthenticated_at=None,
    )
    detail = WorkOrderDetailService(
        {"advanced_autonomy": autonomy}, store
    ).detail(project["id"], plan_id, "research")

    canonical_order = snapshot["work_plan"]["work_orders"][0]
    assert snapshot["live_work"]["state"] == "COMPLETED"
    assert detail["work_order_id"] == canonical_order["id"]
    assert detail["execution_status"] == "COMPLETED"
    assert detail["read_only"] is True


def test_p6_gate_block_is_reported_as_blocked_without_dispatching(tmp_path):
    service, store, autonomy = _service(tmp_path)
    project = _project(store)
    created = service.create_plan(project["id"])
    plan_id = created["p10_plan"]["id"]
    plan = autonomy.plan(plan_id, owner_id="owner")
    task = plan["tasks"][0]
    task["requested_tool"] = "system_info"
    autonomy._save_plan(plan)

    class _BlockedOperations:
        def __init__(self):
            self.execute_count = 0

        def create_plan(self, *_args, **_kwargs):
            return {"id": "blocked-operation-plan"}

        def execute(self, *_args, **_kwargs):
            self.execute_count += 1
            if self.execute_count == 1:
                return {"started": False, "blocked": True, "reason": "P6 qualification required"}
            return {
                "started": True,
                "operation": {
                    "status": "verified",
                    "outcome_state": "VERIFIED",
                    "operation_id": "op-verified-after-resume",
                },
            }

    operations = _BlockedOperations()
    autonomy.operations = operations
    snapshot = service.execute_task(
        project["id"], plan_id, "research", device_id="device-1",
        session_id="session-1", reauthenticated_at=None,
    )
    work_order = snapshot["work_plan"]["work_orders"][0]
    attempt = autonomy._work_bridge.work.list_attempts(work_order["id"])[-1]

    assert operations.execute_count == 1
    assert snapshot["p10_plan"]["tasks"][0]["status"] == "BLOCKED"
    assert snapshot["p10_plan"]["tasks"][0]["block_reason"] == "P6 qualification required"
    assert snapshot["live_work"]["blocked_task_ids"] == ["research"]
    assert work_order["status"] == "blocked"
    assert attempt.status.value == "blocked"
    assert attempt.metadata["block_reason"] == "P6 qualification required"

    resumed = service.resume(project["id"], plan_id)
    assert resumed["live_work"]["ready_task_ids"] == ["research"]
    assert resumed["p10_plan"]["tasks"][0]["status"] == "WAITING"

    completed = service.execute_task(
        project["id"], plan_id, "research", device_id="device-1",
        session_id="session-1", reauthenticated_at=None,
    )
    attempts = autonomy._work_bridge.work.list_attempts(work_order["id"])
    assert operations.execute_count == 2
    assert completed["live_work"]["state"] == "COMPLETED"
    assert [item.status.value for item in attempts] == ["cancelled", "succeeded"]
    assert attempts[0].metadata["block_reason"] == "P6 qualification required"


def test_project_live_controls_pause_resume_and_cancel_existing_p10_plan(tmp_path):
    service, store, _autonomy = _service(tmp_path)
    project = _project(store)
    created = service.create_plan(project["id"])
    plan_id = created["p10_plan"]["id"]

    paused = service.pause(project["id"], plan_id)
    assert paused["live_work"]["state"] == "PAUSED"
    resumed = service.resume(project["id"], plan_id)
    assert resumed["live_work"]["state"] == "READY"
    cancelled = service.cancel(
        project["id"],
        plan_id,
        reason="owner stopped this project",
        device_id="device-1",
        session_id="session-1",
    )
    assert cancelled["live_work"]["state"] == "CANCELLED"


def test_project_work_plan_cannot_be_controlled_from_another_project(tmp_path):
    service, store, _autonomy = _service(tmp_path)
    first = _project(store, "First")
    second = _project(store, "Second")
    created = service.create_plan(first["id"])

    with pytest.raises(KeyError, match="project work plan not found"):
        service.pause(second["id"], created["p10_plan"]["id"])


def test_project_work_history_exposes_one_grouped_source_with_versioned_work(tmp_path):
    service, store, autonomy = _service(tmp_path)
    project = _project(store)
    created = service.create_plan(project["id"])
    plan_id = created["p10_plan"]["id"]
    autonomy.replan(
        plan_id,
        [
            {
                "id": "review",
                "objective": "Review the research deliverable",
                "required_capabilities": ["review"],
            }
        ],
        reason="owner requested review",
        trigger="owner_instruction",
    )

    history = service.history(project["id"])

    assert history["authority"] == "history_only"
    assert len(history["plans"]) == 1
    source = history["plans"][0]
    assert source["source_p10_plan_id"] == plan_id
    assert source["work_plan"]["version"] == 2
    assert [version["version"] for version in source["versions"]] == [1, 2]
    assert source["deltas"][0]["reason"] == "owner requested review"


def test_project_replan_creates_reviewed_version_and_records_owner_direction(tmp_path):
    service, store, autonomy = _service(tmp_path)
    project = _project(store)
    created = service.create_plan(project["id"])
    plan_id = created["p10_plan"]["id"]

    result = service.replan_plan(
        project["id"],
        plan_id,
        query="Add an independent review step",
        reason="Owner requested an independent review",
    )

    snapshot = service.snapshot(project["id"])
    history = service.history(project["id"])["plans"][0]
    assert result["created"] is True
    assert snapshot["work_plan"]["version"] == 2
    assert snapshot["p10_plan"]["replan_count"] == 1
    assert history["deltas"][0]["reason"] == "Owner requested an independent review"
    assert [item["version"] for item in history["versions"]] == [1, 2]
    assert autonomy.plan(plan_id, owner_id="owner")["state"] == "READY"


def test_project_replan_rejects_approval_pending_work(tmp_path):
    service, store, autonomy = _service(tmp_path)
    project = _project(store)
    created = service.create_plan(project["id"])
    plan_id = created["p10_plan"]["id"]
    plan = autonomy.plan(plan_id, owner_id="owner")
    plan["tasks"][0]["status"] = "WAITING_APPROVAL"
    autonomy._save_plan(plan)

    with pytest.raises(RuntimeError, match="active, approval-pending"):
        service.replan_plan(project["id"], plan_id, reason="Change the task order")

    assert service.snapshot(project["id"])["work_plan"]["version"] == 1


def test_project_replan_requires_latest_plan_and_unchanged_goal(tmp_path):
    service, store, _autonomy = _service(tmp_path)
    project = _project(store)
    first = service.create_plan(project["id"])
    store.update(project["id"], {"instructions": "Use only local references."})
    second = service.create_plan(project["id"])

    with pytest.raises(KeyError, match="latest project work plan"):
        service.replan_plan(project["id"], first["p10_plan"]["id"])
    store.update(project["id"], {"instructions": "Use only local references and cite every claim."})
    with pytest.raises(ValueError, match="generate a fresh WorkPlan"):
        service.replan_plan(project["id"], second["p10_plan"]["id"])


def test_project_replan_route_requires_trusted_session_and_uses_existing_planner(tmp_path):
    service, store, autonomy = _service(tmp_path)
    project = _project(store)
    created = service.create_plan(project["id"])
    app = FastAPI()
    app.include_router(project_work_router(
        {"advanced_autonomy": autonomy, "device_registry": _DeviceRegistry()}, store
    ))
    client = TestClient(app)
    client.cookies.set("pa_device", "device-1")
    client.cookies.set("pa_token", "token-1")
    path = f"/iphone/api/projects/{project['id']}/work/{created['p10_plan']['id']}/replan"

    denied = client.post(path, json={"reason": "Refresh the review plan"})
    assert denied.status_code == 401
    assert service.snapshot(project["id"])["work_plan"]["version"] == 1

    token = set_trusted_request(TrustedRequestContext("device-1", "session-1"))
    try:
        response = client.post(path, json={"query": "Add another review", "reason": "Owner requested review"})
    finally:
        reset_trusted_request(token)

    assert response.status_code == 200
    assert response.json()["created"] is True
    assert service.snapshot(project["id"])["work_plan"]["version"] == 2
