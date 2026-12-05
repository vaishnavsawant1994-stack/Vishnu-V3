from __future__ import annotations

import os
from types import SimpleNamespace

os.environ.setdefault('QT_QPA_PLATFORM', 'offscreen')

from PyQt6.QtWidgets import QApplication, QMessageBox, QWidget

from core.preferences import Preferences
from ui.design_tokens import stylesheet
from ui.capability_manager import NativeCapabilityManager
from ui.main_window import MainWindow
from ui.settings_panel import SettingsPanel


def test_appearance_preferences_persist_and_generate_shared_desktop_styles(tmp_path):
    preferences = Preferences(tmp_path / 'preferences.json')
    preferences.update(
        appearance_accent='amber',
        appearance_density='compact',
        appearance_text_size='large',
        high_contrast=False,
    )

    loaded = Preferences(tmp_path / 'preferences.json')
    assert loaded.get('appearance_accent') == 'amber'
    assert loaded.get('appearance_density') == 'compact'
    assert loaded.get('appearance_text_size') == 'large'

    class WindowStub:
        runtime = {'preferences': loaded}
        _base_stylesheet = 'BASE'

        def setStyleSheet(self, value):
            self.applied_stylesheet = value

    window = WindowStub()
    MainWindow.apply_appearance_preferences(window)
    assert window.applied_stylesheet.startswith('BASE')
    assert '#F5B733' in window.applied_stylesheet
    assert 'font-size: 18px' in window.applied_stylesheet
    assert 'padding: 7px 12px; min-height: 36px' in window.applied_stylesheet
    loaded.set('high_contrast', True)
    MainWindow.apply_appearance_preferences(window)
    assert '#8acaff' in window.applied_stylesheet


def test_appearance_style_tokens_use_safe_fallbacks_for_unknown_preferences():
    result = stylesheet(accent='unrecognized', density='unexpected', text_size='unexpected')
    assert '#20B8FF' in result
    assert 'font-size: 16px' in result
    assert 'min-height: 44px' in result


def test_capability_manager_uses_the_main_windows_saved_appearance(tmp_path, monkeypatch):
    monkeypatch.setattr('keyring.get_password', lambda *_args, **_kwargs: None)
    app = QApplication.instance() or QApplication([])
    preferences = Preferences(tmp_path / 'preferences.json')
    preferences.update(appearance_accent='teal', appearance_density='compact', appearance_text_size='small')
    parent = QWidget()
    parent.runtime = {'preferences': preferences}
    dialog = NativeCapabilityManager('https://vishnu.example', parent)
    assert '#20C1C1' in dialog.styleSheet()
    assert 'font-size: 14px' in dialog.styleSheet()
    assert 'padding: 7px 12px; min-height: 36px' in dialog.styleSheet()
    dialog.close()
    parent.close()
    app.processEvents()


def test_desktop_settings_dialog_saves_and_applies_appearance_choices(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    preferences = Preferences(tmp_path / 'preferences.json')

    class Models:
        def health_status(self, probe=False):
            return {'providers': [], 'probe': probe}

    parent = QWidget()
    parent.pulse = SimpleNamespace(set_reduce_motion=lambda _value: None)
    applied = []
    parent.apply_appearance_preferences = lambda: applied.append(True)
    runtime = {
        'preferences': preferences,
        'telemetry': SimpleNamespace(snapshot=lambda: {}),
        'memory': SimpleNamespace(graph=lambda: {'nodes': [], 'edges': []}),
        'device_registry': SimpleNamespace(list=lambda: []),
        'plugins': SimpleNamespace(list=lambda: []),
        'backups': SimpleNamespace(backup_dir=tmp_path / 'backups'),
        'models': Models(),
    }
    monkeypatch.setattr(QMessageBox, 'information', lambda *_args, **_kwargs: QMessageBox.StandardButton.Ok)
    panel = SettingsPanel(runtime, parent)
    panel.accent.setCurrentIndex(panel.accent.findData('violet'))
    panel.density.setCurrentIndex(panel.density.findData('compact'))
    panel.text_size.setCurrentIndex(panel.text_size.findData('large'))
    panel.save()

    assert preferences.get('appearance_accent') == 'violet'
    assert preferences.get('appearance_density') == 'compact'
    assert preferences.get('appearance_text_size') == 'large'
    assert applied == [True]
    panel.close()
    parent.close()
    app.processEvents()
