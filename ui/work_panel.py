from __future__ import annotations

from PyQt6.QtCore import Qt
from PyQt6.QtWidgets import (
    QComboBox,
    QGridLayout,
    QHeaderView,
    QHBoxLayout,
    QLabel,
    QPushButton,
    QTableWidget,
    QTableWidgetItem,
    QVBoxLayout,
    QWidget,
)


_ATTENTION = {'WAITING_APPROVAL', 'BLOCKED', 'UNCERTAIN', 'FAILED', 'RECOVERY_REQUIRED', 'VERIFYING'}
_RUNNING = {'RUNNING', 'RETRYING', 'RECOVERING', 'REPLANNING', 'REVIEWING'}


class WorkPanel(QWidget):
    """Read-only desktop view over canonical Project Work and WorkOrders."""

    def __init__(self, runtime: dict, *, open_detail=None, project_id=None, parent=None):
        super().__init__(parent)
        self.runtime = runtime
        self.open_detail = open_detail
        self.project_id = str(project_id) if project_id else None
        self.snapshot: dict = {}
        layout = QVBoxLayout(self)
        layout.setContentsMargins(18, 18, 18, 18)
        layout.setSpacing(10)

        heading = QLabel('Project Live Work' if self.project_id else 'Live Work')
        heading.setStyleSheet('font-size:28px;font-weight:650')
        layout.addWidget(heading)
        intro = QLabel(
            'Read-only WorkOrders for this Project, from canonical Work.' if self.project_id else
            'Running, waiting, blocked, ready, and completed work from canonical Projects.'
        )
        intro.setObjectName('muted')
        intro.setWordWrap(True)
        layout.addWidget(intro)

        self.living = QLabel()
        self.living.setWordWrap(True)
        self.living.setAccessibleName('Current Vishnu work status')
        layout.addWidget(self.living)

        self.counts = {}
        count_grid = QGridLayout()
        for index, key in enumerate(('active', 'waiting_approval', 'blocked', 'ready', 'completed')):
            label = QLabel()
            label.setObjectName('card')
            label.setAccessibleName(f'{key.replace("_", " ").title()} WorkOrder count')
            self.counts[key] = label
            count_grid.addWidget(label, 0, index)
        layout.addLayout(count_grid)

        controls = QHBoxLayout()
        controls.addWidget(QLabel('Show'))
        self.filter = QComboBox()
        self.filter.addItem('All work', 'all')
        self.filter.addItem('Needs attention', 'attention')
        self.filter.addItem('In progress', 'running')
        self.filter.addItem('Ready to continue', 'ready')
        self.filter.addItem('Completed', 'completed')
        self.filter.currentIndexChanged.connect(self.render_rows)
        controls.addWidget(self.filter)
        controls.addStretch(1)
        self.refresh_button = QPushButton('Refresh work')
        self.refresh_button.setObjectName('navAction')
        self.refresh_button.clicked.connect(self.refresh)
        controls.addWidget(self.refresh_button)
        layout.addLayout(controls)

        self.table = QTableWidget(0, 6)
        self.table.setHorizontalHeaderLabels(['Project', 'Work item', 'Status', 'Worker', 'Updated', 'Details'])
        self.table.setAccessibleName('Canonical Project WorkOrders')
        self.table.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self.table.setSelectionBehavior(QTableWidget.SelectionBehavior.SelectRows)
        self.table.setSelectionMode(QTableWidget.SelectionMode.SingleSelection)
        self.table.verticalHeader().setVisible(False)
        header = self.table.horizontalHeader()
        header.setSectionResizeMode(0, QHeaderView.ResizeMode.ResizeToContents)
        header.setSectionResizeMode(1, QHeaderView.ResizeMode.Stretch)
        header.setSectionResizeMode(2, QHeaderView.ResizeMode.ResizeToContents)
        header.setSectionResizeMode(3, QHeaderView.ResizeMode.ResizeToContents)
        header.setSectionResizeMode(4, QHeaderView.ResizeMode.ResizeToContents)
        header.setSectionResizeMode(5, QHeaderView.ResizeMode.ResizeToContents)
        layout.addWidget(self.table, 1)

        self.status = QLabel()
        self.status.setObjectName('muted')
        self.status.setWordWrap(True)
        self.status.setAccessibleName('Live Work status')
        layout.addWidget(self.status)
        self.refresh()

    def _service(self):
        service = self.runtime.get('global_work_service')
        if service is not None:
            return service
        from server.global_work_api import GlobalWorkService

        store = self.runtime.get('base_project_store') or self.runtime.get('project_store')
        if store is None:
            raise RuntimeError('canonical Project store unavailable')
        return GlobalWorkService(self.runtime, store)

    def refresh(self):
        self.refresh_button.setEnabled(False)
        try:
            service = self._service()
            snapshot = service.summary(project_id=self.project_id) if self.project_id else service.summary()
            if snapshot.get('authority') != 'read_only_projection':
                raise RuntimeError('Work summary is not a read-only canonical projection')
            self.snapshot = snapshot
            counts = snapshot.get('counts') or {}
            self.living.setText(str((snapshot.get('living') or {}).get('detail') or 'Work status is not available.'))
            labels = {
                'active': 'Active',
                'waiting_approval': 'Waiting for you',
                'blocked': 'Blocked',
                'ready': 'Ready',
                'completed': 'Completed',
            }
            for key, label in labels.items():
                self.counts[key].setText(f'<b>{label}</b><br>{int(counts.get(key) or 0)}')
            if self.snapshot.get('work_orders'):
                self.status.setText(
                    f"{int(snapshot.get('projects_with_work') or 0)} projects with work · "
                    f"{len(snapshot.get('work_orders') or [])} WorkOrders · "
                    f"Authority: {snapshot.get('execution_authority') or 'not reported'}"
                )
            else:
                self.status.setText('No canonical Project WorkOrders are saved yet. Create work from a Project to see it here.')
            self.render_rows()
        except Exception as exc:
            self.snapshot = {}
            self.living.setText('Canonical Project Work is unavailable in this runtime.')
            for label in self.counts.values():
                label.setText('<b>Unavailable</b><br>—')
            self.table.setRowCount(0)
            self.status.setText(f'Refresh to try again. ({type(exc).__name__})')
        finally:
            self.refresh_button.setEnabled(True)

    def _visible(self, item: dict) -> bool:
        selected = str(self.filter.currentData() or 'all')
        status = str(item.get('status') or '').upper()
        if selected == 'attention':
            return status in _ATTENTION
        if selected == 'running':
            return status in _RUNNING
        if selected == 'ready':
            return bool(item.get('ready'))
        if selected == 'completed':
            return status == 'COMPLETED'
        return True

    def render_rows(self, *_args):
        rows = [item for item in self.snapshot.get('work_orders') or [] if self._visible(item)]
        self.table.setRowCount(len(rows))
        for row_index, item in enumerate(rows):
            values = (
                str(item.get('project_name') or 'Project')[:200],
                str(item.get('title') or item.get('objective') or 'Work item')[:300],
                str(item.get('status') or 'UNKNOWN').replace('_', ' ').title(),
                str(item.get('worker_type') or 'Not reported')[:80],
                str(item.get('updated_at') or 'Not recorded')[:80],
            )
            for column, value in enumerate(values):
                cell = QTableWidgetItem(value)
                cell.setFlags(cell.flags() & ~Qt.ItemFlag.ItemIsEditable)
                self.table.setItem(row_index, column, cell)
            detail = dict(item)
            button = QPushButton('Details')
            button.setAccessibleName(f"Open work details: {values[1]}")
            button.setEnabled(bool(self.open_detail and detail.get('project_id') and detail.get('plan_id') and detail.get('work_order_id')))
            if self.open_detail:
                button.clicked.connect(lambda _checked=False, row=detail: self.open_detail(row))
            self.table.setCellWidget(row_index, 5, button)
        if not rows:
            self.status.setText('No work items match this filter.' if self.snapshot.get('work_orders') else self.status.text())
