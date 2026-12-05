import os
from datetime import datetime, timedelta
from types import SimpleNamespace

os.environ.setdefault('QT_QPA_PLATFORM', 'offscreen')

from PyQt6.QtWidgets import QApplication, QMessageBox, QPushButton, QTextBrowser

from devices.continuity import ContinuityService
from ui.canonical_main_window import CanonicalMainWindow
from ui.conversation_history_panel import ConversationHistoryPanel
from ui.main_window import MainWindow


def _table_row_for_id(panel, thread_id):
    for row in range(panel.table.rowCount()):
        cell = panel.table.item(row, 0)
        if cell is not None and cell.data(1000) == thread_id:
            return row
    raise AssertionError(f'conversation row {thread_id} not found')


def test_desktop_history_searches_resumes_archives_and_deletes_saved_threads(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    continuity = ContinuityService(tmp_path / 'continuity.sqlite3')
    thread_id = continuity.create_thread('Quarterly planning', device_id='desktop')
    continuity.append(thread_id, device_id='desktop', kind='user_message', payload={'text': 'Prepare a quarterly roadmap'})
    continuity.append(thread_id, device_id='desktop', kind='assistant_message', payload={'text': 'I can help plan the roadmap'})
    continuity.append(thread_id, device_id='desktop', kind='handoff', payload={'from_device': 'desktop', 'to_device': 'phone'})
    continuity.append(thread_id, device_id='desktop', kind='approval_rejected', payload={'text': 'Action declined <script>unsafe()</script>'})
    old_thread_id = continuity.create_thread('Old conversation', device_id='desktop')
    history_page = continuity.history_page

    def grouped_history_page(**kwargs):
        page = history_page(**kwargs)
        for item in page['conversations']:
            day = datetime.now().astimezone() - (timedelta(days=1) if item['id'] == old_thread_id else timedelta())
            item['updated_at'] = day.isoformat()
        page['conversations'].sort(key=lambda item: item['updated_at'], reverse=True)
        return page

    monkeypatch.setattr(continuity, 'history_page', grouped_history_page)

    owner = SimpleNamespace(runtime={'continuity': continuity}, conversation_chat=QTextBrowser())
    owner._append_chat = lambda who, text: MainWindow._append_chat(owner, who, text)
    owner._show_page = lambda name: setattr(owner, 'current_page', name)
    owner._open_conversation_thread = lambda selected: MainWindow._open_conversation_thread(owner, selected)
    owner._on_conversation_deleted = lambda selected: MainWindow._on_conversation_deleted(owner, selected)
    panel = ConversationHistoryPanel(
        owner.runtime,
        open_conversation=lambda selected: MainWindow._open_conversation_thread(owner, selected),
        on_delete=owner._on_conversation_deleted,
    )
    assert panel.table.rowCount() == 4
    section_labels = [panel.table.item(row, 0).text() for row in range(panel.table.rowCount())
                      if panel.table.item(row, 0) is not None and panel.table.item(row, 0).data(1000) is None]
    assert section_labels == ['Today', 'Yesterday']
    panel.search.setText('quarterly roadmap')
    assert panel.table.rowCount() == 2
    row = panel.rows[0]
    assert row['id'] == thread_id
    open_button = panel.table.cellWidget(_table_row_for_id(panel, thread_id), 4).findChild(QPushButton)
    open_button.click()
    assert continuity.active_for_device('desktop')['id'] == thread_id
    assert owner.runtime['active_desktop_conversation_id'] == thread_id
    assert 'Prepare a quarterly roadmap' in owner.conversation_chat.toPlainText()
    assert 'I can help plan the roadmap' in owner.conversation_chat.toPlainText()
    assert 'handed off to another device' in owner.conversation_chat.toPlainText()
    assert 'Action declined <script>unsafe()</script>' in owner.conversation_chat.toPlainText()
    assert '<script>unsafe()</script>' not in owner.conversation_chat.toHtml()
    assert owner.current_page == 'Conversation'

    panel._archive(row)
    assert continuity.thread(thread_id)['closed_at']
    panel.status_filter.setCurrentIndex(panel.status_filter.findData('archived'))
    assert panel.table.rowCount() == 2
    panel._archive(panel.rows[0])
    assert continuity.thread(thread_id)['closed_at'] is None
    owner._open_conversation_thread(thread_id)
    monkeypatch.setattr(QMessageBox, 'question', lambda *args, **kwargs: QMessageBox.StandardButton.Cancel)
    panel._delete(continuity.thread(thread_id))
    assert continuity.thread(thread_id) is not None
    assert owner.runtime['active_desktop_conversation_id'] == thread_id
    monkeypatch.setattr(QMessageBox, 'question', lambda *args, **kwargs: QMessageBox.StandardButton.Yes)
    panel._delete(continuity.thread(thread_id))
    assert continuity.thread(thread_id) is None
    assert 'active_desktop_conversation_id' not in owner.runtime
    assert owner.conversation_chat.toPlainText() == ''

    assert 'Conversations' in CanonicalMainWindow.NAV
    panel.close()
    app.processEvents()
