from __future__ import annotations

import pytest

pytest.importorskip('PyQt6')
from PyQt6.QtCore import QTime
from PyQt6.QtWidgets import QApplication

from core.preferences import Preferences
from notifications.service import NotificationService
from ui.notifications_settings_panel import NotificationsSettingsPanel


@pytest.fixture(scope='module')
def app():
    return QApplication.instance() or QApplication([])


class DeviceRegistry:
    def list(self):
        return []


def test_notifications_settings_persist_through_canonical_service(app, tmp_path):
    preferences = Preferences(tmp_path / 'preferences.json')
    service = NotificationService(
        tmp_path / 'notifications.sqlite3', DeviceRegistry(),
        owner_preferences=preferences, start_scheduler=False,
    )
    panel = NotificationsSettingsPanel({'notifications': service})
    panel.event_enabled['task_reminders'].setChecked(True)
    panel.event_channels['task_reminders']['in_app'].setChecked(True)
    panel.quiet_hours.setChecked(False)
    panel.quiet_start.setTime(QTime(21, 30))
    panel.daily_summary.setChecked(False)
    panel.save()

    saved = service.preferences('owner')
    assert saved['events']['task_reminders'] == {'enabled': True, 'channels': ['in_app']}
    assert saved['quiet_hours']['enabled'] is False
    assert saved['quiet_hours']['start'] == '21:30'
    assert saved['daily_summary']['enabled'] is False
    assert panel.status.text() == 'Notification preferences saved for this owner.'


def test_notifications_settings_marks_unavailable_delivery_truth(app, tmp_path):
    preferences = Preferences(tmp_path / 'preferences.json')
    service = NotificationService(
        tmp_path / 'notifications.sqlite3', DeviceRegistry(),
        owner_preferences=preferences, start_scheduler=False,
    )
    panel = NotificationsSettingsPanel({'notifications': service})
    assert not panel.event_channels['task_reminders']['push'].isEnabled()
    assert panel.event_enabled['product_updates'].isEnabled()
    assert panel.event_channels['product_updates']['in_app'].isEnabled()
    assert not panel.event_channels['product_updates']['push'].isEnabled()
