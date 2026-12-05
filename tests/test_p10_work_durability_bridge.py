import sqlite3

from future_intelligence.work_orchestration import DurableWorkStore, P10WorkBridge


def test_p10_bridge_installs_durable_work_schema_without_claiming_authority():
    connection = sqlite3.connect(":memory:")
    connection.row_factory = sqlite3.Row
    try:
        bridge = P10WorkBridge(connection)

        versions = {
            int(row[0])
            for row in connection.execute("SELECT version FROM work_schema_migrations")
        }
        assert 3 in versions
        assert isinstance(bridge.work, DurableWorkStore)
        assert bridge.mode == "observe_only"
        assert bridge.status()["durability_schema"] == 3
    finally:
        connection.close()


def test_p10_plan_projection_rolls_back_goal_and_watermarks_on_failure():
    connection = sqlite3.connect(":memory:")
    connection.row_factory = sqlite3.Row
    try:
        bridge = P10WorkBridge(connection)
        goal = {
            "id": "goal-1",
            "owner_id": "owner-1",
            "description": "Atomic projection",
            "created_at": 1.0,
            "updated_at": 2.0,
        }
        plan = {
            "id": "plan-1",
            "state": "READY",
            "created_at": 3.0,
            "updated_at": 4.0,
            "tasks": [{"id": "task-1", "objective": "Check"}],
        }

        def fail_save(*_args, **_kwargs):
            raise RuntimeError("simulated Work store failure")

        bridge.work.save_plan = fail_save
        try:
            bridge.project_plan(plan, goal)
        except RuntimeError as exc:
            assert str(exc) == "simulated Work store failure"
        else:
            raise AssertionError("projection failure was swallowed")

        assert connection.execute("SELECT COUNT(*) FROM work_goals").fetchone()[0] == 0
        assert connection.execute("SELECT COUNT(*) FROM work_plans").fetchone()[0] == 0
        assert connection.execute("SELECT COUNT(*) FROM work_projection_state").fetchone()[0] == 0
    finally:
        connection.close()
