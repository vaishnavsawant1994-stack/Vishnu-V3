from __future__ import annotations

import json

from PyQt6.QtCore import Qt
from PyQt6.QtWidgets import (
    QDialog, QHBoxLayout, QLabel, QPushButton, QTabWidget, QTextBrowser,
    QVBoxLayout,
    QWidget,
)

from activities.projection import ActivitiesProjection


class WorkDetailDialog(QDialog):
    """Sectioned, read-only inspection of a canonical WorkOrder aggregate."""

    SECTIONS = (
        ('Overview', (
            'objective', 'milestone', 'worker', 'execution_status', 'canonical_status',
            'dependencies', 'required_capabilities', 'requested_tool', 'resource_scope',
            'expected_output', 'success_criteria', 'budget', 'safe_next_action',
        )),
        ('Verification', (
            'evidence_contract', 'verification_strategy', 'falsifier',
            'retest_strategy', 'evidence', 'evidence_count', 'receipts',
        )),
        ('Claims & review', (
            'claims', 'claim_gate', 'reviewer_decision', 'completion_judge',
            'domain_claim_type',
        )),
        ('Attention & recovery', (
            'reauthentication', 'attention', 'recovery',
        )),
        ('Plan history', (
            'plan_version', 'replan_history', 'current_execution', 'authorities',
        )),
    )

    def __init__(self, detail: dict, parent=None):
        super().__init__(parent)
        self.setWindowTitle('Work details')
        self.resize(820, 660)
        root = QVBoxLayout(self)
        root.setSpacing(10)
        heading = QLabel()
        heading.setTextFormat(Qt.TextFormat.PlainText)
        heading.setText(str(detail.get('title') or 'Work details')[:300])
        heading.setStyleSheet('font-size:22px;font-weight:650')
        heading.setWordWrap(True)
        root.addWidget(heading)

        summary = QLabel(
            f"{str(detail.get('execution_status') or 'Status unavailable').replace('_', ' ').title()} · "
            f"Canonical: {str(detail.get('canonical_status') or 'not reported').replace('_', ' ').title()} · "
            f"Worker: {detail.get('worker') or 'not reported'} · Read only"
        )
        summary.setTextFormat(Qt.TextFormat.PlainText)
        summary.setObjectName('muted')
        summary.setWordWrap(True)
        root.addWidget(summary)

        objective = QLabel(str(detail.get('objective') or 'No objective was recorded.'))
        objective.setTextFormat(Qt.TextFormat.PlainText)
        objective.setWordWrap(True)
        root.addWidget(objective)

        tabs = QTabWidget()
        tabs.setAccessibleName('Work detail sections')
        safe = ActivitiesProjection._sanitize(detail)
        for title, fields in self.SECTIONS:
            subset = {key: safe[key] for key in fields if key in safe}
            view = QTextBrowser()
            view.setAccessibleName(f'{title} work details')
            view.setPlainText(json.dumps(subset, ensure_ascii=False, indent=2, sort_keys=True) if subset else 'No information recorded for this section.')
            tabs.addTab(view, title)
        root.addWidget(tabs, 1)

        footer = QHBoxLayout()
        authority = QLabel('Read-only · Project Work, evidence, claims, review, completion and recovery authorities')
        authority.setObjectName('muted')
        authority.setWordWrap(True)
        footer.addWidget(authority, 1)
        close = QPushButton('Close')
        close.clicked.connect(self.accept)
        footer.addWidget(close)
        root.addLayout(footer)


class WorkDetailPage(QWidget):
    """Persistent, context-only desktop route for read-only WorkOrder details."""

    def __init__(self, *, on_back=None, parent=None):
        super().__init__(parent)
        self.on_back = on_back
        self.return_page = 'Live Work'
        root = QVBoxLayout(self)
        root.setContentsMargins(18, 18, 18, 18)
        root.setSpacing(10)

        header = QHBoxLayout()
        self.back = QPushButton('‹ Back')
        self.back.setAccessibleName('Return to the previous Work screen')
        self.back.clicked.connect(self._go_back)
        header.addWidget(self.back)
        header.addStretch(1)
        root.addLayout(header)

        self.heading = QLabel('Work details')
        self.heading.setTextFormat(Qt.TextFormat.PlainText)
        self.heading.setStyleSheet('font-size:22px;font-weight:650')
        self.heading.setWordWrap(True)
        root.addWidget(self.heading)
        self.summary = QLabel('Select a WorkOrder from Live Work or a Project to inspect its canonical evidence.')
        self.summary.setObjectName('muted')
        self.summary.setWordWrap(True)
        root.addWidget(self.summary)
        self.objective = QLabel('')
        self.objective.setTextFormat(Qt.TextFormat.PlainText)
        self.objective.setWordWrap(True)
        root.addWidget(self.objective)

        self.tabs = QTabWidget()
        self.tabs.setAccessibleName('Work detail sections')
        root.addWidget(self.tabs, 1)
        self.authority = QLabel('Read-only · Work execution, approval, evidence, claims, completion and recovery remain with their canonical authorities.')
        self.authority.setObjectName('muted')
        self.authority.setWordWrap(True)
        root.addWidget(self.authority)

    def _go_back(self):
        if callable(self.on_back):
            self.on_back(self.return_page)

    def show_detail(self, detail: dict, *, return_page='Live Work'):
        self.return_page = str(return_page or 'Live Work')
        title = str(detail.get('title') or 'Work details')[:300]
        status = str(detail.get('execution_status') or 'Status unavailable').replace('_', ' ').title()
        canonical = str(detail.get('canonical_status') or 'not reported').replace('_', ' ').title()
        self.heading.setText(title)
        self.summary.setText(f"{status} · Canonical: {canonical} · Worker: {detail.get('worker') or 'not reported'}")
        self.objective.setText(str(detail.get('objective') or 'No objective was recorded.'))
        safe = ActivitiesProjection._sanitize(detail)
        self.tabs.clear()
        for section, fields in WorkDetailDialog.SECTIONS:
            subset = {key: safe[key] for key in fields if key in safe}
            view = QTextBrowser()
            view.setAccessibleName(f'{section} work details')
            view.setPlainText(json.dumps(subset, ensure_ascii=False, indent=2, sort_keys=True) if subset else 'No information recorded for this section.')
            self.tabs.addTab(view, section)
