from __future__ import annotations

import copy
import json
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from PyQt6.QtCore import QTime
from PyQt6.QtWidgets import (
    QCheckBox, QComboBox, QFormLayout, QHBoxLayout, QLabel, QPushButton,
    QScrollArea, QTimeEdit, QVBoxLayout, QWidget,
)

from notifications.service import DEFAULT_PREFERENCES


EVENT_LABELS = {
    'task_reminders': 'Task reminders',
    'work_completed': 'Work completed',
    'needs_review': 'Needs your review',
    'blocked_work': 'Blocked work',
    'workflow_updates': 'Workflow updates',
    'security_alerts': 'Security alerts',
    'product_updates': 'Product updates',
}


class NotificationsSettingsPanel(QWidget):
    """Owner notification preferences backed by NotificationService."""

    def __init__(self, runtime: dict, parent=None):
        super().__init__(parent)
        self.service = runtime.get('notifications')
        self.event_enabled = {}
        self.event_channels = {}
        root = QVBoxLayout(self)
        root.setContentsMargins(18, 18, 18, 18)
        root.setSpacing(10)
        title = QLabel('Notifications')
        title.setStyleSheet('font-size:28px;font-weight:650')
        root.addWidget(title)
        intro = QLabel(
            'Choose which owner events create notifications. Quiet hours and channel availability are enforced by the notification service.'
        )
        intro.setObjectName('muted')
        intro.setWordWrap(True)
        root.addWidget(intro)

        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        content = QWidget()
        content_layout = QVBoxLayout(content)
        content_layout.setContentsMargins(2, 2, 2, 2)
        content_layout.setSpacing(10)
        self.events_form = QFormLayout()
        content_layout.addWidget(QLabel('Event notifications'))
        content_layout.addLayout(self.events_form)

        self.quiet_hours = QCheckBox('Enable quiet hours')
        self.quiet_hours.setAccessibleName('Enable notification quiet hours')
        self.quiet_start = QTimeEdit()
        self.quiet_start.setDisplayFormat('HH:mm')
        self.quiet_start.setAccessibleName('Quiet hours start')
        self.quiet_end = QTimeEdit()
        self.quiet_end.setDisplayFormat('HH:mm')
        self.quiet_end.setAccessibleName('Quiet hours end')
        self.quiet_timezone = QComboBox()
        self.quiet_timezone.setEditable(True)
        self.quiet_timezone.setAccessibleName('Quiet hours time zone')
        for zone in ('Asia/Kolkata', 'UTC', 'America/New_York', 'America/Los_Angeles', 'Europe/London', 'Europe/Paris', 'Asia/Tokyo', 'Australia/Sydney'):
            self.quiet_timezone.addItem(zone)
        self.urgent_reviews = QCheckBox('Allow urgent review alerts during quiet hours')
        self.urgent_reviews.setAccessibleName('Allow urgent alerts during quiet hours')
        self.quiet_form = QFormLayout()
        content_layout.addWidget(QLabel('Quiet hours'))
        self.quiet_form.addRow('', self.quiet_hours)
        time_row = QHBoxLayout()
        time_row.addWidget(QLabel('From'))
        time_row.addWidget(self.quiet_start)
        time_row.addWidget(QLabel('to'))
        time_row.addWidget(self.quiet_end)
        time_row.addStretch(1)
        self.quiet_form.addRow('Schedule', time_row)
        self.quiet_form.addRow('Time zone', self.quiet_timezone)
        self.quiet_form.addRow('', self.urgent_reviews)
        content_layout.addLayout(self.quiet_form)

        self.daily_summary = QCheckBox('Send a daily summary')
        self.daily_time = QTimeEdit()
        self.daily_time.setDisplayFormat('HH:mm')
        self.daily_time.setAccessibleName('Daily summary time')
        self.weekly_summary = QCheckBox('Send a weekly summary')
        self.weekly_day = QComboBox()
        for day in ('Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'):
            self.weekly_day.addItem(day, day.lower())
        self.weekly_day.setAccessibleName('Weekly summary day')
        self.weekly_time = QTimeEdit()
        self.weekly_time.setDisplayFormat('HH:mm')
        self.weekly_time.setAccessibleName('Weekly summary time')
        summary_form = QFormLayout()
        summary_form.addRow('', self.daily_summary)
        summary_form.addRow('Daily time', self.daily_time)
        summary_form.addRow('', self.weekly_summary)
        summary_form.addRow('Weekly day', self.weekly_day)
        summary_form.addRow('Weekly time', self.weekly_time)
        content_layout.addWidget(QLabel('Summaries'))
        content_layout.addLayout(summary_form)
        scroll.setWidget(content)
        root.addWidget(scroll, 1)

        self.status = QLabel()
        self.status.setObjectName('muted')
        self.status.setWordWrap(True)
        self.status.setAccessibleName('Notification settings save status')
        root.addWidget(self.status)
        save_row = QHBoxLayout()
        self.save_button = QPushButton('Save notification preferences')
        self.save_button.clicked.connect(self.save)
        save_row.addStretch(1)
        save_row.addWidget(self.save_button)
        root.addLayout(save_row)
        self._load()

    def _load(self):
        if self.service is None or not hasattr(self.service, 'preferences'):
            self.status.setText('The canonical notification service is unavailable in this runtime.')
            self.save_button.setEnabled(False)
            return
        try:
            self.config = self.service.preferences('owner')
        except Exception as exc:
            self.status.setText(f'Notification preferences could not be loaded. ({type(exc).__name__})')
            self.save_button.setEnabled(False)
            return
        apns = getattr(self.service, 'apns', None)
        try:
            devices = self.service.registry.list()
            device_has_push = any(
                not device.get('revoked')
                and (device.get('metadata') or {}).get('push.apns.token')
                for device in devices
            )
        except Exception:
            device_has_push = False
        push_available = bool(apns and getattr(apns, 'configured', False) and device_has_push)
        for key, default in DEFAULT_PREFERENCES['events'].items():
            rule = self.config.get('events', {}).get(key) or copy.deepcopy(default)
            enabled = QCheckBox(EVENT_LABELS.get(key, key.replace('_', ' ').title()))
            enabled.setChecked(bool(rule.get('enabled')))
            enabled.setAccessibleName(f'Enable {EVENT_LABELS.get(key, key)} notifications')
            channel_row = QHBoxLayout()
            in_app = QCheckBox('In app')
            in_app.setChecked('in_app' in (rule.get('channels') or []))
            in_app.setAccessibleName(f'In app channel for {EVENT_LABELS.get(key, key)}')
            push = QCheckBox('Push')
            push.setChecked('push' in (rule.get('channels') or []))
            push.setAccessibleName(f'Push channel for {EVENT_LABELS.get(key, key)}')
            if not push_available:
                push.setEnabled(False)
                push.setToolTip('Push delivery is unavailable until a supported push provider is configured.')
            channel_row.addWidget(in_app)
            channel_row.addWidget(push)
            channel_row.addStretch(1)
            self.events_form.addRow(enabled, channel_row)
            self.event_enabled[key] = enabled
            self.event_channels[key] = {'in_app': in_app, 'push': push}

        quiet = self.config.get('quiet_hours') or DEFAULT_PREFERENCES['quiet_hours']
        self.quiet_hours.setChecked(bool(quiet.get('enabled')))
        self.quiet_start.setTime(self._time(quiet.get('start'), '22:00'))
        self.quiet_end.setTime(self._time(quiet.get('end'), '08:00'))
        zone = str(quiet.get('timezone') or 'UTC')
        if self.quiet_timezone.findText(zone) < 0:
            self.quiet_timezone.addItem(zone)
        self.quiet_timezone.setCurrentText(zone)
        self.urgent_reviews.setChecked(bool(self.config.get('allow_urgent_reviews', True)))
        daily = self.config.get('daily_summary') or DEFAULT_PREFERENCES['daily_summary']
        weekly = self.config.get('weekly_summary') or DEFAULT_PREFERENCES['weekly_summary']
        self.daily_summary.setChecked(bool(daily.get('enabled')))
        self.daily_time.setTime(self._time(daily.get('time'), '08:00'))
        self.weekly_summary.setChecked(bool(weekly.get('enabled')))
        day_idx = self.weekly_day.findData(str(weekly.get('weekday', 'monday')).lower())
        self.weekly_day.setCurrentIndex(day_idx if day_idx >= 0 else 0)
        self.weekly_time.setTime(self._time(weekly.get('time'), '08:00'))

    @staticmethod
    def _time(value, fallback):
        parsed = QTime.fromString(str(value or fallback), 'HH:mm')
        return parsed if parsed.isValid() else QTime.fromString(fallback, 'HH:mm')

    @staticmethod
    def _format_time(widget):
        return widget.time().toString('HH:mm')

    def save(self):
        if self.service is None:
            return
        zone = self.quiet_timezone.currentText().strip()
        try:
            ZoneInfo(zone)
        except (ZoneInfoNotFoundError, ValueError):
            self.status.setText('Enter a valid IANA time zone; notification preferences were not saved.')
            return
        config = copy.deepcopy(self.config)
        for key, enabled in self.event_enabled.items():
            channels = [name for name, checkbox in self.event_channels[key].items() if checkbox.isChecked()]
            config['events'][key] = {'enabled': enabled.isChecked(), 'channels': channels}
        config['quiet_hours'] = {
            'enabled': self.quiet_hours.isChecked(),
            'start': self._format_time(self.quiet_start),
            'end': self._format_time(self.quiet_end),
            'timezone': zone,
        }
        config['allow_urgent_reviews'] = self.urgent_reviews.isChecked()
        config['daily_summary'] = {'enabled': self.daily_summary.isChecked(), 'time': self._format_time(self.daily_time)}
        config['weekly_summary'] = {
            'enabled': self.weekly_summary.isChecked(),
            'weekday': self.weekly_day.currentData(),
            'time': self._format_time(self.weekly_time),
        }
        try:
            self.config = self.service.save_preferences('owner', config)
        except Exception as exc:
            self.status.setText(f'Notification preferences could not be saved. ({type(exc).__name__})')
            return
        self.status.setText('Notification preferences saved for this owner.')
