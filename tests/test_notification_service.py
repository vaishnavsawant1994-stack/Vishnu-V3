from __future__ import annotations

from datetime import datetime, timedelta, timezone
import json

from core.events import EventBus
from future_intelligence.everyday import EverydayIntelligence
from notifications.service import DEFAULT_PREFERENCES, NotificationService, _inside_quiet_hours


class Registry:
    def __init__(self):
        self.devices = [{'id': 'trusted-1', 'revoked': 0, 'metadata': {'push.apns.token': ''}}]
        self.values = {}

    def metadata(self, device_id):
        return self.values

    def set_metadata(self, device_id, key, value):
        self.values[key] = value
        return True

    def list(self):
        return self.devices


class FakeApns:
    configured = True

    def __init__(self):
        self.sent = []

    def send_device(self, *args, **kwargs):
        self.sent.append((args, kwargs))


def test_notification_preferences_persist_and_workflow_event_is_idempotent(tmp_path):
    registry, apns = Registry(), FakeApns()
    service = NotificationService(tmp_path / 'notifications.sqlite3', registry, apns)
    try:
        prefs = service.preferences('trusted-1')
        assert prefs['events']['needs_review']['enabled'] is True
        service._on_event('workflow.approval_required', {'run_id': 'run-1'})
        service._on_event('workflow.approval_required', {'run_id': 'run-1'})
        items = service.list('trusted-1')
        assert len(items) == 1
        assert items[0]['category'] == 'needs_review'
        assert items[0]['body'] == 'A workflow is waiting for your approval.'
        assert service.mark_read('trusted-1', items[0]['id'])
        assert service.list('trusted-1')[0]['read_at']
        assert not service.mark_read('other-device', items[0]['id'])
    finally:
        service.close()


def test_surfaced_today_reminder_creates_generic_idempotent_owner_notification(tmp_path):
    events = EventBus()
    registry = Registry()
    registry.values['notifications.preferences'] = json.dumps({
        'events': {'task_reminders': {'enabled': True, 'channels': ['in_app']}},
        'quiet_hours': {'enabled': False},
    })
    service = NotificationService(
        tmp_path / 'notifications.sqlite3', registry, events=events, start_scheduler=False,
    )
    today = EverydayIntelligence(tmp_path / 'today.sqlite3', events=events, timezone_name='UTC')
    observed = []
    events.subscribe('everyday.item.surfaced', observed.append)
    now = datetime(2026, 11, 29, 12, tzinfo=timezone.utc)
    item_id = today.add(
        'reminder', 'Private appointment title', context='Private appointment notes',
        due_at=(now - timedelta(minutes=1)).isoformat(), now=now - timedelta(hours=1),
    )
    try:
        assert len(today.surface_due(now=now)) == 1
        event = observed[0]
        assert event['item_id'] == item_id
        assert event['event_id']
        # Replaying the same due transition must not create a second inbox item.
        events.emit('everyday.item.surfaced', **{key: value for key, value in event.items() if key != 'event'})
        rows = service.list('trusted-1', limit=20)
        assert len(rows) == 1
        assert rows[0]['category'] == 'task_reminders'
        assert rows[0]['event_type'] == 'everyday.item.surfaced'
        assert rows[0]['source_type'] == 'today'
        assert rows[0]['source_id'] == item_id
        assert rows[0]['title'] == 'Today reminder'
        assert rows[0]['body'] == 'A saved Today item is due.'
        assert 'Private appointment' not in str(rows[0])
    finally:
        service.close()


def test_workflow_recovery_and_budget_stops_create_generic_blocked_work_alerts(tmp_path):
    events = EventBus()
    registry = Registry()
    registry.values['notifications.preferences'] = '{"quiet_hours":{"enabled":false}}'
    service = NotificationService(tmp_path / 'notifications.sqlite3', registry, events=events,
                                 start_scheduler=False)
    try:
        events.emit('workflow.recovery_required', event_id='recovery-event-1', run_id='run-recovery',
                    workflow_id='workflow-1', reason='private connector failure')
        events.emit('workflow.budget_exceeded', event_id='budget-event-1', run_id='run-budget',
                    workflow_id='workflow-2', reason='owner data or model details')
        events.emit('workflow.recovery_required', event_id='recovery-event-1', run_id='run-recovery',
                    workflow_id='workflow-1', reason='duplicate event')

        rows = service.list('trusted-1', limit=20)
        by_type = {row['event_type']: row for row in rows}
        assert set(by_type) == {'workflow.recovery_required', 'workflow.budget_exceeded'}
        assert len(rows) == 2
        assert all(row['category'] == 'blocked_work' for row in rows)
        assert by_type['workflow.recovery_required']['source_id'] == 'run-recovery'
        assert by_type['workflow.budget_exceeded']['source_id'] == 'run-budget'
        assert all(row['source_type'] == 'workflow' for row in rows)
        assert 'private connector failure' not in str(rows)
        assert 'owner data or model details' not in str(rows)
    finally:
        service.close()


def test_opted_in_workflow_updates_cover_pause_resume_cancel_and_automation_start(tmp_path):
    events = EventBus()
    registry = Registry()
    registry.values['notifications.preferences'] = (
        '{"quiet_hours":{"enabled":false},"events":{"workflow_updates":{"enabled":true,"channels":["in_app"]}}}'
    )
    service = NotificationService(tmp_path / 'notifications.sqlite3', registry, events=events,
                                 start_scheduler=False)
    try:
        events.emit('workflow.paused', workflow_id='wf-1')
        events.emit('workflow.resumed', workflow_id='wf-1')
        events.emit('workflow.cancelled', run_id='run-1', workflow_id='wf-1', reason='private cancellation detail')
        events.emit('automation.started', automation_id='auto-1', project_name='Private project')

        rows = service.list('trusted-1', limit=20)
        assert len(rows) == 4
        by_type = {row['event_type']: row for row in rows}
        assert set(by_type) == {
            'workflow.paused', 'workflow.resumed', 'workflow.cancelled',
            'automation.started',
        }
        assert by_type['workflow.paused']['category'] == 'workflow_updates'
        assert by_type['workflow.resumed']['category'] == 'workflow_updates'
        assert by_type['workflow.paused']['source_id'] == 'wf-1'
        assert by_type['workflow.cancelled']['source_id'] == 'run-1'
        assert by_type['automation.started']['source_id'] == 'auto-1'
        assert by_type['automation.started']['source_type'] == 'automation'
        assert 'private cancellation detail' not in str(rows)
        assert 'Private project' not in str(rows)
    finally:
        service.close()


def test_recovery_link_and_automation_work_projection_failure_notify_without_private_details(tmp_path):
    events = EventBus()
    registry = Registry()
    registry.values['notifications.preferences'] = (
        '{"quiet_hours":{"enabled":false},"events":{"workflow_updates":{"enabled":true,"channels":["in_app"]}}}'
    )
    service = NotificationService(tmp_path / 'notifications.sqlite3', registry, events=events,
                                 start_scheduler=False)
    try:
        events.emit('workflow.recovery_linked', event_id='recovery-linked-event', run_id='run-45',
                    workflow_id='workflow-4', recovery_transaction_id='recovery-7',
                    private_note='do not show this text')
        events.emit('workflow.work_projection_failed', event_id='workflow-projection-failure-event',
                    run_id='run-46', workflow_id='workflow-5', error_type='PrivateConnectorError',
                    project_name='private project')
        events.emit('automation.work_projection_failed', event_id='automation-projection-failure-event',
                    automation_id='automation-9', error_type='PrivateConnectorError')
        events.emit('automation.work_projection_failed', event_id='automation-projection-failure-event',
                    automation_id='automation-9', error_type='PrivateConnectorError')

        rows = service.list('trusted-1', limit=20)
        by_type = {row['event_type']: row for row in rows}
        assert set(by_type) == {
            'workflow.recovery_linked', 'workflow.work_projection_failed',
            'automation.work_projection_failed',
        }
        assert len(rows) == 3
        assert by_type['workflow.recovery_linked']['category'] == 'workflow_updates'
        assert by_type['workflow.recovery_linked']['source_type'] == 'workflow'
        assert by_type['workflow.recovery_linked']['source_id'] == 'run-45'
        assert by_type['workflow.work_projection_failed']['category'] == 'blocked_work'
        assert by_type['workflow.work_projection_failed']['source_type'] == 'workflow'
        assert by_type['workflow.work_projection_failed']['source_id'] == 'run-46'
        assert by_type['automation.work_projection_failed']['category'] == 'blocked_work'
        assert by_type['automation.work_projection_failed']['source_type'] == 'automation'
        assert by_type['automation.work_projection_failed']['source_id'] == 'automation-9'
        assert 'PrivateConnectorError' not in str(rows)
        assert 'private project' not in str(rows)
        assert 'do not show this text' not in str(rows)
    finally:
        service.close()


def test_opted_in_workflow_updates_cover_creation_and_edits_without_content(tmp_path):
    events = EventBus()
    registry = Registry()
    registry.values['notifications.preferences'] = (
        '{"quiet_hours":{"enabled":false},"events":{"workflow_updates":{"enabled":true,"channels":["in_app"]}}}'
    )
    service = NotificationService(tmp_path / 'notifications.sqlite3', registry, events=events,
                                 start_scheduler=False)
    try:
        events.emit('workflow.created', workflow_id='wf-created', title='Private workflow title')
        events.emit('workflow.updated', workflow_id='wf-edited', title='Another private title')

        rows = service.list('trusted-1', limit=20)
        by_type = {row['event_type']: row for row in rows}
        assert set(by_type) == {'workflow.created', 'workflow.updated'}
        assert by_type['workflow.created']['source_type'] == 'workflow'
        assert by_type['workflow.created']['source_id'] == 'wf-created'
        assert by_type['workflow.updated']['source_id'] == 'wf-edited'
        assert 'Private workflow title' not in str(rows)
        assert 'Another private title' not in str(rows)
    finally:
        service.close()


def test_opted_in_workflow_updates_cover_archive_restore_and_skipped_runs(tmp_path):
    events = EventBus()
    registry = Registry()
    registry.values['notifications.preferences'] = (
        '{"quiet_hours":{"enabled":false},"events":{"workflow_updates":{"enabled":true,"channels":["in_app"]}}}'
    )
    service = NotificationService(tmp_path / 'notifications.sqlite3', registry, events=events,
                                 start_scheduler=False)
    try:
        events.emit('workflow.archived', workflow_id='wf-archived', title='Private archived workflow')
        events.emit('workflow.restored', workflow_id='wf-restored', title='Private restored workflow')
        events.emit('workflow.skipped', workflow_id='wf-skipped', reason='Private skip reason')
        events.emit('automation.skipped', automation_id='auto-skipped', reason='Private automation detail')

        rows = service.list('trusted-1', limit=20)
        by_type = {row['event_type']: row for row in rows}
        assert set(by_type) == {
            'workflow.archived', 'workflow.restored', 'workflow.skipped', 'automation.skipped',
        }
        assert by_type['workflow.archived']['source_type'] == 'workflow'
        assert by_type['workflow.archived']['source_id'] == 'wf-archived'
        assert by_type['workflow.restored']['source_id'] == 'wf-restored'
        assert by_type['workflow.skipped']['source_id'] == 'wf-skipped'
        assert by_type['automation.skipped']['source_type'] == 'automation'
        assert by_type['automation.skipped']['source_id'] == 'auto-skipped'
        assert 'Private archived workflow' not in str(rows)
        assert 'Private restored workflow' not in str(rows)
        assert 'Private skip reason' not in str(rows)
        assert 'Private automation detail' not in str(rows)
    finally:
        service.close()


def test_reused_notification_writer_commits_and_preserves_deduplication(tmp_path):
    path = tmp_path / 'notifications.sqlite3'
    service = NotificationService(path, Registry(), start_scheduler=False)
    try:
        assert service._insert('trusted-1', 'event-1', 'work_completed', 'Done', 'Saved')
        assert not service._insert('trusted-1', 'event-1', 'work_completed', 'Done', 'Saved')
        assert len(service.list('trusted-1')) == 1
    finally:
        service.close()

    reopened = NotificationService(path, Registry(), start_scheduler=False)
    try:
        items = reopened.list('trusted-1')
        assert len(items) == 1
        assert items[0]['title'] == 'Done'
        assert items[0]['body'] == 'Saved'
        assert not reopened._insert('trusted-1', 'event-1', 'work_completed', 'Changed', 'Ignored')
    finally:
        reopened.close()


def test_quiet_hours_cross_midnight_and_timezone():
    config = {'quiet_hours': {'enabled': True, 'start': '22:00', 'end': '08:00', 'timezone': 'Asia/Kolkata'}}
    assert _inside_quiet_hours(config, datetime(2025, 1, 1, 18, 0, tzinfo=timezone.utc))
    assert not _inside_quiet_hours(config, datetime(2025, 1, 1, 5, 0, tzinfo=timezone.utc))
    assert DEFAULT_PREFERENCES['daily_summary']['time'] == '08:00'


def test_summaries_report_only_this_devices_completed_period_inbox(tmp_path):
    service = NotificationService(tmp_path / 'notifications.sqlite3', Registry(), start_scheduler=False)
    start = datetime(2025, 2, 1, tzinfo=timezone.utc)
    end = datetime(2025, 2, 2, tzinfo=timezone.utc)
    try:
        service._insert('trusted-1', 'work-yesterday', 'work_completed', 'Work complete', 'Done')
        service._insert('trusted-1', 'security-yesterday', 'security_alerts', 'Security update', 'Changed')
        service._insert('trusted-1', 'dismissed-yesterday', 'work_completed', 'Dismissed', 'Hidden')
        service._insert('trusted-1', 'today', 'work_completed', 'Today', 'Outside period')
        service._insert('other-device', 'other-device', 'work_completed', 'Private', 'Other device')
        with service._connect() as con:
            con.execute("UPDATE notifications SET created_at=? WHERE dedupe_key='work-yesterday'", ('2025-02-01T12:00:00+00:00',))
            con.execute("UPDATE notifications SET created_at=? WHERE dedupe_key='security-yesterday'", ('2025-02-01T13:00:00+00:00',))
            con.execute("UPDATE notifications SET created_at=? WHERE dedupe_key='dismissed-yesterday'", ('2025-02-01T14:00:00+00:00',))
            con.execute("UPDATE notifications SET created_at=? WHERE dedupe_key='today'", ('2025-02-02T00:00:00+00:00',))
            con.execute("UPDATE notifications SET created_at=? WHERE dedupe_key='other-device'", ('2025-02-01T15:00:00+00:00',))
        dismissed = next(row for row in service.list('trusted-1') if row['title'] == 'Dismissed')
        assert service.dismiss('trusted-1', dismissed['id'])
        assert service.mark_read('trusted-1', next(row for row in service.list('trusted-1') if row['title'] == 'Work complete')['id'])

        body = service._summary_body('trusted-1', start, end, 'Yesterday')

        assert body == 'Yesterday: 2 inbox updates (1 security, 1 work); 1 unread.'
        assert 'Private' not in body and 'Today' not in body and 'Dismissed' not in body
        empty_start = end + timedelta(days=1)
        assert service._summary_body('trusted-1', empty_start, empty_start + timedelta(days=1), 'Yesterday') == \
            'Yesterday: no new inbox updates were recorded.'
    finally:
        service.close()


def test_daily_summary_scheduler_delivers_real_yesterday_counts_once(tmp_path):
    service = NotificationService(tmp_path / 'notifications.sqlite3', Registry(), start_scheduler=False)
    scheduled_at = datetime(2025, 2, 2, 3, 0, tzinfo=timezone.utc)  # 08:30 in the default owner timezone.
    try:
        service._insert('trusted-1', 'yesterday-work', 'work_completed', 'Done', 'Private work details')
        with service._connect() as con:
            con.execute("UPDATE notifications SET created_at=? WHERE dedupe_key='yesterday-work'",
                        ('2025-02-01T12:00:00+00:00',))

        service._deliver_due_summaries(now=scheduled_at)
        service._deliver_due_summaries(now=scheduled_at)

        summaries = [item for item in service.list('trusted-1') if item['category'] == 'daily_summary']
        assert len(summaries) == 1
        assert summaries[0]['title'] == 'Daily summary'
        assert summaries[0]['body'] == 'Yesterday: 1 inbox update (1 work); 1 unread.'
        assert 'Private work details' not in summaries[0]['body']
    finally:
        service.close()


def test_weekly_summary_scheduler_uses_owner_local_week_and_weekday(tmp_path):
    registry = Registry()
    registry.values['notifications.preferences'] = json.dumps({
        'quiet_hours': {'enabled': False, 'timezone': 'Asia/Kolkata'},
        'daily_summary': {'enabled': False, 'time': '08:00'},
        'weekly_summary': {'enabled': True, 'weekday': 0, 'time': '08:00'},
    })
    service = NotificationService(tmp_path / 'notifications.sqlite3', registry, start_scheduler=False)
    try:
        service._insert('trusted-1', 'inside-week', 'security_alerts', 'Security', 'Private')
        service._insert('trusted-1', 'before-week', 'work_completed', 'Before', 'Outside')
        service._insert('trusted-1', 'at-week-end', 'work_completed', 'End', 'Outside')
        with service._connect() as con:
            con.execute("UPDATE notifications SET created_at='2025-01-27T00:00:00+00:00' WHERE dedupe_key='inside-week'")
            con.execute("UPDATE notifications SET created_at='2025-01-26T18:29:00+00:00' WHERE dedupe_key='before-week'")
            con.execute("UPDATE notifications SET created_at='2025-02-02T18:30:00+00:00' WHERE dedupe_key='at-week-end'")

        service._deliver_due_summaries(now=datetime(2025, 2, 2, 3, 0, tzinfo=timezone.utc))
        assert not any(row['category'] == 'weekly_summary' for row in service.list('trusted-1'))
        service._deliver_due_summaries(now=datetime(2025, 2, 3, 3, 0, tzinfo=timezone.utc))

        summaries = [item for item in service.list('trusted-1') if item['category'] == 'weekly_summary']
        assert len(summaries) == 1
        assert summaries[0]['body'] == 'Last 7 days: 1 inbox update (1 security); 1 unread.'
        assert 'Private' not in summaries[0]['body'] and 'Outside' not in summaries[0]['body']
    finally:
        service.close()
