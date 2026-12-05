import os
from types import SimpleNamespace

os.environ.setdefault('QT_QPA_PLATFORM', 'offscreen')

from PyQt6.QtWidgets import QApplication, QPushButton

from ui.canonical_main_window import CanonicalMainWindow
from ui.main_window import MainWindow
from ui.system_info_panel import SystemInfoPanel


class ReleaseControl:
    def summary(self):
        return {'candidate_count': 2, 'signed_installer': False}


def test_desktop_about_and_updates_pages_reuse_safe_release_identity(monkeypatch):
    app = QApplication.instance() or QApplication([])
    monkeypatch.setenv('VISHNU_BUILD_VERSION', '9.8.7-dev')
    monkeypatch.setenv('VISHNU_BUILD_SHA', 'abc123')
    monkeypatch.setenv('VISHNU_RELEASE_CHANNEL', 'local')
    settings_opened = []
    control_opened = []
    runtime = {'release_control': ReleaseControl()}

    about = SystemInfoPanel(runtime, 'about', open_settings=lambda: settings_opened.append(True), open_control=lambda: control_opened.append(True))
    assert '9.8.7-dev' in about.view.toPlainText()
    assert 'abc123' in about.view.toPlainText()
    assert 'All Rights Reserved' in about.view.toPlainText()
    assert 'third_party_notices' in about.view.toPlainText()

    updates = SystemInfoPanel(runtime, 'updates')
    text = updates.view.toPlainText()
    assert 'candidate_count' in text
    assert 'Not connected' in text
    assert 'Not available' in text
    assert 'Install update' not in text
    buttons = about.findChildren(QPushButton)
    next(button for button in buttons if button.text() == 'Open Settings').click()
    next(button for button in buttons if button.text() == 'Open Owner Control Center').click()
    assert settings_opened == [True]
    assert control_opened == [True]

    owner = SimpleNamespace(runtime=runtime, open_settings=lambda: None, open_control=lambda: None)
    assert isinstance(MainWindow._build_page(owner, 'Updates & Release'), SystemInfoPanel)
    assert isinstance(MainWindow._build_page(owner, 'About & Notices'), SystemInfoPanel)
    assert 'Updates & Release' in CanonicalMainWindow.NAV
    assert 'About & Notices' in CanonicalMainWindow.NAV
    about.close()
    updates.close()
    app.processEvents()
