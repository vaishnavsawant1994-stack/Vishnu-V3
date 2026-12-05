from pathlib import Path

from automation.work_bridge import AutomationWorkBridge
from core.events import EventBus
from future_intelligence.work_orchestration.event_normalization import CANONICAL_WORK_EVENTS, WorkEventNormalizer
from future_intelligence.work_orchestration.notification_bridge import WORK_NOTIFICATION_EVENTS, WorkNotificationBridge
from notifications.service import NotificationService


class _Registry:
    def list(self):
        return [{"id": "device-1", "revoked": False, "metadata": {}}]

    def metadata(self, _device_id):
        return {}

    def set_metadata(self, *_args, **_kwargs):
        return True


class _Preferences:
    def get(self, key, default=None):
        if key == "notifications_preferences":
            return {"quiet_hours": {"enabled": False}}
        return default

    def set(self, *_args, **_kwargs):
        return True


def test_every_canonical_work_event_has_a_safe_owner_notification(tmp_path):
    assert set(WORK_NOTIFICATION_EVENTS) == set(CANONICAL_WORK_EVENTS)

    class Preferences:
        def get(self, key, default=None):
            if key != "notifications_preferences":
                return default
            return {
                "quiet_hours": {"enabled": False},
                "events": {
                    category: {"enabled": True, "channels": ["in_app"]}
                    for category in ("workflow_updates", "work_completed", "needs_review", "blocked_work")
                },
            }

        def set(self, *_args, **_kwargs):
            return True

    events = EventBus()
    notifications = NotificationService(
        tmp_path / "all-work-events.sqlite3", _Registry(), events=events,
        owner_preferences=Preferences(), start_scheduler=False,
    )
    bridge = WorkNotificationBridge(events, notifications)
    try:
        for name in CANONICAL_WORK_EVENTS:
            events.emit(
                name, event_id=f"event-{name}", goal_id="goal-1", project_id="project-1",
                plan_id="plan-1", work_plan_id="work-plan-1", task_id="task-1",
                work_order_id="work-order-1", claim_id="claim-1", evidence_id="evidence-1",
                token="private-token", failure="private provider details",
            )

        rows = notifications.list("device-1", limit=100)
        assert len(rows) == len(CANONICAL_WORK_EVENTS)
        assert {row["event_type"] for row in rows} == set(CANONICAL_WORK_EVENTS)
        assert all(row["source_type"] == "work" for row in rows)
        assert all(row["project_id"] == "project-1" for row in rows)
        assert all(row["source_id"] == "work-order-1" for row in rows)
        assert "private-token" not in str(rows)
        assert "private provider details" not in str(rows)
    finally:
        bridge.close()
        notifications.close()


def _setup(tmp_path: Path):
    events = EventBus()
    notifications = NotificationService(
        tmp_path / "notifications.sqlite3",
        _Registry(),
        events=events,
        owner_preferences=_Preferences(),
        start_scheduler=False,
    )
    bridge = WorkNotificationBridge(events, notifications)
    return events, notifications, bridge


def test_work_notification_bridge_deduplicates_same_canonical_transition(tmp_path):
    events, notifications, bridge = _setup(tmp_path)
    payload = {
        "event_id": "wait-1",
        "goal_id": "goal-1",
        "plan_id": "plan-1",
        "task_id": "task-1",
        "operation_id": "op-1",
        "state": "WAITING_APPROVAL",
    }
    events.emit("work.order.waiting_approval", **payload)
    events.emit("work.order.waiting_approval", **payload)

    rows = notifications.list("device-1")
    assert len(rows) == 1
    assert rows[0]["category"] == "needs_review"
    assert rows[0]["title"] == "Needs your review"
    bridge.close(); notifications.close()


def test_raw_p10_completion_no_longer_creates_notification_and_canonical_completion_does(tmp_path):
    events, notifications, bridge = _setup(tmp_path)
    common = {
        "goal_id": "goal-1",
        "plan_id": "plan-1",
        "task_id": "task-1",
        "operation_id": "op-1",
    }
    events.emit("p10.task_dispatched", **common, state="RUNNING")
    events.emit("p10.task_dispatched", **common, state="COMPLETED")
    assert notifications.list("device-1") == []

    events.emit("work.order.completed", **common, event_id="canonical-complete-1", state="COMPLETED")
    rows = notifications.list("device-1")
    assert len(rows) == 1
    assert rows[0]["category"] == "work_completed"
    assert "verified" in rows[0]["body"].lower()
    bridge.close(); notifications.close()


def test_recovery_and_rejected_review_use_existing_attention_categories(tmp_path):
    events, notifications, bridge = _setup(tmp_path)
    # Raw P10 uncertainty is ignored by the notification bridge after normalization.
    events.emit(
        "p10.task_dispatched",
        goal_id="goal-1",
        plan_id="plan-1",
        task_id="task-1",
        operation_id="op-1",
        state="UNCERTAIN",
        project_name="Sensitive Project Name",
    )
    assert notifications.list("device-1") == []

    events.emit(
        "work.order.recovery_required",
        event_id="recovery-1",
        goal_id="goal-1",
        plan_id="plan-1",
        task_id="task-1",
        operation_id="op-1",
        state="UNCERTAIN",
        project_name="Sensitive Project Name",
    )
    events.emit(
        "work.review.rejected",
        event_id="review-1",
        project_id="project-1",
        work_order_id="wo-1",
    )
    rows = notifications.list("device-1")
    assert {row["category"] for row in rows} == {"blocked_work", "needs_review"}
    assert all("Sensitive Project Name" not in row["body"] for row in rows)
    bridge.close(); notifications.close()


def test_failed_p10_task_is_normalized_to_generic_owner_notification(tmp_path):
    events = EventBus()
    notifications = NotificationService(
        tmp_path / "failed-work-notifications.sqlite3", _Registry(), events=events,
        owner_preferences=_Preferences(), start_scheduler=False,
    )
    normalizer = WorkEventNormalizer(events)
    bridge = WorkNotificationBridge(events, notifications)

    events.emit(
        "p10.task_dispatched",
        goal_id="goal-failed-1",
        project_id="project-1",
        plan_id="plan-1",
        task_id="task-1",
        operation_id="operation-1",
        state="FAILED",
        project_name="Private Project Name",
        failure="private provider response",
    )

    rows = notifications.list("device-1")
    assert len(rows) == 1
    assert rows[0]["category"] == "blocked_work"
    assert rows[0]["event_type"] == "work.order.blocked"
    assert rows[0]["source_type"] == "work"
    assert rows[0]["project_id"] == "project-1"
    assert rows[0]["title"] == "Blocked work"
    assert "Private Project Name" not in str(rows)
    assert "private provider response" not in str(rows)
    bridge.close(); normalizer.close(); notifications.close()


def test_approval_and_trusted_device_events_create_generic_owner_notifications(tmp_path):
    events, notifications, bridge = _setup(tmp_path)
    events.emit('approval.required', approval_id='approval-1', tool='sensitive.operation', api_key='must-not-leak')
    events.emit('approval.recovery_required', approval_id='approval-2', failure='credential rejected')
    events.emit('device.revoked', device_id='device-2', device_name='Private Device Name')
    events.emit('owner.device.recovered', device_id='device-3')
    events.emit('owner.session.revoked', event_id='session-4', session_id='session-4',
                device_id='device-4', session_kind='native', token='must-not-leak-session-token',
                private_label='Private Phone')
    events.emit('emergency.stop', enabled=True)

    rows = notifications.list('device-1', limit=20)
    assert {row['category'] for row in rows} == {'needs_review', 'blocked_work', 'security_alerts'}
    assert {row['event_type'] for row in rows} == {
        'approval.required', 'approval.recovery_required', 'device.revoked',
        'owner.device.recovered', 'owner.session.revoked', 'emergency.stop',
    }
    serialized = str(rows)
    for secret in ('sensitive.operation', 'must-not-leak', 'credential rejected',
                   'Private Device Name', 'must-not-leak-session-token', 'Private Phone'):
        assert secret not in serialized
    bridge.close(); notifications.close()


def test_owner_credential_and_recovery_changes_create_distinct_generic_security_alerts(tmp_path):
    events, notifications, bridge = _setup(tmp_path)
    changes = [
        ('owner.security.configured', 'security-1', {'method': 'password', 'device_id': 'device-1'}),
        ('owner.password.updated', 'security-2', {'device_id': 'device-1', 'password': 'must-not-leak'}),
        ('owner.passkey.registered', 'security-3', {'device_id': 'device-1', 'credential': 'credential-secret'}),
        ('owner.passkey.removed', 'security-4', {'device_id': 'device-1', 'passkey_name': 'Private passkey'}),
        ('owner.recovery.used', 'security-5', {'device_id': 'device-1', 'recovery_code': 'one-time-secret'}),
        ('owner.recovery.regenerated', 'security-6', {'device_id': 'device-1', 'count': 8}),
    ]
    for event_name, event_id, payload in changes:
        events.emit(event_name, event_id=event_id, **payload)
    events.emit(changes[1][0], event_id=changes[1][1], **changes[1][2])

    rows = notifications.list('device-1', limit=20)
    assert len(rows) == len(changes), 'a repeated event ID is deduplicated while distinct security changes remain visible'
    assert {row['event_type'] for row in rows} == {event_name for event_name, _, _ in changes}
    assert all(row['category'] == 'security_alerts' for row in rows)
    serialized = str(rows)
    for secret in ('must-not-leak', 'credential-secret', 'Private passkey', 'one-time-secret'):
        assert secret not in serialized
    bridge.close(); notifications.close()


def test_work_bridge_creates_no_raw_p10_subscription_or_notification_persistence_authority():
    assert not hasattr(WorkNotificationBridge, "_insert")
    assert not hasattr(WorkNotificationBridge, "save_preferences")


def test_failed_workflow_projection_surfaces_safe_workflow_notification(tmp_path):
    events, notifications, bridge = _setup(tmp_path)

    class Engine:
        def _run(self, run_id):
            return {"id": run_id, "started_at": "2026-11-28T08:00:00+00:00"}

        def _workflow(self, workflow_id):
            return {"id": workflow_id, "title": "Private workflow name", "trigger": {"type": "manual"}}

    class UnavailableWorkStore:
        def upsert_goal(self, _goal):
            raise RuntimeError("Private work store path and provider details")

    automation_bridge = AutomationWorkBridge(engine=Engine(), work_store=UnavailableWorkStore(), events=events)
    events.emit("workflow.failed", event_id="workflow-failed-event", run_id="run-51",
                workflow_id="workflow-8", error="Private workflow failure")

    rows = notifications.list("device-1")
    failure = next(row for row in rows if row["event_type"] == "workflow.work_projection_failed")
    assert failure["category"] == "blocked_work"
    assert failure["source_type"] == "workflow"
    assert failure["source_id"] == "run-51"
    assert "Private" not in str(rows)
    automation_bridge.close(); bridge.close(); notifications.close()


class _ProductUpdatePreferences:
    def get(self, key, default=None):
        if key == 'notifications_preferences':
            return {
                'quiet_hours': {'enabled': False},
                'events': {'product_updates': {'enabled': True, 'channels': ['in_app']}},
            }
        return default

def test_release_promotion_creates_opt_in_generic_product_update_notification(tmp_path):
    events = EventBus()
    notifications = NotificationService(
        tmp_path / 'release-notifications.sqlite3', _Registry(), events=events,
        owner_preferences=_ProductUpdatePreferences(), start_scheduler=False,
    )
    assert 'product_updates' in notifications.status('device-1')['supported_events']
    payload = {
        'event_id': 'release-promotion-event-1', 'release_id': 'release-123',
        'status': 'promoted', 'api_key': 'must-not-leak',
    }
    events.emit('owner.release.promoted', **payload)
    events.emit('owner.release.promoted', **payload)
    rows = notifications.list('device-1')
    assert len(rows) == 1
    assert rows[0]['category'] == 'product_updates'
    assert rows[0]['event_type'] == 'owner.release.promoted'
    assert rows[0]['source_id'] == 'release-123'
    assert rows[0]['title'] == 'Vishnu release promoted'
    assert 'api_key' not in str(rows)
    assert 'must-not-leak' not in str(rows)
    assert 'release-123' not in rows[0]['body']
    notifications.close()

def test_release_promotion_is_silent_when_product_updates_are_not_enabled(tmp_path):
    events, notifications, bridge = _setup(tmp_path)
    events.emit('owner.release.promoted', event_id='release-promotion-event-2', release_id='release-456')
    assert notifications.list('device-1') == []
    bridge.close(); notifications.close()
