import os
from types import SimpleNamespace

os.environ.setdefault('QT_QPA_PLATFORM', 'offscreen')

from PyQt6.QtWidgets import QApplication, QPushButton

from sensorium import NativeDeviceEvidence, NativeDeviceLab, NativePlatform, NativeProvider, NativeStatus
from ui.control_panel import ControlPanel


class EmptyAudit:
    def audit_entries(self, *, category, limit):
        return []


class Memory:
    def __init__(self):
        self.audit = EmptyAudit()

    def graph(self):
        return {'nodes': [], 'edges': []}

    def audit_entries(self, *, category, limit):
        return []


class Tools:
    settings = SimpleNamespace(autonomy_mode='ask')

    def all(self):
        return []


class Registry:
    def list(self):
        return []


class Gateway:
    def online(self):
        return []


class Collection:
    def list(self):
        return []


class Preferences:
    def snapshot(self):
        return {}


def test_desktop_control_panel_displays_saved_sensorium_evidence_without_control_authority(tmp_path):
    app = QApplication.instance() or QApplication([])
    lab = NativeDeviceLab(tmp_path / 'sensorium-native.sqlite3')
    lab.record(NativeDeviceEvidence(
        provider=NativeProvider.ANDROID_EMULATOR,
        platform=NativePlatform.ANDROID,
        target_id='emulator-5554',
        status=NativeStatus.READY,
        os_version='Android 15',
        architecture='x86_64',
        capabilities=('boot_probe',),
    ))
    runtime = {
        'settings': SimpleNamespace(data_dir=tmp_path),
        'sensorium_native_lab': lab,
        'second_brain': Memory(),
        'memory': Memory(),
        'tools': Tools(),
        'automations': Collection(),
        'device_registry': Registry(),
        'device_gateway': Gateway(),
        'integrations': Collection(),
        'preferences': Preferences(),
    }

    panel = ControlPanel(runtime)
    view = panel.views['Sensorium']
    visible_text = view.toPlainText()
    assert 'android_emulator' in visible_text
    assert 'emulator-5554' in visible_text
    assert 'Saved status' in visible_text and 'ready' in visible_text
    assert 'Live availability verified: No' in visible_text
    assert 'Physical device qualification: No' in visible_text
    assert 'Device execution authority: No' in visible_text
    assert 'no adb' in view.toPlainText().lower()
    assert 'simctl' in view.toPlainText().lower()  # Boundary text says no command authority is exposed.
    assert not view.findChildren(QPushButton)
    panel.close()
    lab.close()
    app.processEvents()
