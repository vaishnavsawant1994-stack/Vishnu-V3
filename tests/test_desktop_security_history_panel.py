import os

os.environ.setdefault('QT_QPA_PLATFORM', 'offscreen')

from PyQt6.QtWidgets import QApplication, QDialog, QPushButton, QTextBrowser

from memory.store import MemoryStore
from ui.canonical_main_window import CanonicalMainWindow
from ui.main_window import MainWindow
from ui.security_history_panel import SecurityHistoryPanel


def test_security_history_shows_redacted_canonical_security_events_read_only(tmp_path):
    app = QApplication.instance() or QApplication([])
    store = MemoryStore(tmp_path / 'assistant.sqlite3')
    event_id = store.audit('verification', 'completed', {
        'method': 'passkey', 'result': 'Owner verified', 'api_key': 'DO_NOT_DISPLAY',
    })
    store.audit('workflow', 'completed', {'workflow_id': 'not-a-security-event'})

    panel = SecurityHistoryPanel({'memory': store})
    assert panel.list.count() == 1
    assert panel.findChildren(QPushButton) == [panel.refresh_button]
    assert 'Verification' in panel.list.item(0).text()
    panel.search.setText('DO_NOT_DISPLAY')
    assert panel.list.count() == 0
    panel.search.setText('owner verified')
    assert panel.list.count() == 1
    panel.category.setCurrentIndex(panel.category.findData('verification'))
    assert panel.list.count() == 1

    captured = {}
    original_exec = QDialog.exec

    def inspect_dialog(dialog):
        captured['text'] = dialog.findChild(QTextBrowser).toPlainText()
        return QDialog.DialogCode.Accepted

    QDialog.exec = inspect_dialog
    try:
        panel.list.itemDoubleClicked.emit(panel.list.item(0))
    finally:
        QDialog.exec = original_exec
    assert event_id in captured['text']
    assert 'DO_NOT_DISPLAY' not in captured['text']
    assert '[redacted]' in captured['text']
    panel.close()
    app.processEvents()


def test_security_history_desktop_navigation_uses_dedicated_panel(tmp_path):
    app = QApplication.instance() or QApplication([])
    store = MemoryStore(tmp_path / 'assistant.sqlite3')
    window = type('Window', (), {'runtime': {'memory': store}})()
    page = MainWindow._build_page(window, 'Security history')
    assert 'Security history' in CanonicalMainWindow.NAV
    assert isinstance(page, SecurityHistoryPanel)
    page.close()
    app.processEvents()
from PyQt6.QtWidgets import QDialog, QPushButton, QTextBrowser


def test_security_history_opens_target_device_without_exposing_session(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    store = MemoryStore(tmp_path / 'assistant.sqlite3')
    store.audit('device', 'device.revoked', {
        'target_device_id': 'trusted-target',
        'device_id': 'actor-device',
        'session_id': 'private-session-value',
    })
    opened = []
    panel = SecurityHistoryPanel(
        {'memory': store},
        open_related=lambda kind, identifier: opened.append((kind, identifier)),
    )
    selected = panel.list.item(0)
    captured = {}

    def inspect_and_follow(dialog):
        captured['details'] = dialog.findChild(QTextBrowser).toPlainText()
        action = next(
            button for button in dialog.findChildren(QPushButton)
            if button.text() == 'Open related trusted device'
        )
        action.click()
        return QDialog.DialogCode.Accepted

    monkeypatch.setattr(QDialog, 'exec', inspect_and_follow)
    panel._open_selected(selected)

    assert opened == [('device', 'trusted-target')]
    assert 'private-session-value' not in captured['details']
    assert 'trusted-target' in captured['details']
    assert '[redacted]' in captured['details']
    panel.close()
    app.processEvents()


def test_security_history_offers_only_allowlisted_related_record_links(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    store = MemoryStore(tmp_path / 'assistant.sqlite3')
    store.audit('security', 'policy.reviewed', {
        'approval_id': 'approval-safe-0',
        'project_id': 'project-safe-1',
        'conversation_id': 'conversation-safe-2',
        'document_id': 'knowledge-safe-3',
        'memory_id': 'memory-safe-4',
        'everyday_item_id': 'task-safe-5',
        'connector_id': 'integration-safe-6',
        'work_order_id': 'work-safe-7',
        'source_id': 'untyped-source-must-not-link',
        'api_key': 'NEVER_RENDER_THIS',
    })
    opened = []
    panel = SecurityHistoryPanel(
        {'memory': store},
        open_related=lambda kind, identifier: opened.append((kind, identifier)) or True,
    )
    captured = {}

    def inspect_and_follow(dialog):
        captured['details'] = dialog.findChild(QTextBrowser).toPlainText()
        buttons = {button.text(): button for button in dialog.findChildren(QPushButton)}
        for label in (
            'Review related approval',
            'Open related Project', 'Open related Conversation',
            'Open related Knowledge source', 'Open related Memory',
            'Open related Today item', 'Open related Integration', 'Open related Work item',
        ):
            assert label in buttons
            buttons[label].click()
        captured['labels'] = set(buttons)
        return QDialog.DialogCode.Accepted

    monkeypatch.setattr(QDialog, 'exec', inspect_and_follow)
    panel._open_selected(panel.list.item(0))

    assert opened == [
        ('approval', 'approval-safe-0'),
        ('project', 'project-safe-1'),
        ('conversation', 'conversation-safe-2'),
        ('knowledge', 'knowledge-safe-3'),
        ('memory', 'memory-safe-4'),
        ('task', 'task-safe-5'),
        ('integration', 'integration-safe-6'),
        ('work', 'work-safe-7'),
    ]
    assert not any('untyped-source-must-not-link' in label for label in captured['labels'])
    assert 'NEVER_RENDER_THIS' not in captured['details']
    assert '[redacted]' in captured['details']
    panel.close()
    app.processEvents()


def test_security_history_navigation_delegates_only_supported_record_kinds():
    class NavigationStub:
        def __init__(self):
            self.opened = []
            self.pages = {'Approvals': type('ApprovalPage', (), {
                'open_approval': lambda _page, identifier: self.opened.append(('approval', identifier)) or True,
            })()}

        def _open_activity_related(self, kind, identifier):
            self.opened.append((kind, identifier))
            return True

        def _show_page(self, name):
            self.opened.append(('page', name))

    navigation = NavigationStub()
    assert MainWindow._open_security_history_related(navigation, 'approval', 'approval-safe-0') is True
    assert MainWindow._open_security_history_related(navigation, 'work', 'work-safe-7') is True
    assert MainWindow._open_security_history_related(navigation, 'owner-secret', 'ignored') is False
    assert MainWindow._open_security_history_related(navigation, 'project', 'x' * 201) is False
    assert navigation.opened == [
        ('page', 'Approvals'), ('approval', 'approval-safe-0'), ('work', 'work-safe-7'),
    ]
