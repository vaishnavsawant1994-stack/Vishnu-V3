from __future__ import annotations

import pytest

pytest.importorskip('PyQt6')
from PyQt6.QtWidgets import QApplication, QComboBox, QLineEdit, QPlainTextEdit, QDialog, QMessageBox

from ui.settings_panel import SettingsPanel


class _Models:
    def __init__(self):
        self.connected = None

    def test_owner_provider(self, provider_id, api_key):
        assert provider_id == 'openai'
        assert api_key == 'temporary-test-key'
        return {'models': ['model-fixture-a', 'model-fixture-b'], 'credential_stored': False}

    def connect_owner_provider(self, provider_id, api_key, model):
        self.connected = (provider_id, api_key, model)
        return {'provider': provider_id, 'model': model}

    def health_status(self, probe=False):
        return {'providers': [{'id': 'openai', 'private': False}]}


def test_desktop_provider_test_populates_model_choices_then_connect_clears_secret(monkeypatch):
    app = QApplication.instance() or QApplication([])
    models = _Models()
    panel = SettingsPanel.__new__(SettingsPanel)
    QDialog.__init__(panel)
    panel.runtime = {'models': models}
    panel.model_provider = QComboBox(panel)
    panel.model_provider.addItem('openai')
    panel.model_key = QLineEdit(panel)
    panel.model_key.setText('temporary-test-key')
    panel.model_name = QComboBox(panel)
    panel.model_name.setEditable(True)
    panel.model_name.setInsertPolicy(QComboBox.InsertPolicy.NoInsert)
    panel.model_view = QPlainTextEdit(panel)
    monkeypatch.setattr(QMessageBox, 'information', lambda *args, **kwargs: QMessageBox.StandardButton.Ok)
    monkeypatch.setattr(QMessageBox, 'warning', lambda *args, **kwargs: QMessageBox.StandardButton.Ok)
    monkeypatch.setattr(panel, '_model_reauthenticated', lambda: True)

    panel.test_model_provider()
    assert [panel.model_name.itemText(i) for i in range(panel.model_name.count())] == ['model-fixture-a', 'model-fixture-b']
    panel.model_name.setCurrentIndex(1)
    panel.connect_model_provider()
    assert models.connected == ('openai', 'temporary-test-key', 'model-fixture-b')
    assert panel.model_key.text() == ''
    assert panel.model_name.currentText() == ''
    panel.close()
