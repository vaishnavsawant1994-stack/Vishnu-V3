from __future__ import annotations

import sqlite3
from types import SimpleNamespace

from activities.projection import ActivitiesProjection
from activities.work_events import WorkEventAudit
from future_intelligence.work_orchestration.durable_store import DurableWorkStore
from future_intelligence.work_orchestration.models import (
    GoalSpec,
    ReadinessStatus,
    WorkOrder,
    WorkOrderStatus,
    WorkPlan,
    WorkPlanStatus,
)
from ui.main_window import MainWindow


class EmptyAudit:
    def audit_entries(self, category=None, limit=1000):
        return []


def _work_store():
    connection = sqlite3.connect(":memory:")
    connection.row_factory = sqlite3.Row
    store = DurableWorkStore(connection=connection)
    goal = GoalSpec(
        id="goal-1", title="Goal", objective="Objective", desired_outcome="Outcome",
        project_id="project-1",
    )
    order = WorkOrder(
        id="work-1", plan_id="plan-1", title="Review launch", objective="Review the launch",
        worker_type="reviewer", project_id="project-1", project_task_id="task-1",
        status=WorkOrderStatus.QUEUED,
    )
    plan = WorkPlan(
        id="plan-1", goal_id="goal-1", version=1, summary="Launch review",
        project_id="project-1", work_orders=(order,), readiness=ReadinessStatus.READY,
        status=WorkPlanStatus.READY,
    )
    store.upsert_goal(goal)
    store.save_plan(plan)
    return store, order


def test_activity_projection_merges_payload_free_canonical_work_events():
    store, order = _work_store()
    store.append_work_event(
        order.id, "work.attempt.started",
        {"prompt": "private execution prompt", "api_key": "must-not-appear"},
        attempt_id="attempt-1",
    )
    store.append_work_event(order.id, "work.verified_completed", {"evidence": "private evidence"})

    projection = ActivitiesProjection(EmptyAudit(), additional_audits=(WorkEventAudit(store),))
    page = projection.page(limit=10, category="work")
    assert {item["action"] for item in page["activities"]} == {
        "work.attempt.started", "work.verified_completed",
    }
    detail = projection.detail(page["activities"][0]["id"])
    assert detail["correlations"]["work_order_id"] == "work-1"
    assert detail["correlations"]["plan_id"] == "plan-1"
    assert len(detail["timeline"]) == 2
    serialized = str(page["activities"])
    assert "Review launch" in serialized
    assert "private execution prompt" not in serialized
    assert "must-not-appear" not in serialized
    assert "private evidence" not in serialized
    assert projection.page(limit=10, category="connector")["activities"] == []


def test_desktop_activity_continues_to_the_existing_canonical_work_detail():
    store, _order = _work_store()
    opened = []
    window = SimpleNamespace(
        runtime={"canonical_work_store": store},
        open_work_detail=lambda project_id, plan_id, work_order_id:
            opened.append((project_id, plan_id, work_order_id)) or True,
    )
    assert MainWindow._open_activity_related(window, "work", "work-1") is True
    assert opened == [("project-1", "plan-1", "work-1")]
    assert MainWindow._open_activity_related(window, "work", "missing") is False
