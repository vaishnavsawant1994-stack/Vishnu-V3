import os

os.environ.setdefault('QT_QPA_PLATFORM', 'offscreen')

from PyQt6.QtWidgets import QApplication, QPushButton, QTabWidget, QTextBrowser

from ui.work_detail_panel import WorkDetailDialog


def test_work_detail_has_readable_sections_and_redacts_sensitive_values():
    app = QApplication.instance() or QApplication([])
    dialog = WorkDetailDialog({
        'title': 'Review the release',
        'objective': 'Verify the release evidence',
        'worker': 'reviewer',
        'execution_status': 'WAITING_APPROVAL',
        'canonical_status': 'waiting_approval',
        'milestone': {'title': 'Release checks'},
        'expected_output': 'Verified deployment summary',
        'budget': {'cost_budget': 1.5},
        'evidence': [{'subject': 'Build log', 'observation': 'Build passed'}],
        'claims': [{'text': 'Build passed', 'payload': {'session_id': 'PRIVATE_SESSION'}}],
        'claim_gate': {'passed': False},
        'reviewer_decision': {'status': 'waiting'},
        'recovery': {'state': 'none'},
        'safe_next_action': {'type': 'inspect_attention'},
        'authorities': {'approval': 'approval_manager'},
        'read_only': True,
    })
    tabs = dialog.findChild(QTabWidget)
    assert tabs.count() == 5
    assert [tabs.tabText(index) for index in range(tabs.count())] == [
        'Overview', 'Verification', 'Claims & review', 'Attention & recovery', 'Plan history',
    ]
    assert 'WAITING_APPROVAL' in tabs.widget(0).toPlainText()
    assert 'Build passed' in tabs.widget(1).toPlainText()
    claims = tabs.widget(2).toPlainText()
    assert 'PRIVATE_SESSION' not in claims
    assert '[redacted]' in claims
    assert [button.text() for button in dialog.findChildren(QPushButton)] == ['Close']
    dialog.close()
    app.processEvents()
