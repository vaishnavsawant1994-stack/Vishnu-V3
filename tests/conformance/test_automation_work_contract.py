from __future__ import annotations

import sqlite3

from automation.engine import AutomationEngine
from automation.work_bridge import AutomationWorkBridge
from core.events import EventBus
from future_intelligence.work_orchestration.durable_store import DurableWorkStore


class Engine:
    def list(self):
        return [{"id":"a1","title":"Daily brief","next_run_at":"2026-10-10T08:00:00+00:00","last_run_at":None,"created_at":"2026-10-01T00:00:00+00:00"}]


def test_simple_scheduled_automation_uses_scheduled_occurrence_identity():
    con=sqlite3.connect(":memory:");con.row_factory=sqlite3.Row;work=DurableWorkStore(connection=con);events=EventBus();bridge=AutomationWorkBridge(engine=Engine(),work_store=work,events=events)
    one=bridge.record_automation("a1",event_type="completed");two=bridge.record_automation("a1",event_type="completed")
    assert one["work_order_id"]==two["work_order_id"]
    order=work.get_order(one["work_order_id"])
    assert order.resource_scope.metadata["occurrence_identity"]=="2026-10-10T08:00:00+00:00"


def test_scheduled_automation_is_visible_in_canonical_work_before_execution(tmp_path):
    events = EventBus()
    work_connection = sqlite3.connect(":memory:")
    work_connection.row_factory = sqlite3.Row
    work = DurableWorkStore(connection=work_connection)
    projected = []
    events.subscribe("automation.work_projected", projected.append)

    class Executor:
        def chat(self, _prompt):
            assert projected, "the scheduled occurrence must reach canonical Work before its action starts"
            order = work.get_order(projected[-1]["work_order_id"])
            assert order.status.value == "running"
            return "brief ready"

    engine = AutomationEngine(
        tmp_path / "automation.sqlite3",
        executor=Executor(),
        events=events,
    )
    AutomationWorkBridge(engine=engine, work_store=work, events=events)
    engine.create(
        "Morning brief",
        "Prepare the brief",
        "2026-11-20T08:00:00+00:00",
        interval_seconds=3600,
    )
    engine._run_one(engine.list()[0])

    assert len(projected) == 2
    assert projected[0]["work_order_id"] == projected[1]["work_order_id"]
    order = work.get_order(projected[0]["work_order_id"])
    assert order.status.value == "completed"
    assert order.resource_scope.metadata["occurrence_identity"] == "2026-11-20T08:00:00+00:00"
    assert order.workflow_run_id == f"automation:{projected[0]['automation_id']}:2026-11-20T08:00:00+00:00"
    engine.stop()
