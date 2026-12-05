from __future__ import annotations

from datetime import datetime, timedelta

from PyQt6.QtWidgets import (
    QComboBox, QHBoxLayout, QInputDialog, QLabel, QMessageBox, QPushButton,
    QTableWidget, QTableWidgetItem, QVBoxLayout, QWidget, QLineEdit,
)


class ConversationHistoryPanel(QWidget):
    """Search and resume owner conversations from the canonical continuity ledger."""

    def __init__(self, runtime: dict, *, open_conversation, on_delete=None, parent=None):
        super().__init__(parent)
        self.runtime = runtime
        self.open_conversation = open_conversation
        self.on_delete = on_delete
        self.rows = []
        layout = QVBoxLayout(self)
        layout.setContentsMargins(18, 18, 18, 18)
        heading = QLabel('Conversation history')
        heading.setStyleSheet('font-size:28px;font-weight:650')
        layout.addWidget(heading)
        explanation = QLabel('Find a saved thread and continue it. History stays in Vishnu’s canonical continuity store.')
        explanation.setObjectName('muted')
        explanation.setWordWrap(True)
        layout.addWidget(explanation)
        filters = QHBoxLayout()
        self.search = QLineEdit()
        self.search.setPlaceholderText('Search titles and messages')
        self.search.textChanged.connect(self.refresh)
        filters.addWidget(self.search, 1)
        self.kind = QComboBox()
        for label, value in [('All conversations', 'all'), ('Personal', 'personal'),
                             ('Work', 'work'), ('Project', 'project'), ('Workspace', 'workspace')]:
            self.kind.addItem(label, value)
        self.kind.currentIndexChanged.connect(self.refresh)
        filters.addWidget(self.kind)
        self.status_filter = QComboBox()
        for label, value in [('Active', 'active'), ('Archived', 'archived'), ('All status', 'all')]:
            self.status_filter.addItem(label, value)
        self.status_filter.currentIndexChanged.connect(self.refresh)
        filters.addWidget(self.status_filter)
        self.refresh_button = QPushButton('Refresh')
        self.refresh_button.clicked.connect(self.refresh)
        filters.addWidget(self.refresh_button)
        layout.addLayout(filters)
        self.table = QTableWidget(0, 5)
        self.table.setHorizontalHeaderLabels(['Conversation', 'Context', 'Messages', 'Last activity', 'Actions'])
        self.table.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self.table.setSelectionBehavior(QTableWidget.SelectionBehavior.SelectRows)
        self.table.setSelectionMode(QTableWidget.SelectionMode.SingleSelection)
        self.table.verticalHeader().setVisible(False)
        self.table.horizontalHeader().setStretchLastSection(True)
        layout.addWidget(self.table, 1)
        self.status = QLabel()
        self.status.setObjectName('muted')
        layout.addWidget(self.status)
        self.refresh()

    def _service(self):
        service = self.runtime.get('continuity')
        if service is None or not hasattr(service, 'history_page'):
            raise RuntimeError('canonical conversation history is unavailable')
        return service

    @staticmethod
    def _day_label(timestamp):
        try:
            parsed = datetime.fromisoformat(str(timestamp).replace('Z', '+00:00'))
            if parsed.tzinfo is None:
                parsed = parsed.astimezone()
            day = parsed.astimezone().date()
        except (TypeError, ValueError, OverflowError):
            return 'Undated'
        today = datetime.now().astimezone().date()
        if day == today:
            return 'Today'
        if day == today - timedelta(days=1):
            return 'Yesterday'
        return day.strftime('%B %d, %Y').replace(' 0', ' ')

    def refresh(self, *_args):
        try:
            page = self._service().history_page(
                query=self.search.text().strip(), kind=str(self.kind.currentData() or 'all'),
                status=str(self.status_filter.currentData() or 'active'), limit=80,
            )
            self.rows = list(page.get('conversations') or [])
            grouped_rows = []
            previous_day = None
            for item in self.rows:
                day = self._day_label(item.get('updated_at'))
                if day != previous_day:
                    grouped_rows.append((day, None))
                    previous_day = day
                grouped_rows.append((day, item))
            self.table.setRowCount(len(grouped_rows))
            for index, (day, item) in enumerate(grouped_rows):
                if item is None:
                    header = QTableWidgetItem(day)
                    header.setFlags(header.flags() & ~header.flags().__class__.ItemIsSelectable)
                    header.setBackground(self.palette().alternateBase())
                    self.table.setItem(index, 0, header)
                    self.table.setSpan(index, 0, 1, self.table.columnCount())
                    continue
                context = item.get('context') or {}
                kind = str(context.get('conversation_kind') or 'personal').title()
                preview = str(item.get('preview') or '').replace('\n', ' ')[:120]
                title_cell = QTableWidgetItem(str(item.get('title') or 'Conversation'))
                title_cell.setData(1000, item.get('id'))
                title_cell.setToolTip(preview)
                self.table.setItem(index, 0, title_cell)
                self.table.setItem(index, 1, QTableWidgetItem(kind))
                self.table.setItem(index, 2, QTableWidgetItem(str(item.get('event_count') or 0)))
                self.table.setItem(index, 3, QTableWidgetItem(str(item.get('updated_at') or '—')))
                actions = QWidget()
                row_actions = QHBoxLayout(actions)
                row_actions.setContentsMargins(2, 0, 2, 0)
                is_archived = bool(item.get('closed_at'))
                open_button = QPushButton('Open')
                open_button.setEnabled(not is_archived)
                open_button.clicked.connect(lambda _checked=False, row=dict(item): self._open(row))
                row_actions.addWidget(open_button)
                rename_button = QPushButton('Rename')
                rename_button.setEnabled(not is_archived)
                rename_button.clicked.connect(lambda _checked=False, row=dict(item): self._rename(row))
                row_actions.addWidget(rename_button)
                archive_button = QPushButton('Restore' if is_archived else 'Archive')
                archive_button.clicked.connect(lambda _checked=False, row=dict(item): self._archive(row))
                row_actions.addWidget(archive_button)
                delete_button = QPushButton('Delete…')
                delete_button.setToolTip('Permanently delete this conversation and its saved events')
                delete_button.clicked.connect(lambda _checked=False, row=dict(item): self._delete(row))
                row_actions.addWidget(delete_button)
                self.table.setCellWidget(index, 4, actions)
            suffix = ' · more available; refine search to narrow results' if page.get('has_more') else ''
            self.status.setText(f'{len(self.rows)} conversation(s) · canonical history{suffix}')
        except Exception as exc:
            self.rows = []
            self.table.setRowCount(0)
            self.status.setText(f'Conversation history is unavailable ({type(exc).__name__}).')

    def _open(self, row):
        try:
            self.open_conversation(str(row.get('id') or ''))
        except Exception as exc:
            QMessageBox.warning(self, 'Open conversation', f'Could not open this conversation ({type(exc).__name__}).')

    def _rename(self, row):
        title, accepted = QInputDialog.getText(self, 'Rename conversation', 'Conversation title', text=str(row.get('title') or ''))
        if not accepted or not title.strip():
            return
        try:
            self._service().update_history_metadata(str(row['id']), title=title.strip())
            self.refresh()
        except Exception as exc:
            QMessageBox.warning(self, 'Rename conversation', f'Could not rename this conversation ({type(exc).__name__}).')

    def _archive(self, row):
        service = self._service()
        try:
            if row.get('closed_at'):
                service.restore_thread(str(row['id']))
            else:
                service.archive_thread(str(row['id']))
            self.refresh()
        except Exception as exc:
            QMessageBox.warning(self, 'Conversation history', f'Could not update this conversation ({type(exc).__name__}).')

    def _delete(self, row):
        title = str(row.get('title') or 'Conversation')
        choice = QMessageBox.question(
            self, 'Delete conversation',
            f'Permanently delete "{title}" and all of its saved events? This cannot be undone.',
            QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.Cancel,
            QMessageBox.StandardButton.Cancel,
        )
        if choice != QMessageBox.StandardButton.Yes:
            return
        thread_id = str(row.get('id') or '')
        try:
            if not self._service().delete_thread(thread_id):
                raise KeyError('conversation not found')
            if self.on_delete is not None:
                self.on_delete(thread_id)
            self.refresh()
        except Exception as exc:
            QMessageBox.warning(self, 'Delete conversation', f'Could not delete this conversation ({type(exc).__name__}).')
