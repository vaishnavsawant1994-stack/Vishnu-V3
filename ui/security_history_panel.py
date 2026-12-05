from __future__ import annotations

from datetime import datetime, timedelta, timezone
import json

from PyQt6.QtCore import Qt
from PyQt6.QtWidgets import (
    QComboBox, QDialog, QDialogButtonBox, QHBoxLayout, QLabel, QLineEdit,
    QListWidget, QListWidgetItem, QPushButton, QTextBrowser, QVBoxLayout, QWidget,
)

from activities.security_history import SecurityHistoryProjection


class SecurityHistoryPanel(QWidget):
    """Read-only view of safe projections for owner security events."""

    LIMIT = 200

    def __init__(self, runtime: dict, parent=None, *, open_related=None):
        super().__init__(parent)
        self.runtime = runtime
        self.open_related = open_related
        self.rows = []

        layout = QVBoxLayout(self)
        layout.setContentsMargins(18, 18, 18, 18)
        layout.setSpacing(10)
        heading = QLabel('Security history')
        heading.setStyleSheet('font-size:28px;font-weight:650')
        layout.addWidget(heading)
        intro = QLabel(
            'Review recent protected actions and security events. This screen is read-only; '
            'secrets and sensitive audit fields are removed by Vishnu’s security projection.'
        )
        intro.setObjectName('muted')
        intro.setWordWrap(True)
        layout.addWidget(intro)

        filters = QHBoxLayout()
        self.search = QLineEdit()
        self.search.setPlaceholderText('Search security history')
        self.search.setAccessibleName('Search security history')
        self.search.textChanged.connect(self._render)
        filters.addWidget(self.search, 1)
        self.category = QComboBox()
        self.category.setAccessibleName('Filter security history by category')
        self.category.addItem('All security categories', '')
        for value in SecurityHistoryProjection.CATEGORIES:
            self.category.addItem(value.replace('-', ' ').replace('_', ' ').title(), value)
        self.category.currentIndexChanged.connect(self._render)
        filters.addWidget(self.category)
        self.status_filter = QComboBox()
        self.status_filter.setAccessibleName('Filter security history by status')
        self.status_filter.addItem('All statuses', '')
        for value in ('recorded', 'completed', 'running', 'pending', 'needs_approval', 'warning', 'error'):
            self.status_filter.addItem(value.replace('_', ' ').title(), value)
        self.status_filter.currentIndexChanged.connect(self._render)
        filters.addWidget(self.status_filter)
        self.time_filter = QComboBox()
        self.time_filter.setAccessibleName('Filter security history by time')
        for label, value in (('Any time', 'all'), ('Past 24 hours', 'day'), ('Past 7 days', 'week')):
            self.time_filter.addItem(label, value)
        self.time_filter.currentIndexChanged.connect(self._render)
        filters.addWidget(self.time_filter)
        self.refresh_button = QPushButton('Refresh')
        self.refresh_button.clicked.connect(self.refresh)
        filters.addWidget(self.refresh_button)
        layout.addLayout(filters)

        self.list = QListWidget()
        self.list.setAccessibleName('Security events')
        self.list.itemDoubleClicked.connect(self._open_selected)
        layout.addWidget(self.list, 1)
        self.status = QLabel()
        self.status.setObjectName('muted')
        self.status.setAccessibleName('Security history status')
        self.status.setWordWrap(True)
        layout.addWidget(self.status)
        self.refresh()

    def _projection(self):
        memory = self.runtime.get('memory')
        if memory is None or not hasattr(memory, 'audit_entries'):
            raise RuntimeError('canonical audit store is unavailable')
        return SecurityHistoryProjection(memory)

    def refresh(self):
        self.refresh_button.setEnabled(False)
        try:
            self.rows = self._projection().list(limit=self.LIMIT)
            self._render()
        except Exception as exc:
            self.rows = []
            self.list.clear()
            self.status.setText(f'Security history could not be loaded. Refresh to try again. ({type(exc).__name__})')
        finally:
            self.refresh_button.setEnabled(True)

    def _filtered_rows(self):
        query = self.search.text().strip().casefold()
        category = self.category.currentData()
        status = self.status_filter.currentData()
        timeframe = self.time_filter.currentData()
        cutoff = None
        if timeframe in {'day', 'week'}:
            cutoff = datetime.now(timezone.utc) - timedelta(days=1 if timeframe == 'day' else 7)
        result = []
        for row in self.rows:
            if category and row.get('kind') != category:
                continue
            if status and row.get('status') != status:
                continue
            if cutoff:
                try:
                    created = datetime.fromisoformat(str(row.get('created_at') or '').replace('Z', '+00:00'))
                    if created.tzinfo is None:
                        created = created.replace(tzinfo=timezone.utc)
                    if created.astimezone(timezone.utc) < cutoff:
                        continue
                except (TypeError, ValueError):
                    continue
            searchable = ' '.join((str(row.get('label') or ''), str(row.get('action') or ''), json.dumps(row.get('details') or {}, ensure_ascii=False))).casefold()
            if query and query not in searchable:
                continue
            result.append(row)
        return result

    def _render(self, *_):
        if not hasattr(self, 'list'):
            return
        self.list.clear()
        rows = self._filtered_rows()
        for row in rows:
            entry = QListWidgetItem(
                f"{row.get('created_at') or 'Time unavailable'}  ·  "
                f"{row.get('label') or 'Security'}  ·  {row.get('action') or 'event'}  ·  "
                f"{str(row.get('status') or 'recorded').replace('_', ' ').title()}"
            )
            entry.setData(Qt.ItemDataRole.UserRole, str(row.get('id') or ''))
            entry.setToolTip('Double-click to inspect safe, read-only event details')
            self.list.addItem(entry)
        if not self.rows:
            self.status.setText('No security events have been recorded yet.' if self.runtime.get('memory') else 'Security history is unavailable in this runtime.')
        elif not rows:
            self.status.setText('No security events match these filters.')
        else:
            self.status.setText(f'{len(rows)} shown · latest {len(self.rows)} security records')

    def _open_selected(self, selected: QListWidgetItem):
        event_id = str(selected.data(Qt.ItemDataRole.UserRole) or '')
        event = next((row for row in self.rows if str(row.get('id') or '') == event_id), None)
        if event is None:
            self.status.setText('This event is no longer available. Refresh and try again.')
            return
        dialog = QDialog(self)
        dialog.setWindowTitle('Security event details')
        dialog.resize(640, 520)
        layout = QVBoxLayout(dialog)
        heading = QLabel(f"{event.get('label') or 'Security'} · {event.get('action') or 'event'}")
        heading.setStyleSheet('font-size:20px;font-weight:650')
        heading.setWordWrap(True)
        layout.addWidget(heading)
        note = QLabel('Read-only · sensitive fields are redacted by the canonical security-history projection.')
        note.setObjectName('muted')
        note.setWordWrap(True)
        layout.addWidget(note)
        view = QTextBrowser()
        view.setAccessibleName('Security event safe details')
        view.setPlainText(json.dumps(event, ensure_ascii=False, indent=2, sort_keys=True))
        layout.addWidget(view, 1)
        details = event.get('details') if isinstance(event.get('details'), dict) else {}
        related_links = (
            ('device', 'Open related trusted device', details.get('target_device_id') or details.get('device_id')),
            ('approval', 'Review related approval', details.get('approval_id')),
            ('project', 'Open related Project', details.get('project_id')),
            ('conversation', 'Open related Conversation', details.get('conversation_id') or details.get('thread_id')),
            ('knowledge', 'Open related Knowledge source', details.get('document_id') or details.get('knowledge_id')),
            ('memory', 'Open related Memory', details.get('memory_id')),
            ('task', 'Open related Today item', details.get('everyday_item_id')),
            ('integration', 'Open related Integration', details.get('connector_id')),
            ('work', 'Open related Work item', details.get('work_order_id')),
        )
        if callable(self.open_related):
            for kind, label, identity in related_links:
                value = str(identity or '').strip()
                if not value or len(value) > 200:
                    continue
                button = QPushButton(label)
                button.setAccessibleName(f'{label}: {value[:80]}')
                button.clicked.connect(
                    lambda _checked=False, target=kind, identifier=value:
                        (dialog.accept(), self.open_related(target, identifier))
                )
                layout.addWidget(button)
        buttons = QDialogButtonBox(QDialogButtonBox.StandardButton.Close)
        buttons.rejected.connect(dialog.reject)
        buttons.accepted.connect(dialog.accept)
        layout.addWidget(buttons)
        dialog.exec()
