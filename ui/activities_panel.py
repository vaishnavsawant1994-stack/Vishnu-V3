from __future__ import annotations

from datetime import datetime, timedelta, timezone
import json

from PyQt6.QtCore import Qt
from PyQt6.QtWidgets import (
    QComboBox, QDialog, QDialogButtonBox, QHBoxLayout, QLabel, QLineEdit,
    QListWidget, QListWidgetItem, QPushButton, QTextBrowser, QVBoxLayout, QWidget,
)

from activities.projection import ActivitiesProjection
from activities.work_events import WorkEventAudit
from activities.workflow_runs import WorkflowRunAudit


class ActivitiesPanel(QWidget):
    """Owner-facing, read-only timeline over the canonical audit projection."""

    PAGE_SIZE = 50

    def __init__(self, runtime: dict, parent=None, *, open_related=None):
        super().__init__(parent)
        self.runtime = runtime
        self.open_related = open_related
        self.cursor = None
        self.has_more = False
        self.rows = []

        layout = QVBoxLayout(self)
        layout.setContentsMargins(18, 18, 18, 18)
        layout.setSpacing(10)
        title = QLabel('Activities')
        title.setStyleSheet('font-size:28px;font-weight:650')
        layout.addWidget(title)
        intro = QLabel('A recent, read-only history of actions Vishnu recorded. Sensitive audit fields are filtered by the canonical safety view.')
        intro.setObjectName('muted')
        intro.setWordWrap(True)
        layout.addWidget(intro)

        filters = QHBoxLayout()
        self.search = QLineEdit()
        self.search.setPlaceholderText('Search activity')
        self.search.setAccessibleName('Search activities')
        self.search.textChanged.connect(self._render)
        filters.addWidget(self.search, 1)
        self.category = QComboBox()
        self.category.setAccessibleName('Filter activities by category')
        self.category.addItem('All categories', '')
        for key, label in sorted(ActivitiesProjection.CATEGORY_LABELS.items(), key=lambda pair: pair[1].casefold()):
            self.category.addItem(label, key)
        self.category.currentIndexChanged.connect(self.refresh)
        filters.addWidget(self.category)
        self.status_filter = QComboBox()
        self.status_filter.setAccessibleName('Filter activities by status')
        self.status_filter.addItem('All statuses', '')
        for value in ('recorded', 'completed', 'running', 'pending', 'needs_approval', 'warning', 'error'):
            self.status_filter.addItem(value.replace('_', ' ').title(), value)
        self.status_filter.currentIndexChanged.connect(self.refresh)
        filters.addWidget(self.status_filter)
        self.project_filter = QLineEdit()
        self.project_filter.setPlaceholderText('Project ID')
        self.project_filter.setAccessibleName('Filter activities by project ID')
        self.project_filter.setMaxLength(200)
        self.project_filter.editingFinished.connect(self.refresh)
        filters.addWidget(self.project_filter)
        self.system_filter = QLineEdit()
        self.system_filter.setPlaceholderText('System or integration')
        self.system_filter.setAccessibleName('Filter activities by system or integration')
        self.system_filter.setMaxLength(200)
        self.system_filter.editingFinished.connect(self.refresh)
        filters.addWidget(self.system_filter)
        self.time_filter = QComboBox()
        self.time_filter.setAccessibleName('Filter activities by time')
        for label, value in (('Any time', 'all'), ('Past 24 hours', 'day'), ('Past 7 days', 'week')):
            self.time_filter.addItem(label, value)
        self.time_filter.currentIndexChanged.connect(self._render)
        filters.addWidget(self.time_filter)
        self.refresh_button = QPushButton('Refresh')
        self.refresh_button.clicked.connect(self.refresh)
        filters.addWidget(self.refresh_button)
        layout.addLayout(filters)

        self.list = QListWidget()
        self.list.setAccessibleName('Activity timeline')
        self.list.itemDoubleClicked.connect(self._open_selected)
        layout.addWidget(self.list, 1)
        footer = QHBoxLayout()
        self.status = QLabel()
        self.status.setObjectName('muted')
        self.status.setWordWrap(True)
        self.status.setAccessibleName('Activities status')
        footer.addWidget(self.status, 1)
        self.more_button = QPushButton('Load more')
        self.more_button.clicked.connect(self._load_more)
        footer.addWidget(self.more_button)
        layout.addLayout(footer)
        self.refresh()

    def _projection(self):
        memory = self.runtime.get('memory')
        if memory is None or not hasattr(memory, 'audit_entries'):
            raise RuntimeError('canonical audit store is unavailable')
        integrations = self.runtime.get('integrations')
        state_store = getattr(integrations, 'state_store', None)
        lifecycle = getattr(state_store, 'lifecycle', None)
        work_audit = WorkEventAudit(self.runtime.get('canonical_work_store'))
        workflow_audit = WorkflowRunAudit(self.runtime.get('automations'))
        return ActivitiesProjection(memory, additional_audits=(lifecycle, work_audit, workflow_audit))

    def refresh(self):
        self.cursor = None
        self.has_more = False
        self.rows = []
        self._load_page()

    def _load_page(self):
        self.refresh_button.setEnabled(False)
        self.more_button.setEnabled(False)
        try:
            page = self._projection().page(
                limit=self.PAGE_SIZE,
                category=self.category.currentData() or None,
                status=self.status_filter.currentData() or None,
                project=self.project_filter.text().strip() or None,
                system=self.system_filter.text().strip() or None,
                cursor=self.cursor,
            )
            self.rows.extend(page['activities'])
            self.cursor = page.get('next_cursor')
            self.has_more = bool(page.get('has_more'))
            self._render()
        except Exception as exc:
            self.list.clear()
            self.status.setText(f'Activities could not be loaded. Refresh to try again. ({type(exc).__name__})')
        finally:
            self.refresh_button.setEnabled(True)
            self.more_button.setEnabled(self.has_more)

    def _load_more(self):
        if self.has_more:
            self._load_page()

    def _filtered_rows(self):
        query = self.search.text().strip().casefold()
        timeframe = self.time_filter.currentData()
        cutoff = None
        if timeframe in {'day', 'week'}:
            cutoff = datetime.now(timezone.utc) - timedelta(days=1 if timeframe == 'day' else 7)
        filtered = []
        for row in self.rows:
            if cutoff is not None:
                try:
                    created = datetime.fromisoformat(str(row.get('created_at') or '').replace('Z', '+00:00'))
                    if created.tzinfo is None:
                        created = created.replace(tzinfo=timezone.utc)
                    if created.astimezone(timezone.utc) < cutoff:
                        continue
                except (ValueError, TypeError):
                    continue
            searchable = ' '.join((str(row.get('label') or ''), str(row.get('action') or ''), json.dumps(row.get('details') or {}, ensure_ascii=False))).casefold()
            if query and query not in searchable:
                continue
            filtered.append(row)
        return filtered

    def _render(self, *_):
        if not hasattr(self, 'list'):
            return
        self.list.clear()
        visible = self._filtered_rows()
        for row in visible:
            timestamp = str(row.get('created_at') or 'Time unavailable')
            item = QListWidgetItem(f"{timestamp}  ·  {row.get('label') or 'Activity'}  ·  {row.get('action') or 'event'}  ·  {str(row.get('status') or 'recorded').replace('_', ' ').title()}")
            item.setData(Qt.ItemDataRole.UserRole, str(row.get('id') or ''))
            item.setToolTip('Double-click to inspect the safe activity details')
            self.list.addItem(item)
        if not self.rows:
            self.status.setText('No recorded activities yet.' if not self.has_more else 'No activities match these filters.')
        elif not visible:
            self.status.setText('No activities match these filters. Change a filter or load more results.')
        else:
            self.status.setText(f'{len(visible)} shown · {len(self.rows)} loaded' + (' · more available' if self.has_more else ''))
        self.more_button.setEnabled(self.has_more)

    def _open_selected(self, item: QListWidgetItem):
        activity_id = str(item.data(Qt.ItemDataRole.UserRole) or '')
        if not activity_id:
            return
        try:
            detail = self._projection().detail(activity_id)
            if detail is None:
                self.status.setText('This activity is no longer available. Refresh and try again.')
                return
            dialog = QDialog(self)
            dialog.setWindowTitle('Activity details')
            dialog.resize(640, 520)
            layout = QVBoxLayout(dialog)
            heading = QLabel(f"{detail.get('label') or 'Activity'} · {detail.get('action') or 'event'}")
            heading.setStyleSheet('font-size:20px;font-weight:650')
            heading.setWordWrap(True)
            layout.addWidget(heading)
            explanation = QLabel('Read-only details from the canonical, redacted activity projection.')
            explanation.setObjectName('muted')
            layout.addWidget(explanation)
            view = QTextBrowser()
            view.setAccessibleName('Activity details and related timeline')
            view.setPlainText(json.dumps(detail, ensure_ascii=False, indent=2, sort_keys=True))
            layout.addWidget(view, 1)
            related = detail.get('details') if isinstance(detail.get('details'), dict) else {}
            for kind, label, identity in (
                ('project', 'Open related Project', related.get('project_id')),
                ('conversation', 'Open related Conversation', related.get('conversation_id') or related.get('thread_id')),
                ('knowledge', 'Open related Knowledge source', related.get('document_id') or related.get('knowledge_id') or related.get('source_id')),
                ('memory', 'Open related Memory', related.get('memory_id')),
                ('task', 'Open related Today item', related.get('everyday_item_id')),
                ('integration', 'Open related Integration', related.get('connector_id')),
                ('work', 'Open related Work item', related.get('work_order_id')),
            ):
                if identity and callable(self.open_related):
                    button = QPushButton(label)
                    button.clicked.connect(lambda _checked=False, target=kind, value=str(identity): (dialog.accept(), self.open_related(target, value)))
                    layout.addWidget(button)
            buttons = QDialogButtonBox(QDialogButtonBox.StandardButton.Close)
            buttons.rejected.connect(dialog.reject)
            buttons.accepted.connect(dialog.accept)
            layout.addWidget(buttons)
            dialog.exec()
        except Exception as exc:
            self.status.setText(f'Could not open activity details. ({type(exc).__name__})')
