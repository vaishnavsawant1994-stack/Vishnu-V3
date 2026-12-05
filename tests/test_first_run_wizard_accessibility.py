import json
import os
from pathlib import Path

os.environ.setdefault('QT_QPA_PLATFORM', 'offscreen')

from PyQt6.QtWidgets import QApplication, QCheckBox, QDialog, QPushButton

from core.preferences import Preferences
from onboarding.first_run import FirstRunCoordinator, SetupMode
from ui.first_run_wizard import FirstRunWizard


def test_first_run_footer_privacy_and_accessibility_actions_work(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    preferences = Preferences(tmp_path / 'preferences.json')
    runtime = {'preferences': preferences}
    coordinator = FirstRunCoordinator(tmp_path / 'onboarding', runtime=runtime)
    wizard = FirstRunWizard(runtime, coordinator)

    footer = {button.text(): button for button in wizard.findChildren(QPushButton)}
    privacy_messages = []
    monkeypatch.setattr('ui.first_run_wizard.QMessageBox.information', lambda *_args: privacy_messages.append(_args[2]))
    footer['Privacy'].click()
    assert privacy_messages and 'Create my Vishnu' in privacy_messages[0]
    assert wizard.stack.currentIndex() == 0

    wizard.mode = SetupMode.CREATE
    footer['Privacy'].click()
    assert wizard.stack.currentIndex() == 8

    def save_accessibility(dialog):
        controls = {item.text(): item for item in dialog.findChildren(QCheckBox)}
        controls['Reduce motion'].setChecked(True)
        controls['High contrast'].setChecked(True)
        buttons = {item.text(): item for item in dialog.findChildren(QPushButton)}
        buttons['Save accessibility settings'].click()
        return 1

    monkeypatch.setattr(QDialog, 'exec', save_accessibility)
    footer['Accessibility'].click()
    assert preferences.get('reduce_motion') is True
    assert preferences.get('high_contrast') is True
    wizard.close()
    app.processEvents()


def test_desktop_control_audit_covers_setup_footer_buttons():
    report = json.loads((Path(__file__).resolve().parents[1] / 'docs/audit/NATIVE_DESKTOP_CONTROL_INVENTORY.json').read_text(encoding='utf-8'))
    rows = [item for item in report['controls'] if item['file'] == 'ui/first_run_wizard.py' and item['class'] == 'FirstRunWizard' and item['method'] == '__init__']
    controls = {item['label']: item for item in rows}
    assert controls['Privacy']['wiring'] == 'connected'
    assert 'self._open_privacy_help' in controls['Privacy']['connections'][0]['callback']
    assert controls['Accessibility']['wiring'] == 'connected'
    assert 'self._open_accessibility_settings' in controls['Accessibility']['connections'][0]['callback']
