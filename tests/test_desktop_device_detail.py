import os
from types import SimpleNamespace

os.environ.setdefault('QT_QPA_PLATFORM', 'offscreen')

from PyQt6.QtWidgets import QApplication, QPushButton

from devices.registry import DeviceRegistry
from ui.control_panel import ControlPanel, DeviceDetailDialog


class Memory:
    def graph(self):
        return {'nodes': [], 'edges': []}

    def audit_entries(self, *, category, limit):
        return []


class Collection:
    def list(self):
        return []


class Preferences:
    def snapshot(self):
        return {'model_privacy_mode': 'local_preferred'}


class Tools:
    settings = SimpleNamespace(autonomy_mode='ask')

    def all(self):
        return []


class Gateway:
    def online(self):
        return ['phone-id']


def test_control_center_opens_safe_trusted_device_details(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    registry = DeviceRegistry(tmp_path / 'devices.sqlite3')
    device, token = registry.enroll('Owner phone', 'ios-pwa')
    runtime = {
        'settings': SimpleNamespace(data_dir=tmp_path),
        'second_brain': Memory(),
        'memory': Memory(),
        'tools': Tools(),
        'automations': Collection(),
        'integrations': Collection(),
        'device_registry': registry,
        'device_gateway': Gateway(),
        'preferences': Preferences(),
    }
    panel = ControlPanel(runtime)
    assert panel.device_select.currentData() == device['id']
    opened = []
    monkeypatch.setattr(DeviceDetailDialog, 'exec', lambda self: opened.append(self.view.toPlainText()))
    devices_tab = panel.tabs.widget(panel.tabs.indexOf(panel.views['Devices & Presence'].parentWidget()))
    button = next(button for button in devices_tab.findChildren(QPushButton) if button.text() == 'View device details')
    button.click()
    assert opened and 'Owner phone' in opened[0]
    assert 'ios-pwa' in opened[0]
    assert 'ai:chat' in opened[0]
    assert token not in opened[0]
    panel.close()
    app.processEvents()
