from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from PyQt6.QtCore import QDateTime, Qt
from PyQt6.QtWidgets import (
    QHeaderView,
    QLabel,
    QDialog,
    QDialogButtonBox,
    QDateTimeEdit,
    QHBoxLayout,
    QPushButton,
    QMessageBox,
    QTextBrowser,
    QTableWidget,
    QTableWidgetItem,
    QVBoxLayout,
    QWidget,
)


def _due_label(value: object) -> str:
    text = str(value or '').strip()
    if not text:
        return 'No time set'
    if len(text) == 10:
        try:
            return date.fromisoformat(text).strftime('%b %d')
        except ValueError:
            pass
    try:
        parsed = datetime.fromisoformat(text.replace('Z', '+00:00'))
        if parsed.tzinfo is not None and parsed.utcoffset() is not None:
            return parsed.astimezone().strftime('%b %d · %I:%M %p')
        return parsed.strftime('%b %d · %I:%M %p')
    except ValueError:
        return text[:80]


class TodayPanel(QWidget):
    """Desktop read-only view of canonical Everyday Intelligence records."""

    def __init__(self, runtime: dict, parent=None, *, open_memory=None):
        super().__init__(parent)
        self.runtime = runtime
        self.open_memory = open_memory
        layout = QVBoxLayout(self)
        layout.setContentsMargins(18, 18, 18, 18)
        layout.setSpacing(10)

        heading = QLabel('Today')
        heading.setStyleSheet('font-size:28px;font-weight:650')
        layout.addWidget(heading)
        intro = QLabel('Your everyday tasks and reminders, from the canonical local record store.')
        intro.setObjectName('muted')
        intro.setWordWrap(True)
        layout.addWidget(intro)

        self.date_label = QLabel()
        self.date_label.setObjectName('muted')
        layout.addWidget(self.date_label)
        self.summary = QLabel()
        self.summary.setAccessibleName('Today task summary')
        layout.addWidget(self.summary)

        self.refresh_button = QPushButton('Refresh Today')
        self.refresh_button.setObjectName('navAction')
        self.refresh_button.clicked.connect(self.refresh)
        layout.addWidget(self.refresh_button, alignment=Qt.AlignmentFlag.AlignLeft)

        self.items = QTableWidget(0, 5)
        self.items.setHorizontalHeaderLabels(['When', 'Task or reminder', 'Type', 'Status', 'Actions'])
        self.items.setAccessibleName('Today tasks and reminders')
        self.items.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self.items.setSelectionBehavior(QTableWidget.SelectionBehavior.SelectRows)
        self.items.setSelectionMode(QTableWidget.SelectionMode.SingleSelection)
        self.items.verticalHeader().setVisible(False)
        header = self.items.horizontalHeader()
        header.setSectionResizeMode(0, QHeaderView.ResizeMode.ResizeToContents)
        header.setSectionResizeMode(1, QHeaderView.ResizeMode.Stretch)
        header.setSectionResizeMode(2, QHeaderView.ResizeMode.ResizeToContents)
        header.setSectionResizeMode(3, QHeaderView.ResizeMode.ResizeToContents)
        header.setSectionResizeMode(4, QHeaderView.ResizeMode.ResizeToContents)
        layout.addWidget(self.items, 1)

        self.status = QLabel()
        self.status.setObjectName('muted')
        self.status.setWordWrap(True)
        self.status.setAccessibleName('Today status')
        layout.addWidget(self.status)
        self.refresh()

    def refresh(self):
        self.refresh_button.setEnabled(False)
        self.date_label.setText(datetime.now().astimezone().strftime('%A, %B %d'))
        everyday = self.runtime.get('everyday_intelligence')
        if everyday is None or not hasattr(everyday, 'items'):
            self.items.setRowCount(0)
            self.summary.setText('Today items are unavailable in this runtime.')
            self.status.setText('Connect the local Everyday Intelligence service to load saved tasks and reminders.')
            self.refresh_button.setEnabled(True)
            return
        try:
            rows = everyday.items(status='all', limit=200)
            rows = sorted(
                rows,
                key=lambda item: (
                    str(item.get('due_at') or item.get('scheduled_at') or item.get('start_at') or '9999'),
                    str(item.get('title') or item.get('text') or ''),
                ),
            )
            self.items.setRowCount(len(rows))
            open_count = 0
            complete_count = 0
            active_states = {'created', 'scheduled', 'due', 'surfaced', 'snoozed', 'open', 'pending', 'active'}
            for row_index, item in enumerate(rows):
                state = str(item.get('status') or 'open').casefold()
                open_count += state in active_states
                complete_count += state in {'done', 'complete', 'completed'}
                values = (
                    _due_label(item.get('due_at') or item.get('scheduled_at') or item.get('start_at')),
                    str(item.get('title') or item.get('text') or 'Untitled item'),
                    str(item.get('kind') or item.get('type') or 'Task'),
                    state.replace('_', ' ').title(),
                )
                for column, value in enumerate(values):
                    cell = QTableWidgetItem(value[:300])
                    cell.setFlags(cell.flags() & ~Qt.ItemFlag.ItemIsEditable)
                    self.items.setItem(row_index, column, cell)
                if state in active_states:
                    action_host = QWidget()
                    action_layout = QHBoxLayout(action_host)
                    action_layout.setContentsMargins(4, 0, 4, 0)
                    complete = QPushButton('Complete')
                    complete.setAccessibleName(f'Mark {values[1]} complete')
                    complete.clicked.connect(lambda _checked=False, item_id=str(item.get('id') or ''): self._complete(item_id))
                    details = QPushButton('Details')
                    details.setAccessibleName(f'View details for {values[1]}')
                    details.clicked.connect(lambda _checked=False, item_id=str(item.get('id') or ''): self._details(item_id))
                    snooze = QPushButton('Snooze 1 hour')
                    snooze.setAccessibleName(f'Snooze {values[1]} for one hour')
                    snooze.clicked.connect(lambda _checked=False, item_id=str(item.get('id') or ''): self._snooze(item_id))
                    reschedule = QPushButton('Reschedule')
                    reschedule.setAccessibleName(f'Reschedule {values[1]}')
                    reschedule.clicked.connect(lambda _checked=False, item_id=str(item.get('id') or ''): self._reschedule(item_id))
                    cancel = QPushButton('Cancel')
                    cancel.setAccessibleName(f'Cancel {values[1]}')
                    cancel.clicked.connect(
                        lambda _checked=False, item_id=str(item.get('id') or ''), title=values[1]:
                            self._confirm_cancel(item_id, title)
                    )
                    dismiss = QPushButton('Dismiss')
                    dismiss.setAccessibleName(f'Dismiss {values[1]}')
                    dismiss.clicked.connect(
                        lambda _checked=False, item_id=str(item.get('id') or ''), title=values[1]:
                            self._confirm_dismiss(item_id, title)
                    )
                    action_layout.addWidget(details)
                    action_layout.addWidget(complete)
                    action_layout.addWidget(snooze)
                    action_layout.addWidget(reschedule)
                    action_layout.addWidget(cancel)
                    action_layout.addWidget(dismiss)
                    self.items.setCellWidget(row_index, 4, action_host)
                else:
                    details_host = QWidget()
                    details_layout = QHBoxLayout(details_host)
                    details_layout.setContentsMargins(4, 0, 4, 0)
                    details = QPushButton('Details')
                    details.setAccessibleName(f'View details for {values[1]}')
                    details.clicked.connect(lambda _checked=False, item_id=str(item.get('id') or ''): self._details(item_id))
                    details_layout.addWidget(details)
                    self.items.setCellWidget(row_index, 4, details_host)
            self.summary.setText(
                f'{open_count} open · {complete_count} completed · {len(rows)} saved items'
            )
            self.status.setText(
                'This view reads saved Everyday Intelligence items. Changes remain in their owning task or reminder workflow.'
                if rows else 'No saved tasks or reminders yet. Items you create in Vishnu will appear here.'
            )
        except Exception as exc:
            self.items.setRowCount(0)
            self.summary.setText('Today items could not be loaded.')
            self.status.setText(f'Refresh to try again. ({type(exc).__name__})')
        finally:
            self.refresh_button.setEnabled(True)

    def _complete(self, item_id: str):
        everyday = self.runtime.get('everyday_intelligence')
        if not everyday or not item_id:
            self.status.setText('This item is unavailable. Refresh Today and try again.')
            return
        try:
            if not everyday.complete(item_id):
                self.status.setText('This item could not be completed in its current state. Refresh Today to review it.')
                return
            self.refresh()
            self.status.setText('Task or reminder marked complete.')
        except Exception as exc:
            self.status.setText(f'Could not complete this item. ({type(exc).__name__})')

    def _confirm_cancel(self, item_id: str, title: str):
        answer = QMessageBox.question(
            self,
            'Cancel Today item',
            f'Cancel “{title}”? It will leave the active Today list and cannot be resumed.',
            QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No,
            QMessageBox.StandardButton.No,
        )
        if answer != QMessageBox.StandardButton.Yes:
            return
        everyday = self.runtime.get('everyday_intelligence')
        if not everyday or not item_id:
            self.status.setText('This item is unavailable. Refresh Today and try again.')
            return
        try:
            if not everyday.cancel(item_id):
                self.status.setText('This item could not be cancelled in its current state. Refresh Today to review it.')
                return
            self.refresh()
            self.status.setText('Task or reminder cancelled.')
        except Exception as exc:
            self.status.setText(f'Could not cancel this item. ({type(exc).__name__})')

    def _confirm_dismiss(self, item_id: str, title: str):
        answer = QMessageBox.question(
            self,
            'Dismiss Today item',
            f'Dismiss “{title}” from Today? It will remain in saved history, but it cannot be resumed.',
            QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No,
            QMessageBox.StandardButton.No,
        )
        if answer != QMessageBox.StandardButton.Yes:
            return
        everyday = self.runtime.get('everyday_intelligence')
        if not everyday or not item_id or not hasattr(everyday, 'dismiss'):
            self.status.setText('This item is unavailable. Refresh Today and try again.')
            return
        try:
            if not everyday.dismiss(item_id):
                self.status.setText('This item could not be dismissed in its current state. Refresh Today to review it.')
                return
            self.refresh()
            self.status.setText('Item dismissed and kept in saved history.')
        except Exception as exc:
            self.status.setText(f'Could not dismiss this item. ({type(exc).__name__})')

    def _reschedule(self, item_id: str):
        everyday = self.runtime.get('everyday_intelligence')
        if not everyday or not item_id or not hasattr(everyday, 'get'):
            self.status.setText('This item is unavailable. Refresh Today and try again.')
            return
        try:
            item = everyday.get(item_id)
        except Exception as exc:
            self.status.setText(f'Could not load this item for rescheduling. ({type(exc).__name__})')
            return
        if not item:
            self.status.setText('This item is no longer available. Refresh Today to review it.')
            return
        dialog = QDialog(self)
        dialog.setWindowTitle('Reschedule Today item')
        dialog.setMinimumWidth(420)
        timezone_name = str(item.get('timezone') or getattr(everyday, 'timezone_name', 'UTC'))
        try:
            saved_zone = ZoneInfo(timezone_name)
        except Exception:
            timezone_name = 'UTC'
            saved_zone = ZoneInfo(timezone_name)
        layout = QVBoxLayout(dialog)
        label = QLabel(f'Choose a new date and time for this task or reminder ({timezone_name}).')
        label.setWordWrap(True)
        layout.addWidget(label)
        when = QDateTimeEdit(dialog)
        when.setObjectName('todayRescheduleDateTime')
        when.setAccessibleName('New task or reminder date and time')
        when.setCalendarPopup(True)
        when.setDisplayFormat('yyyy-MM-dd HH:mm')
        default_local = datetime.now(saved_zone) + timedelta(hours=1)
        when.setDateTime(QDateTime.fromString(default_local.strftime('%Y-%m-%d %H:%M:%S'), Qt.DateFormat.ISODate))
        layout.addWidget(when)
        buttons = QDialogButtonBox(
            QDialogButtonBox.StandardButton.Save | QDialogButtonBox.StandardButton.Cancel,
            parent=dialog,
        )
        buttons.button(QDialogButtonBox.StandardButton.Save).setAccessibleName('Save new Today date and time')
        buttons.accepted.connect(dialog.accept)
        buttons.rejected.connect(dialog.reject)
        layout.addWidget(buttons)
        if dialog.exec() != QDialog.DialogCode.Accepted:
            return
        local_value = when.dateTime().toPyDateTime().replace(tzinfo=saved_zone)
        due_at = local_value.isoformat()
        try:
            if not everyday.reschedule(item_id, due_at, timezone_name=timezone_name):
                self.status.setText('This item could not be rescheduled in its current state. Refresh Today to review it.')
                return
            self.refresh()
            self.status.setText('Task or reminder rescheduled.')
        except Exception as exc:
            self.status.setText(f'Could not reschedule this item. ({type(exc).__name__})')

    def _details(self, item_id: str):
        """Show the canonical item and its lifecycle history without changing it."""
        everyday = self.runtime.get('everyday_intelligence')
        if not everyday or not item_id or not hasattr(everyday, 'get'):
            self.status.setText('This item is unavailable. Refresh Today and try again.')
            return
        try:
            item = everyday.get(item_id)
            if not item:
                self.status.setText('This item is no longer available. Refresh Today to review it.')
                return
            fields = ('title', 'kind', 'status', 'priority', 'due_at', 'timezone', 'source', 'context', 'created_at', 'updated_at')
            lines = [f'{key.replace("_", " ").title()}: {item.get(key) or "—"}' for key in fields]
            related_memory_ids = [str(value) for value in item.get('related_memory_ids') or [] if str(value).strip()][:100]
            lines.extend(['', f'Related memories: {len(related_memory_ids)}'])
            if hasattr(everyday, 'history'):
                history = everyday.history(item_id, limit=50)
                lines.extend(['', 'Activity history:'])
                lines.extend(
                    f'{entry.get("created_at", "")} · {entry.get("action", "update")} '
                    f'({entry.get("from_status") or "—"} → {entry.get("to_status") or "—"})'
                    for entry in history
                )
                if not history:
                    lines.append('No activity recorded.')
            dialog = QDialog(self)
            dialog.setWindowTitle('Today item details')
            dialog.setMinimumSize(480, 360)
            layout = QVBoxLayout(dialog)
            content = QTextBrowser(dialog)
            content.setPlainText('\n'.join(lines))
            content.setAccessibleName('Today item details and activity history')
            layout.addWidget(content)
            if related_memory_ids:
                related_heading = QLabel('Related memories', dialog)
                layout.addWidget(related_heading)
                brain = self.runtime.get('second_brain')
                for memory_id in related_memory_ids:
                    label = ''
                    try:
                        memory = brain.memory_detail(memory_id) if brain is not None else None
                        label = str((memory or {}).get('subject') or '').strip()
                    except Exception:
                        label = ''
                    title = label[:100] if label else f'Memory {memory_id[:12]}'
                    open_button = QPushButton(f'Open related memory: {title}', dialog)
                    open_button.setAccessibleName(f'Open related memory {title}')
                    open_button.setEnabled(callable(self.open_memory))
                    open_button.clicked.connect(
                        lambda _checked=False, value=memory_id, detail_dialog=dialog:
                            self._open_related_memory(value, detail_dialog)
                    )
                    layout.addWidget(open_button)
            buttons = QDialogButtonBox(QDialogButtonBox.StandardButton.Close, parent=dialog)
            buttons.rejected.connect(dialog.reject)
            buttons.accepted.connect(dialog.accept)
            layout.addWidget(buttons)
            dialog.exec()
        except Exception as exc:
            self.status.setText(f'Could not load item details. ({type(exc).__name__})')

    def _open_related_memory(self, memory_id: str, dialog: QDialog):
        if not callable(self.open_memory):
            self.status.setText('Memory navigation is unavailable in this runtime.')
            return
        dialog.accept()
        try:
            if not self.open_memory(memory_id):
                self.status.setText('The related Memory is no longer available.')
        except Exception as exc:
            self.status.setText(f'Could not open the related Memory. ({type(exc).__name__})')

    def open_item(self, item_id: str) -> bool:
        """Open one saved Today item from a validated Activity source link."""
        wanted = str(item_id or '').strip()
        if not wanted or len(wanted) > 200:
            return False
        everyday = self.runtime.get('everyday_intelligence')
        if everyday is None or not hasattr(everyday, 'get') or everyday.get(wanted) is None:
            self.status.setText('The related Today item is no longer available.')
            return False
        self._details(wanted)
        return True

    def _snooze(self, item_id: str):
        everyday = self.runtime.get('everyday_intelligence')
        if not everyday or not item_id:
            self.status.setText('This item is unavailable. Refresh Today and try again.')
            return
        until = (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat()
        try:
            item = everyday.get(item_id) if hasattr(everyday, 'get') else None
            timezone_name = (item or {}).get('timezone') or getattr(everyday, 'timezone_name', 'UTC')
            if not everyday.snooze(item_id, until, timezone_name=timezone_name):
                self.status.setText('This item could not be snoozed in its current state. Refresh Today to review it.')
                return
            self.refresh()
            self.status.setText('Item snoozed for one hour.')
        except Exception as exc:
            self.status.setText(f'Could not snooze this item. ({type(exc).__name__})')
