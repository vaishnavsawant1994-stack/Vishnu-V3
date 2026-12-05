import os
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

os.environ.setdefault('QT_QPA_PLATFORM', 'offscreen')

from PyQt6.QtCore import QDateTime, Qt
from PyQt6.QtWidgets import QApplication, QDateTimeEdit, QDialog, QMessageBox, QPushButton, QTextBrowser

from future_intelligence.everyday import EverydayIntelligence
from ui.canonical_main_window import CanonicalMainWindow
from ui.main_window import MainWindow
from ui.today_panel import TodayPanel


def test_today_panel_reads_canonical_items_and_refreshes(tmp_path):
    app = QApplication.instance() or QApplication([])
    everyday = EverydayIntelligence(tmp_path / 'everyday.sqlite3')
    open_id = everyday.add('task', 'Prepare weekly review', due_at=(datetime.now(timezone.utc) + timedelta(hours=2)).isoformat())
    done_id = everyday.add('reminder', 'Send project update')
    snooze_id = everyday.add('task', 'Prepare meeting agenda')
    everyday.complete(done_id)

    panel = TodayPanel({'everyday_intelligence': everyday})
    assert panel.items.rowCount() == 3
    assert panel.summary.text() == '2 open · 1 completed · 3 saved items'
    titles = {
        panel.items.item(row, 1).text()
        for row in range(panel.items.rowCount())
    }
    assert titles == {'Prepare weekly review', 'Send project update', 'Prepare meeting agenda'}

    detail_view = {}
    original_exec = QDialog.exec

    def inspect_dialog(dialog):
        detail_view['text'] = dialog.findChild(QTextBrowser).toPlainText()
        return QDialog.DialogCode.Accepted

    QDialog.exec = inspect_dialog
    try:
        row = next(index for index in range(panel.items.rowCount()) if panel.items.item(index, 1).text() == 'Prepare weekly review')
        next(button for button in panel.items.cellWidget(row, 4).findChildren(QPushButton) if button.text() == 'Details').click()
    finally:
        QDialog.exec = original_exec
    assert 'Could not load item details' not in panel.status.text(), panel.status.text()
    assert 'Title: Prepare weekly review' in detail_view['text']
    assert 'Source:' in detail_view['text']
    assert 'Activity history:' in detail_view['text']

    def action_buttons(item_title):
        row = next(
            index for index in range(panel.items.rowCount())
            if panel.items.item(index, 1).text() == item_title
        )
        return panel.items.cellWidget(row, 4).findChildren(QPushButton)

    complete_button = next(button for button in action_buttons('Prepare weekly review') if button.text() == 'Complete')
    complete_button.click()
    assert everyday.get(open_id)['status'] == 'completed'
    assert panel.summary.text() == '1 open · 2 completed · 3 saved items'

    snooze_button = next(button for button in action_buttons('Prepare meeting agenda') if button.text() == 'Snooze 1 hour')
    snooze_button.click()
    snoozed = everyday.get(snooze_id)
    assert snoozed['status'] == 'snoozed'
    assert snoozed['snoozed_until']

    everyday.add('goal', 'Review workspace progress')
    panel.refresh_button.click()
    assert panel.items.rowCount() == 4
    assert panel.summary.text() == '2 open · 2 completed · 4 saved items'

    panel.close()
    app.processEvents()


def test_canonical_desktop_navigation_builds_today_page(tmp_path):
    app = QApplication.instance() or QApplication([])
    everyday = EverydayIntelligence(tmp_path / 'everyday.sqlite3')
    runtime = {'everyday_intelligence': everyday}
    page = MainWindow._build_page(SimpleNamespace(runtime=runtime), 'Today')

    assert 'Today' in CanonicalMainWindow.NAV
    assert isinstance(page, TodayPanel)
    assert page.items.rowCount() == 0
    page.close()
    app.processEvents()


def test_today_panel_opens_existing_item_from_activity_source(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    everyday = EverydayIntelligence(tmp_path / 'everyday.sqlite3')
    item_id = everyday.add('task', 'Open from Activity')
    panel = TodayPanel({'everyday_intelligence': everyday})
    opened = []
    monkeypatch.setattr(panel, '_details', lambda value: opened.append(value))
    assert panel.open_item(item_id)
    assert opened == [item_id]
    assert not panel.open_item('missing-item')
    assert 'no longer available' in panel.status.text()
    panel.close()
    app.processEvents()


def test_today_item_details_open_a_related_memory(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    everyday = EverydayIntelligence(tmp_path / 'everyday.sqlite3')
    item_id = everyday.add('task', 'Review saved memory', related_memory_ids=['memory-related-123'])
    opened = []
    panel = TodayPanel(
        {'everyday_intelligence': everyday},
        open_memory=lambda memory_id: opened.append(memory_id) or True,
    )

    def inspect_dialog(dialog):
        content = dialog.findChild(QTextBrowser)
        assert 'Related memories: 1' in content.toPlainText()
        action = next(
            button for button in dialog.findChildren(QPushButton)
            if button.text() == 'Open related memory: Memory memory-relat'
        )
        action.click()
        return QDialog.DialogCode.Accepted

    monkeypatch.setattr(QDialog, 'exec', inspect_dialog)
    panel._details(item_id)
    assert opened == ['memory-related-123']
    assert 'Related memory' not in panel.status.text()
    panel.close()
    app.processEvents()


def test_today_panel_cancel_requires_confirmation_and_updates_canonical_item(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    everyday = EverydayIntelligence(tmp_path / 'everyday.sqlite3')
    item_id = everyday.add('reminder', 'Cancel outdated reminder')
    panel = TodayPanel({'everyday_intelligence': everyday})
    row = next(index for index in range(panel.items.rowCount()) if panel.items.item(index, 1).text() == 'Cancel outdated reminder')
    cancel = next(button for button in panel.items.cellWidget(row, 4).findChildren(QPushButton) if button.text() == 'Cancel')
    prompts = []

    def decline(*args):
        prompts.append(args[2])
        return QMessageBox.StandardButton.No

    monkeypatch.setattr(QMessageBox, 'question', decline)
    cancel.click()
    assert 'cannot be resumed' in prompts[-1]
    assert everyday.get(item_id)['status'] == 'created'

    monkeypatch.setattr(QMessageBox, 'question', lambda *_args: QMessageBox.StandardButton.Yes)
    cancel.click()
    assert everyday.get(item_id)['status'] == 'cancelled'
    assert panel.summary.text() == '0 open · 0 completed · 1 saved items'
    panel.close()
    app.processEvents()


def test_today_panel_dismiss_requires_confirmation_and_keeps_history(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    everyday = EverydayIntelligence(tmp_path / 'everyday.sqlite3')
    item_id = everyday.add('reminder', 'Dismiss outdated reminder')
    panel = TodayPanel({'everyday_intelligence': everyday})
    row = next(index for index in range(panel.items.rowCount()) if panel.items.item(index, 1).text() == 'Dismiss outdated reminder')
    dismiss = next(button for button in panel.items.cellWidget(row, 4).findChildren(QPushButton) if button.text() == 'Dismiss')
    prompts = []

    def decline(*args):
        prompts.append(args[2])
        return QMessageBox.StandardButton.No

    monkeypatch.setattr(QMessageBox, 'question', decline)
    dismiss.click()
    assert 'remain in saved history' in prompts[-1]
    assert everyday.get(item_id)['status'] == 'created'

    monkeypatch.setattr(QMessageBox, 'question', lambda *_args: QMessageBox.StandardButton.Yes)
    dismiss.click()
    item = everyday.get(item_id)
    assert item['status'] == 'dismissed'
    assert item['dismissed_at']
    assert everyday.history(item_id)[0]['action'] == 'dismissed'
    assert panel.summary.text() == '0 open · 0 completed · 1 saved items'
    assert 'kept in saved history' in panel.status.text()
    panel.close()
    app.processEvents()


def test_today_panel_reschedules_in_the_item_timezone(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    everyday = EverydayIntelligence(tmp_path / 'everyday.sqlite3')
    item_id = everyday.add('task', 'Move planning task', timezone_name='Asia/Kolkata')
    panel = TodayPanel({'everyday_intelligence': everyday})
    row = next(index for index in range(panel.items.rowCount()) if panel.items.item(index, 1).text() == 'Move planning task')
    reschedule = next(button for button in panel.items.cellWidget(row, 4).findChildren(QPushButton) if button.text() == 'Reschedule')

    def choose_new_date(dialog):
        date_time = dialog.findChild(QDateTimeEdit)
        assert date_time is not None
        date_time.setDateTime(QDateTime.fromString('2027-03-25T16:45:00', Qt.DateFormat.ISODate))
        return QDialog.DialogCode.Accepted

    monkeypatch.setattr(QDialog, 'exec', choose_new_date)
    reschedule.click()
    item = everyday.get(item_id)
    assert item['status'] == 'scheduled'
    assert item['timezone'] == 'Asia/Kolkata'
    assert datetime.fromisoformat(item['due_at']).utcoffset() == timedelta(hours=5, minutes=30)
    assert datetime.fromisoformat(item['due_at']).hour == 16
    assert datetime.fromisoformat(item['due_at']).minute == 45
    panel.close()
    app.processEvents()
