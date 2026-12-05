from __future__ import annotations

import json
import sqlite3
import threading
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


DEFAULT_PREFERENCES = {
    'events': {
        'task_reminders': {'enabled': False, 'channels': []},
        'work_completed': {'enabled': True, 'channels': ['in_app']},
        'needs_review': {'enabled': True, 'channels': ['in_app']},
        'blocked_work': {'enabled': True, 'channels': ['in_app']},
        'workflow_updates': {'enabled': False, 'channels': []},
        'security_alerts': {'enabled': True, 'channels': ['in_app']},
        # Release promotions can create opt-in, generic product-update alerts.
        'product_updates': {'enabled': False, 'channels': []},
    },
    'quiet_hours': {'enabled': True, 'start': '22:00', 'end': '08:00', 'timezone': 'Asia/Kolkata'},
    'allow_urgent_reviews': True,
    'daily_summary': {'enabled': True, 'time': '08:00'},
    'weekly_summary': {'enabled': False, 'weekday': 0, 'time': '08:00'},
}

EVENTS = {
    'workflow.created': ('workflow_updates', 'Workflow created', 'A workflow was created.'),
    'workflow.updated': ('workflow_updates', 'Workflow updated', 'A workflow was updated.'),
    'workflow.archived': ('workflow_updates', 'Workflow archived', 'A workflow was archived.'),
    'workflow.restored': ('workflow_updates', 'Workflow restored', 'A workflow was restored.'),
    'workflow.skipped': ('workflow_updates', 'Workflow skipped', 'A workflow run was skipped.'),
    'workflow.started': ('workflow_updates', 'Workflow updates', 'A workflow has started.'),
    'workflow.paused': ('workflow_updates', 'Workflow paused', 'A workflow was paused.'),
    'workflow.resumed': ('workflow_updates', 'Workflow resumed', 'A workflow was resumed.'),
    'workflow.cancelled': ('workflow_updates', 'Workflow cancelled', 'A workflow was cancelled.'),
    'workflow.completed': ('work_completed', 'Work completed', 'Vishnu completed a workflow.'),
    'automation.started': ('workflow_updates', 'Automation started', 'Vishnu started an automation.'),
    'automation.skipped': ('workflow_updates', 'Automation skipped', 'An automation run was skipped.'),
    'automation.completed': ('work_completed', 'Work completed', 'Vishnu completed an automation.'),
    'everyday.item.surfaced': ('task_reminders', 'Today reminder', 'A saved Today item is due.'),
    'workflow.approval_required': ('needs_review', 'Needs your review', 'A workflow is waiting for your approval.'),
    'workflow.recovery_required': ('blocked_work', 'Workflow recovery required', 'A workflow needs a recovery decision.'),
    'workflow.recovery_linked': ('workflow_updates', 'Recovery linked', 'A recovery record was linked to a workflow.'),
    'workflow.work_projection_failed': ('blocked_work', 'Workflow could not create Work', 'A workflow could not be added to canonical Work and needs your attention.'),
    'workflow.budget_exceeded': ('blocked_work', 'Workflow stopped at a safety limit', 'A workflow stopped after reaching its configured limits.'),
    'automation.approval_required': ('needs_review', 'Needs your review', 'An automation is waiting for your approval.'),
    'workflow.failed': ('blocked_work', 'Blocked work', 'A workflow needs your attention.'),
    'automation.failed': ('blocked_work', 'Blocked work', 'An automation needs your attention.'),
    'automation.work_projection_failed': ('blocked_work', 'Automation could not create Work', 'An automation could not be added to canonical Work and needs your attention.'),
    'approval.required': ('needs_review', 'Approval required', 'A governed action is waiting for your decision.'),
    'approval.recovery_required': ('blocked_work', 'Action needs recovery', 'A previously approved action needs a recovery decision.'),
    'owner.device.join_requested': ('needs_review', 'New device request', 'A device is waiting for your approval to join Vishnu.'),
    'device.join.approved': ('security_alerts', 'Trusted device approved', 'A trusted device was approved for this owner.'),
    'device.join.denied': ('security_alerts', 'Device request denied', 'A device request to join this owner was denied.'),
    'owner.device.recovered': ('security_alerts', 'Device recovered', 'A device recovery was completed for this owner.'),
    'device.revoked': ('security_alerts', 'Trusted device removed', 'A trusted device was removed from this owner.'),
    'owner.session.revoked': ('security_alerts', 'Owner session signed out', 'An owner browser or app session was signed out.'),
    'owner.security.configured': ('security_alerts', 'Sign-in settings changed', 'Owner sign-in security settings changed.'),
    'owner.password.updated': ('security_alerts', 'Owner password changed', 'The owner password was changed.'),
    'owner.passkey.registered': ('security_alerts', 'Passkey added', 'A passkey was added to this owner account.'),
    'owner.passkey.removed': ('security_alerts', 'Passkey removed', 'A passkey was removed from this owner account.'),
    'owner.recovery.used': ('security_alerts', 'Recovery code used', 'An owner recovery code was used.'),
    'owner.recovery.regenerated': ('security_alerts', 'Recovery codes changed', 'Owner recovery codes were regenerated.'),
    'emergency.stop': ('security_alerts', 'Emergency stop changed', 'The global tool emergency-stop state changed.'),
    'owner.release.promoted': ('product_updates', 'Vishnu release promoted', 'A Vishnu release was promoted in this runtime.'),
}


def _inside_quiet_hours(config: dict, now: datetime) -> bool:
    quiet = config.get('quiet_hours') or {}
    if not quiet.get('enabled'):
        return False
    try:
        local = now.astimezone(ZoneInfo(quiet.get('timezone', 'UTC')))
        start = datetime.strptime(quiet.get('start', '22:00'), '%H:%M').time()
        end = datetime.strptime(quiet.get('end', '08:00'), '%H:%M').time()
    except (ValueError, ZoneInfoNotFoundError):
        return False
    current = local.time().replace(tzinfo=None)
    return start <= current or current < end if start > end else start <= current < end


class NotificationService:
    """Persisted, owner-scoped in-app notifications with optional APNs delivery."""

    def __init__(self, path: Path, registry, apns=None, events=None, *, owner_preferences=None,
                 task_provider=None, start_scheduler: bool = True):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.registry, self.apns, self.events = registry, apns, events
        self.owner_preferences = owner_preferences
        self.task_provider = task_provider
        self._lock = threading.RLock()
        self._stop = threading.Event()
        self._unsubscribers = []
        with self._connect() as con:
            con.execute('''CREATE TABLE IF NOT EXISTS notifications(
                id TEXT PRIMARY KEY, device_id TEXT NOT NULL, dedupe_key TEXT NOT NULL,
                category TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
                created_at TEXT NOT NULL, read_at TEXT,
                UNIQUE(device_id, dedupe_key))''')
        # Own schema only: additive, versioned migration; no second notification store.
        with self._lock, self._connect() as con:
            version = con.execute('PRAGMA user_version').fetchone()[0]
            if version > 2:
                raise RuntimeError('Unsupported future NotificationService schema')
            existing = {row[1] for row in con.execute('PRAGMA table_info(notifications)')}
            for column in ('pinned_at', 'dismissed_at', 'event_type', 'source_type',
                           'source_id', 'project_id', 'workspace_id', 'priority'):
                if column not in existing:
                    con.execute(f'ALTER TABLE notifications ADD COLUMN {column} TEXT')
            con.execute('CREATE INDEX IF NOT EXISTS idx_notifications_device_recent ON notifications(device_id, created_at DESC, id DESC)')
            con.execute('''CREATE TABLE IF NOT EXISTS notification_schedule_receipts(
                device_id TEXT NOT NULL, schedule_key TEXT NOT NULL, created_at TEXT NOT NULL,
                PRIMARY KEY(device_id,schedule_key))''')
            con.execute('PRAGMA user_version=2')
        # Keep the high-volume event write connection open. Opening a SQLite
        # connection for every notification made bursts of 100 writes exceed
        # the bounded persistence latency on Windows. All use is serialized by
        # _lock; check_same_thread is disabled because the scheduler and event
        # bus may call _insert from different threads.
        self._write_connection = sqlite3.connect(
            self.path, timeout=30, check_same_thread=False
        )
        self._scheduler = threading.Thread(target=self._schedule_loop, name='notification-scheduler', daemon=True)
        if start_scheduler:
            self._scheduler.start()
        if events:
            for name in EVENTS:
                self._unsubscribers.append(events.subscribe(name, lambda event, event_name=name: self._on_event(event_name, event)))

    def _connect(self):
        con = sqlite3.connect(self.path, timeout=30)
        con.row_factory = sqlite3.Row
        return con

    def preferences(self, device_id: str) -> dict:
        if self.owner_preferences is not None:
            stored = self.owner_preferences.get('notifications_preferences', {})
        else:
            try:
                stored = json.loads(self.registry.metadata(device_id).get('notifications.preferences', '{}'))
            except (TypeError, ValueError):
                stored = {}
        if not isinstance(stored, dict):
            stored = {}
        return {**json.loads(json.dumps(DEFAULT_PREFERENCES)), **stored,
                'events': {**json.loads(json.dumps(DEFAULT_PREFERENCES['events'])), **(stored.get('events') or {})},
                'quiet_hours': {**DEFAULT_PREFERENCES['quiet_hours'], **(stored.get('quiet_hours') or {})},
                'daily_summary': {**DEFAULT_PREFERENCES['daily_summary'], **(stored.get('daily_summary') or {})},
                'weekly_summary': {**DEFAULT_PREFERENCES['weekly_summary'], **(stored.get('weekly_summary') or {})}}

    def save_preferences(self, device_id: str, config: dict) -> dict:
        if self.owner_preferences is not None:
            self.owner_preferences.set('notifications_preferences', config)
        else:
            value = json.dumps(config, separators=(',', ':'), sort_keys=True)
            if not self.registry.set_metadata(device_id, 'notifications.preferences', value):
                raise KeyError('Active device not found')
        return config

    def _on_event(self, event_name: str, event: dict):
        category, title, body = EVENTS[event_name]
        identity = (event.get('event_id') or event.get('approval_id') or event.get('request_id')
                    or event.get('run_id') or event.get('automation_id') or event.get('release_id')
                    or event.get('device_id') or event.get('transaction_id')
                    or event.get('session_id') or uuid.uuid4())
        event_key = f'{event_name}:{identity}'[:200]
        for device in self.registry.list():
            device_id = device['id']
            if device.get('revoked'):
                continue
            config = self.preferences(device_id)
            rule = config['events'].get(category, {})
            if not rule.get('enabled'):
                continue
            urgent = category == 'needs_review'
            if _inside_quiet_hours(config, datetime.now(timezone.utc)) and not (urgent and config.get('allow_urgent_reviews')):
                continue
            channels = set(rule.get('channels') or [])
            if 'in_app' in channels:
                # Preserve only bounded IDs, not raw event parameters or credentials.
                source_type = ('today' if event_name == 'everyday.item.surfaced' else
                               'work' if event_name.startswith('work.') else
                               'automation' if event_name.startswith('automation.') else
                               'workflow' if event_name.startswith('workflow.') else 'system')
                self._insert(device_id, event_key, category, title, body,
                             event_type=event_name, source_type=source_type,
                             source_id=(event.get('item_id') if event_name == 'everyday.item.surfaced' else None) or ((event.get('automation_id') if event_name.startswith('automation.') else None) or event.get('work_order_id') or event.get('run_id') or event.get('workflow_id') or event.get('automation_id')
                                        or event.get('goal_id') or event.get('work_plan_id') or event.get('plan_id') or event.get('task_id')
                                        or event.get('claim_id') or event.get('evidence_id') or event.get('approval_id') or event.get('request_id') or event.get('release_id')
                                        or event.get('device_id') or event.get('session_id')),
                             project_id=event.get('project_id'), workspace_id=event.get('workspace_id'),
                             priority='high' if category in ('needs_review','blocked_work') else 'normal')
            if 'push' in channels and self.apns and self.apns.configured and device.get('metadata', {}).get('push.apns.token'):
                # Keep lock-screen text generic; never include project or conversation content.
                self.apns.send_device(device_id, title, body, data={'category': category, 'notification_id': event_key})

    def _insert(self, device_id, key, category, title, body, *, event_type=None,
                source_type=None, source_id=None, project_id=None, workspace_id=None, priority=None):
        def bounded(value):
            return str(value)[:120] if value is not None else None
        with self._lock:
            try:
                cursor = self._write_connection.execute('''INSERT OR IGNORE INTO notifications
                    (id,device_id,dedupe_key,category,title,body,created_at,read_at,
                    event_type,source_type,source_id,project_id,workspace_id,priority)
                    VALUES(?,?,?,?,?,?,?,NULL,?,?,?,?,?,?)''',
                    (str(uuid.uuid4()), device_id, str(key)[:180], category, title[:120], body[:500],
                     datetime.now(timezone.utc).isoformat(), bounded(event_type), bounded(source_type),
                     bounded(source_id), bounded(project_id), bounded(workspace_id), bounded(priority)))
                self._write_connection.commit()
                return cursor.rowcount == 1
            except Exception:
                self._write_connection.rollback()
                raise

    _LIST_FIELDS = ('id,category,title,body,created_at,read_at,pinned_at,dismissed_at,'
                    'event_type,source_type,source_id,project_id,workspace_id,priority')

    def list(self, device_id: str, limit: int = 100, *, include_dismissed=False) -> list[dict]:
        with self._connect() as con:
            extra = '' if include_dismissed else ' AND dismissed_at IS NULL'
            rows = con.execute(f'SELECT {self._LIST_FIELDS} FROM notifications WHERE device_id=?'
                               + extra + ' ORDER BY created_at DESC,id DESC LIMIT ?',
                               (device_id, max(1, min(limit, 200)))).fetchall()
        return [dict(row) for row in rows]

    def detail(self, device_id: str, notification_id: str) -> dict | None:
        with self._connect() as con:
            row = con.execute(f'SELECT {self._LIST_FIELDS} FROM notifications WHERE device_id=?'
                              ' AND id=? AND dismissed_at IS NULL', (device_id, notification_id)).fetchone()
        return dict(row) if row else None

    def mark_all_read(self, device_id: str, ids: list[str] | None = None) -> int:
        # Device scoped, transactional and idempotent. Never operates on approvals.
        with self._lock, self._connect() as con:
            if ids is None:
                cursor = con.execute('UPDATE notifications SET read_at=? WHERE device_id=?'
                                     ' AND read_at IS NULL AND dismissed_at IS NULL',
                                     (datetime.now(timezone.utc).isoformat(), device_id))
            elif not ids:
                return 0
            else:
                safe_ids = [str(item) for item in ids[:200]]
                slots = ','.join('?' for _ in safe_ids)
                cursor = con.execute('UPDATE notifications SET read_at=? WHERE device_id=?'
                                     f' AND id IN ({slots}) AND read_at IS NULL AND dismissed_at IS NULL',
                                     (datetime.now(timezone.utc).isoformat(), device_id, *safe_ids))
            return cursor.rowcount

    def pin(self, device_id: str, notification_id: str, pinned: bool) -> bool:
        with self._lock, self._connect() as con:
            result = con.execute('UPDATE notifications SET pinned_at=? WHERE device_id=?'
                                 ' AND id=? AND dismissed_at IS NULL',
                                 (datetime.now(timezone.utc).isoformat() if pinned else None,
                                  device_id, notification_id))
            return result.rowcount == 1

    def dismiss(self, device_id: str, notification_id: str) -> bool:
        with self._lock, self._connect() as con:
            result = con.execute('UPDATE notifications SET dismissed_at=COALESCE(dismissed_at,?)'
                                 ' WHERE device_id=? AND id=?',
                                 (datetime.now(timezone.utc).isoformat(), device_id, notification_id))
            return result.rowcount == 1

    def mark_read(self, device_id: str, notification_id: str) -> bool:
        with self._connect() as con:
            return con.execute('UPDATE notifications SET read_at=? WHERE id=? AND device_id=? AND dismissed_at IS NULL', (datetime.now(timezone.utc).isoformat(), notification_id, device_id)).rowcount == 1

    def status(self, device_id: str | None = None) -> dict:
        push_ready = bool(self.apns and self.apns.configured)
        if push_ready and device_id:
            push_ready = bool(self.registry.metadata(device_id).get('push.apns.token'))
        supported = {category for category, _, _ in EVENTS.values()}
        if self.task_provider is not None:
            supported.add('task_reminders')
        return {'in_app': True, 'push': push_ready, 'email': False, 'scheduler': True,
                'supported_events': sorted(supported)}

    def _schedule_loop(self):
        while not self._stop.wait(20):
            try:
                self._deliver_due_summaries()
            except Exception:
                # A transient scheduler error is retried on the next tick.
                continue

    def _deliver_due_summaries(self, now: datetime | None = None):
        now = now or datetime.now(timezone.utc)
        with self._connect() as con:
            con.execute('CREATE TABLE IF NOT EXISTS notification_schedule_receipts(device_id TEXT NOT NULL, schedule_key TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(device_id,schedule_key))')
        for device in self.registry.list():
            if device.get('revoked'):
                continue
            device_id = device['id']
            config = self.preferences(device_id)
            try:
                local = now.astimezone(ZoneInfo(config['quiet_hours'].get('timezone', 'UTC')))
            except (ZoneInfoNotFoundError, ValueError):
                continue
            if _inside_quiet_hours(config, now):
                continue
            self._deliver_task_reminders(device_id, config, local)
            for kind, schedule in (('daily', config['daily_summary']), ('weekly', config['weekly_summary'])):
                if not schedule.get('enabled'):
                    continue
                if kind == 'weekly' and local.weekday() != int(schedule.get('weekday', 0)):
                    continue
                if local.strftime('%H:%M') < schedule.get('time', '08:00'):
                    continue
                key = f'{kind}:{local.date().isoformat()}'
                with self._connect() as con:
                    receipt = con.execute('SELECT 1 FROM notification_schedule_receipts WHERE device_id=? AND schedule_key=?', (device_id, key)).fetchone()
                if receipt:
                    continue
                title = 'Daily summary' if kind == 'daily' else 'Weekly summary'
                period_end = local.replace(hour=0, minute=0, second=0, microsecond=0)
                days = 1 if kind == 'daily' else 7
                period_start = period_end - timedelta(days=days)
                period_label = 'Yesterday' if kind == 'daily' else 'Last 7 days'
                body = self._summary_body(device_id, period_start, period_end, period_label)
                self._insert(device_id, key, f'{kind}_summary', title, body)
                with self._connect() as con:
                    con.execute('INSERT OR IGNORE INTO notification_schedule_receipts VALUES(?,?,?)', (device_id, key, now.isoformat()))

    def _summary_body(self, device_id: str, start: datetime, end: datetime, label: str) -> str:
        """Summarize only this device's non-dismissed inbox records in [start, end)."""
        start_utc = start.astimezone(timezone.utc).isoformat()
        end_utc = end.astimezone(timezone.utc).isoformat()
        with self._connect() as con:
            rows = con.execute(
                '''SELECT category, COUNT(*), SUM(CASE WHEN read_at IS NULL THEN 1 ELSE 0 END)
                   FROM notifications
                   WHERE device_id=? AND created_at>=? AND created_at<?
                     AND dismissed_at IS NULL AND category NOT IN ('daily_summary','weekly_summary')
                   GROUP BY category''',
                (device_id, start_utc, end_utc),
            ).fetchall()
        total = sum(int(row[1]) for row in rows)
        unread = sum(int(row[2] or 0) for row in rows)
        if total == 0:
            return f'{label}: no new inbox updates were recorded.'
        names = {
            'work_completed': 'work', 'workflow_updates': 'workflow',
            'blocked_work': 'blocked work', 'needs_review': 'reviews',
            'security_alerts': 'security', 'task_reminders': 'task reminders',
            'product_updates': 'product', 'daily_summary': 'daily summary',
            'weekly_summary': 'weekly summary',
        }
        counts = sorted(((names.get(str(row[0]), 'system'), int(row[1])) for row in rows), key=lambda item: item[0])
        breakdown = ', '.join(f'{count} {name}' for name, count in counts)
        noun = 'update' if total == 1 else 'updates'
        unread_text = f'; {unread} unread' if unread else '; all read'
        return f'{label}: {total} inbox {noun} ({breakdown}){unread_text}.'

    def _deliver_task_reminders(self, device_id: str, config: dict, local: datetime) -> int:
        if self.task_provider is None or local.strftime('%H:%M') < '08:00':
            return 0
        rule = (config.get('events') or {}).get('task_reminders') or {}
        if not rule.get('enabled'):
            return 0
        channels = set(rule.get('channels') or [])
        push_token = self.registry.metadata(device_id).get('push.apns.token')
        push_ready = bool(self.apns and self.apns.configured and push_token)
        if 'in_app' not in channels and not ('push' in channels and push_ready):
            return 0

        day = local.date().isoformat()
        try:
            tasks = self.task_provider(day)
        except Exception as exc:
            if self.events:
                self.events.emit('notifications.task_reminders_unavailable', error_type=type(exc).__name__)
            return 0
        delivered = 0
        for task in tasks:
            task_id = str(task.get('id') or '')[:120]
            due_day = str(task.get('due_date') or '')[:10]
            if not task_id or not due_day:
                continue
            overdue = due_day < day
            dedupe_key = f'task-reminder:{day}:{task_id}'
            inserted = False
            if 'in_app' in channels:
                title = 'Overdue task' if overdue else 'Task due today'
                task_title = str(task.get('title') or 'Untitled task')[:220]
                project_name = str(task.get('project_name') or 'Project')[:180]
                date_text = f' (due {due_day})' if overdue else ''
                inserted = self._insert(
                    device_id, dedupe_key, 'task_reminders', title,
                    f'{task_title}{date_text} · {project_name}',
                    event_type='task.reminder_due', source_type='project_task',
                    source_id=task_id, project_id=task.get('project_id'), priority='normal',
                )
            if inserted:
                delivered += 1
            if 'push' in channels and push_ready:
                schedule_key = f'task-push:{day}:{task_id}'
                if self._claim_schedule_receipt(device_id, schedule_key):
                    try:
                        self.apns.send_device(
                            device_id, 'Task reminder', 'You have a task due or overdue.',
                            data={'category': 'task_reminders', 'notification_id': dedupe_key},
                        )
                    except Exception:
                        self._release_schedule_receipt(device_id, schedule_key)
                        raise
                    if not inserted:
                        delivered += 1
        return delivered

    def _claim_schedule_receipt(self, device_id: str, schedule_key: str) -> bool:
        with self._lock, self._connect() as con:
            cursor = con.execute(
                'INSERT OR IGNORE INTO notification_schedule_receipts VALUES(?,?,?)',
                (device_id, schedule_key, datetime.now(timezone.utc).isoformat()),
            )
        return cursor.rowcount == 1

    def _release_schedule_receipt(self, device_id: str, schedule_key: str) -> None:
        with self._lock, self._connect() as con:
            con.execute(
                'DELETE FROM notification_schedule_receipts WHERE device_id=? AND schedule_key=?',
                (device_id, schedule_key),
            )

    def close(self):
        self._stop.set()
        if self._scheduler.is_alive():
            self._scheduler.join(timeout=1.0)
        for unsubscribe in self._unsubscribers:
            try:
                unsubscribe()
            except Exception:
                pass
        with self._lock:
            if self._write_connection is not None:
                self._write_connection.close()
                self._write_connection = None
