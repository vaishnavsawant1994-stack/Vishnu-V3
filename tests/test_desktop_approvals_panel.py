import os
from types import MethodType

os.environ.setdefault('QT_QPA_PLATFORM', 'offscreen')

from PyQt6.QtWidgets import QApplication, QDialog, QLabel, QMessageBox, QPushButton, QTextBrowser

from security.approvals import ApprovalManager
from ui.approvals_panel import ApprovalsPanel
from ui.canonical_main_window import CanonicalMainWindow
from ui.main_window import MainWindow


def test_approvals_panel_uses_safe_projection_and_existing_decision_callback(tmp_path):
    app = QApplication.instance() or QApplication([])
    manager = ApprovalManager(path=tmp_path / 'trusted-actions.sqlite3')
    ticket = manager.create(
        'exec-1', 'calendar.create_event', {'title': 'Private parameters'},
        device_id='device-1', session_id='session-1',
        destination='https://calendar.test/event?api_key=SECRET_IN_DESTINATION',
    )
    executor = type('Executor', (), {'approvals': manager})()
    tools = {'calendar.create_event': {
        'description': 'Create or update a calendar event. Authorization: Bearer extremelylongsecretvalue',
        'risk': 'EXTERNAL_SIDE_EFFECT',
    }}
    decisions = []
    panel = ApprovalsPanel({'agent_executor': executor, 'tools': tools}, executor, decide=lambda row, allow: decisions.append((row, allow)))

    assert panel.summary.text() == '1 pending · one-use governed decisions'
    labels = panel.rows.findChildren(QLabel)
    text = '\n'.join(label.text() for label in labels)
    assert 'Device bound: Yes' in text and 'Session bound: Yes' in text
    assert 'Use limit: 1' in text
    assert 'Impact summary: External change. Create or update a calendar event.' in text
    assert 'extremelylongsecretvalue' not in text and 'Authorization: [redacted]' in text
    assert 'Exact action parameters are withheld.' in text
    assert 'SECRET_IN_DESTINATION' not in text

    captured = {}
    original_exec = QDialog.exec

    def inspect_dialog(dialog):
        captured['text'] = dialog.findChild(QTextBrowser).toPlainText()
        captured['impact'] = dialog.findChild(QLabel, 'approvalImpactSummary').text()
        return QDialog.DialogCode.Accepted

    QDialog.exec = inspect_dialog
    try:
        buttons = panel.rows.findChildren(QPushButton)
        next(button for button in buttons if button.text() == 'Details').click()
    finally:
        QDialog.exec = original_exec
    assert ticket.id in captured['text']
    assert 'SECRET_IN_DESTINATION' not in captured['text']
    assert '[redacted]' in captured['text']
    assert 'External change. Create or update a calendar event.' in captured['impact']
    assert 'extremelylongsecretvalue' not in captured['impact']

    next(button for button in panel.rows.findChildren(QPushButton) if button.text() == 'Approve once…').click()
    assert decisions[0][0]['approval_id'] == ticket.id
    assert decisions[0][1] is True
    panel.close()
    app.processEvents()


def test_approval_summary_falls_back_when_registered_tool_has_no_description(tmp_path):
    app = QApplication.instance() or QApplication([])
    manager = ApprovalManager(path=tmp_path / 'trusted-actions.sqlite3')
    manager.create('exec-2', 'extension.unknown', {}, destination='local profile')
    executor = type('Executor', (), {'approvals': manager})()
    panel = ApprovalsPanel({'tools': {}}, executor, decide=lambda _row, _allow: None)
    text = '\n'.join(label.text() for label in panel.rows.findChildren(QLabel))
    assert 'The registered action has no available impact summary.' in text
    assert 'decline if they are unclear' in text
    panel.close()
    app.processEvents()


def test_approvals_destination_is_reachable_from_canonical_desktop_menu(tmp_path):
    app = QApplication.instance() or QApplication([])
    manager = ApprovalManager(path=tmp_path / 'trusted-actions.sqlite3')
    executor = type('Executor', (), {'approvals': manager})()
    window = type('Window', (), {
        'runtime': {'agent_executor': executor},
        'executor': executor,
        '_decide_inbox_approval': lambda self, approval, allow: None,
    })()
    page = MainWindow._build_page(window, 'Approvals')
    assert 'Approvals' in CanonicalMainWindow.NAV
    assert isinstance(page, ApprovalsPanel)
    page.close()
    app.processEvents()


def test_open_approval_from_security_history_uses_read_only_details(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    manager = ApprovalManager(path=tmp_path / 'trusted-actions.sqlite3')
    ticket = manager.create(
        'exec-related', 'calendar.create_event', {'title': 'PRIVATE_PARAMETER'},
        device_id='device-related', session_id='session-related',
        destination='https://calendar.test/event?api_key=PRIVATE_DESTINATION',
    )
    executor = type('Executor', (), {'approvals': manager})()
    panel = ApprovalsPanel({'tools': {}}, executor, decide=lambda *_args: None)
    captured = {}

    def inspect(dialog):
        captured['text'] = dialog.findChild(QTextBrowser).toPlainText()
        captured['buttons'] = [button.text() for button in dialog.findChildren(QPushButton)]
        return QDialog.DialogCode.Accepted

    monkeypatch.setattr(QDialog, 'exec', inspect)
    assert panel.open_approval(ticket.id) is True
    assert ticket.id in captured['text']
    assert 'PRIVATE_PARAMETER' not in captured['text']
    assert 'PRIVATE_DESTINATION' not in captured['text']
    assert not any('Approve' in label or 'Decline' in label for label in captured['buttons'])
    assert panel.open_approval('missing-approval') is False
    panel.close()
    app.processEvents()


def test_approval_decision_routes_through_confirmation_then_executor(monkeypatch, tmp_path):
    app = QApplication.instance() or QApplication([])
    manager = ApprovalManager(path=tmp_path / 'trusted-actions.sqlite3')
    ticket = manager.create('exec-1', 'tool.write', {}, destination='local file')
    calls = []

    class Executor:
        approvals = manager

        def approve(self, approval_id):
            calls.append(('approve', approval_id))

        def reject(self, approval_id):
            calls.append(('reject', approval_id))

    class Owner:
        executor = Executor()

        def _run(self, operation):
            operation()

    owner = Owner()
    decide = MethodType(MainWindow._decide_inbox_approval, owner)
    monkeypatch.setattr(QMessageBox, 'question', lambda *_args, **_kwargs: QMessageBox.StandardButton.Yes)
    panel = ApprovalsPanel({}, owner.executor, decide=decide)
    approve = next(button for button in panel.rows.findChildren(QPushButton) if button.text() == 'Approve once…')
    approve.click()
    assert calls == [('approve', ticket.id)]
    panel.close()
    app.processEvents()
