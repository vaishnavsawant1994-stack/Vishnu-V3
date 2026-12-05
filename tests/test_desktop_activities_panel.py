import os
from types import SimpleNamespace

os.environ.setdefault('QT_QPA_PLATFORM', 'offscreen')

from PyQt6.QtWidgets import QApplication, QDialog, QPushButton, QTextBrowser
from PyQt6.QtCore import Qt

from memory.store import MemoryStore
from integrations.state import ConnectorStateStore
from ui.activities_panel import ActivitiesPanel
from ui.canonical_main_window import CanonicalMainWindow
from ui.main_window import MainWindow


def test_activities_panel_filters_canonical_audit_and_opens_redacted_detail(tmp_path):
    app = QApplication.instance() or QApplication([])
    store = MemoryStore(tmp_path / 'assistant.sqlite3')
    activity_id = store.audit('tool', 'completed', {'execution_id': 'exec-1', 'result': 'Saved report', 'api_key': 'never-show-this'})
    store.audit('approval', 'pending', {'execution_id': 'exec-2', 'action': 'Send email'})

    panel = ActivitiesPanel({'memory': store})
    assert panel.list.count() == 2
    assert panel.status_filter.findData('completed') >= 0
    panel.status_filter.setCurrentIndex(panel.status_filter.findData('completed'))
    assert panel.list.count() == 1
    panel.search.setText('saved report')
    assert panel.list.count() == 1
    panel.search.setText('does not match')
    assert panel.list.count() == 0
    panel.search.clear()
    panel.status_filter.setCurrentIndex(0)
    panel.category.setCurrentIndex(panel.category.findData('approval'))
    assert panel.list.count() == 1

    captured = {}
    original_exec = QDialog.exec

    def inspect_dialog(dialog):
        captured['text'] = dialog.findChild(QTextBrowser).toPlainText()
        return QDialog.DialogCode.Accepted

    QDialog.exec = inspect_dialog
    try:
        panel.category.setCurrentIndex(0)
        selected = next(panel.list.item(index) for index in range(panel.list.count())
                        if panel.list.item(index).data(Qt.ItemDataRole.UserRole) == activity_id)
        panel.list.itemDoubleClicked.emit(selected)
    finally:
        QDialog.exec = original_exec
    assert activity_id in captured['text']
    assert 'never-show-this' not in captured['text']
    assert '[redacted]' in captured['text']

    panel.time_filter.setCurrentIndex(panel.time_filter.findData('day'))
    assert panel.list.count() == 2
    store.audit('tool', 'completed', {'project_id': 'project-a', 'system': 'calendar', 'execution_id': 'project-event'})
    panel.project_filter.setText('project-a')
    panel.project_filter.editingFinished.emit()
    assert panel.list.count() == 1
    panel.system_filter.setText('browser')
    panel.system_filter.editingFinished.emit()
    assert panel.list.count() == 0
    panel.system_filter.clear()
    panel.project_filter.clear()
    panel.close()
    app.processEvents()


def test_desktop_activities_navigation_uses_timeline_panel(tmp_path):
    app = QApplication.instance() or QApplication([])
    store = MemoryStore(tmp_path / 'assistant.sqlite3')
    page = MainWindow._build_page(type('Window', (), {'runtime': {'memory': store}})(), 'Activities')
    assert 'Activities' in CanonicalMainWindow.NAV
    assert isinstance(page, ActivitiesPanel)
    page.close()
    app.processEvents()


def test_activity_detail_offers_safe_related_project_navigation(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    store = MemoryStore(tmp_path / 'assistant.sqlite3')
    activity_id = store.audit('tool', 'completed', {'execution_id': 'exec-related', 'project_id': 'project-safe'})
    opened = []
    panel = ActivitiesPanel({'memory': store}, open_related=lambda kind, identifier: opened.append((kind, identifier)))
    item = next(panel.list.item(index) for index in range(panel.list.count())
                if panel.list.item(index).data(Qt.ItemDataRole.UserRole) == activity_id)
    original_exec = QDialog.exec

    def click_related(dialog):
        related = next(button for button in dialog.findChildren(QPushButton)
                       if button.text() == 'Open related Project')
        related.click()
        return QDialog.DialogCode.Accepted

    monkeypatch.setattr(QDialog, 'exec', click_related)
    try:
        panel._open_selected(item)
    finally:
        monkeypatch.setattr(QDialog, 'exec', original_exec)
    assert opened == [('project', 'project-safe')]
    panel.close()
    app.processEvents()


def test_activity_detail_offers_related_knowledge_and_memory_navigation(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    original_exec = QDialog.exec
    for category, identity_key, identity, button_text, expected_kind in (
        ('knowledge', 'document_id', 'doc-safe', 'Open related Knowledge source', 'knowledge'),
        ('memory', 'memory_id', 'memory-safe', 'Open related Memory', 'memory'),
        ('task', 'everyday_item_id', 'today-safe', 'Open related Today item', 'task'),
    ):
        store = MemoryStore(tmp_path / f'{category}.sqlite3')
        activity_id = store.audit(category, 'completed', {'execution_id': f'exec-{category}', identity_key: identity})
        opened = []
        panel = ActivitiesPanel({'memory': store}, open_related=lambda kind, value: opened.append((kind, value)))
        item = next(panel.list.item(index) for index in range(panel.list.count())
                    if panel.list.item(index).data(Qt.ItemDataRole.UserRole) == activity_id)

        def click_related(dialog):
            next(button for button in dialog.findChildren(QPushButton)
                 if button.text() == button_text).click()
            return QDialog.DialogCode.Accepted

        monkeypatch.setattr(QDialog, 'exec', click_related)
        panel._open_selected(item)
        assert opened == [(expected_kind, identity)]
        panel.close()
    monkeypatch.setattr(QDialog, 'exec', original_exec)
    app.processEvents()


def test_activity_integration_event_opens_related_apps_tools_detail(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    memory = MemoryStore(tmp_path / 'memory.sqlite3')
    connectors = ConnectorStateStore(tmp_path / 'connectors' / 'state.sqlite3')
    activity_id = connectors.audit('drive.search', connector_id='drive', payload={'count': 1})
    opened = []
    panel = ActivitiesPanel(
        {'memory': memory, 'integrations': SimpleNamespace(state_store=connectors)},
        open_related=lambda kind, identifier: opened.append((kind, identifier)),
    )
    item = next(panel.list.item(index) for index in range(panel.list.count())
                if panel.list.item(index).data(Qt.ItemDataRole.UserRole) == activity_id)
    original_exec = QDialog.exec

    def click_related(dialog):
        next(button for button in dialog.findChildren(QPushButton)
             if button.text() == 'Open related Integration').click()
        return QDialog.DialogCode.Accepted

    monkeypatch.setattr(QDialog, 'exec', click_related)
    try:
        panel._open_selected(item)
    finally:
        monkeypatch.setattr(QDialog, 'exec', original_exec)
    assert opened == [('integration', 'drive')]
    panel.close()
    app.processEvents()


def test_activity_related_integration_navigates_to_apps_tools(tmp_path):
    app = QApplication.instance() or QApplication([])
    calls = []
    panel = SimpleNamespace(open_app=lambda identifier: calls.append(identifier) or True)
    window = SimpleNamespace(_show_page=lambda name: calls.append(name), pages={'Apps & Tools': panel})
    assert MainWindow._open_activity_related(window, 'integration', 'drive') is True
    assert calls == ['Apps & Tools', 'drive']


def test_activities_panel_load_more_uses_projection_cursor(tmp_path):
    app = QApplication.instance() or QApplication([])
    store = MemoryStore(tmp_path / 'assistant.sqlite3')
    for index in range(55):
        store.audit('workflow', 'completed', {'workflow_id': f'workflow-{index}'})
    panel = ActivitiesPanel({'memory': store})
    assert panel.list.count() == 50
    assert panel.more_button.isEnabled()
    panel.more_button.click()
    assert panel.list.count() == 55
    assert not panel.more_button.isEnabled()
    panel.close()
    app.processEvents()
