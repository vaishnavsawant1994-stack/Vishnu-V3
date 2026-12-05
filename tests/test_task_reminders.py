from datetime import datetime, timezone

from notifications.service import NotificationService
from projects.store import ProjectStore


class _Registry:
    def list(self):
        return [{"id": "device-1", "revoked": False, "metadata": {}}]

    def metadata(self, _device_id):
        return {}


class _OwnerPreferences:
    def get(self, key, default=None):
        if key == "notifications_preferences":
            return {
                "events": {"task_reminders": {"enabled": True, "channels": ["in_app"]}},
                "quiet_hours": {"enabled": False},
                "daily_summary": {"enabled": False},
                "weekly_summary": {"enabled": False},
            }
        return default


def test_project_store_selects_due_and_overdue_active_tasks_only(tmp_path):
    store = ProjectStore(tmp_path / "projects.sqlite3")
    project = store.create(name="Reminder project")
    store.add_task(project["id"], title="Due today", due_date="2026-11-17")
    store.add_task(project["id"], title="Overdue", due_date="2026-11-16")
    store.add_task(project["id"], title="Future", due_date="2026-11-18")
    store.add_task(project["id"], title="Done", due_date="2026-11-15")
    completed = next(task for task in store.get(project["id"])["tasks"] if task["title"] == "Done")
    store.update_task(project["id"], completed["id"], {"status": "done"})

    rows = store.tasks_due_for_reminder("2026-11-17")

    assert {row["title"] for row in rows} == {"Due today", "Overdue"}
    assert all(row["project_name"] == "Reminder project" for row in rows)


def test_task_reminders_are_due_time_gated_and_deduplicated_per_device_day(tmp_path):
    requested_days = []

    def task_provider(day):
        requested_days.append(day)
        return [
            {"id": "due-1", "title": "Review notes", "due_date": day, "project_id": "project-1", "project_name": "Notes"},
            {"id": "late-1", "title": "Send invoice", "due_date": "2026-11-16", "project_id": "project-1", "project_name": "Billing"},
        ]

    service = NotificationService(
        tmp_path / "notifications.sqlite3", _Registry(),
        owner_preferences=_OwnerPreferences(), task_provider=task_provider,
        start_scheduler=False,
    )
    try:
        config = service.preferences("device-1")
        before_delivery = datetime(2026, 11, 17, 7, 59, tzinfo=timezone.utc)
        delivery_time = datetime(2026, 11, 17, 8, 0, tzinfo=timezone.utc)

        assert service._deliver_task_reminders("device-1", config, before_delivery) == 0
        assert service._deliver_task_reminders("device-1", config, delivery_time) == 2
        assert service._deliver_task_reminders("device-1", config, delivery_time) == 0
        assert requested_days == ["2026-11-17", "2026-11-17"]

        rows = service.list("device-1")
        assert len(rows) == 2
        by_source = {row["source_id"]: row for row in rows}
        assert by_source["due-1"]["title"] == "Task due today"
        assert by_source["late-1"]["title"] == "Overdue task"
        assert by_source["late-1"]["event_type"] == "task.reminder_due"
        assert "task_reminders" in service.status("device-1")["supported_events"]
    finally:
        service.close()


def test_real_project_store_task_reaches_the_device_notification_inbox(tmp_path):
    store = ProjectStore(tmp_path / "projects.sqlite3")
    project = store.create(name="Daily reminder verification")
    store.add_task(project["id"], title="Review the launch checklist", due_date="2026-11-17")
    service = NotificationService(
        tmp_path / "notifications.sqlite3", _Registry(),
        owner_preferences=_OwnerPreferences(),
        task_provider=store.tasks_due_for_reminder,
        start_scheduler=False,
    )
    try:
        config = service.preferences("device-1")
        count = service._deliver_task_reminders(
            "device-1", config, datetime(2026, 11, 17, 8, 0, tzinfo=timezone.utc)
        )
        rows = service.list("device-1")
        assert count == 1
        assert len(rows) == 1
        assert rows[0]["title"] == "Task due today"
        assert "Review the launch checklist" in rows[0]["body"]
        assert rows[0]["project_id"] == project["id"]
    finally:
        service.close()


def test_project_task_reminder_polling_stays_inactive_without_provider(tmp_path):
    service = NotificationService(tmp_path / "notifications.sqlite3", _Registry(), start_scheduler=False)
    try:
        # The category also receives canonical Today events, so it remains a
        # supported event category even when Project task polling is absent.
        assert "task_reminders" in service.status("device-1")["supported_events"]
        assert service._deliver_task_reminders(
            "device-1", service.preferences("device-1"),
            datetime(2026, 11, 17, 8, 0, tzinfo=timezone.utc),
        ) == 0
    finally:
        service.close()
