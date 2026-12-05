from __future__ import annotations

from datetime import datetime, timezone
import json

from PyQt6.QtCore import Qt
from PyQt6.QtWidgets import (
    QDialog, QDialogButtonBox, QHBoxLayout, QLabel, QPushButton,
    QScrollArea, QTextBrowser, QVBoxLayout, QFrame, QWidget,
)

from approvals.projection import ApprovalsProjection
from security.projection_redaction import sanitize_sensitive_text


def _time_label(value):
    try:
        return datetime.fromtimestamp(float(value), tz=timezone.utc).astimezone().strftime('%b %d, %Y · %I:%M %p')
    except (TypeError, ValueError, OverflowError, OSError):
        return 'Time unavailable'


class ApprovalsPanel(QWidget):
    """Dedicated safe review queue; ApprovalManager/executor retain authority."""

    def __init__(self, runtime: dict, executor, *, decide, parent=None):
        super().__init__(parent)
        self.runtime = runtime
        self.executor = executor
        self.decide = decide

        layout = QVBoxLayout(self)
        layout.setContentsMargins(18, 18, 18, 18)
        layout.setSpacing(10)
        heading = QLabel('Approvals')
        heading.setStyleSheet('font-size:28px;font-weight:650')
        layout.addWidget(heading)
        intro = QLabel(
            'Review one-use governed actions before Vishnu continues. Sensitive action parameters are withheld. '
            'Approving records your decision; execution remains controlled by the existing governed executor.'
        )
        intro.setObjectName('muted')
        intro.setWordWrap(True)
        layout.addWidget(intro)

        toolbar = QHBoxLayout()
        self.summary = QLabel('')
        self.summary.setAccessibleName('Approval queue summary')
        toolbar.addWidget(self.summary, 1)
        self.refresh_button = QPushButton('Refresh approvals')
        self.refresh_button.clicked.connect(self.refresh)
        toolbar.addWidget(self.refresh_button)
        layout.addLayout(toolbar)

        self.scroll = QScrollArea()
        self.scroll.setWidgetResizable(True)
        self.rows = QWidget()
        self.rows_layout = QVBoxLayout(self.rows)
        self.rows_layout.setSpacing(8)
        self.rows_layout.addStretch(1)
        self.scroll.setWidget(self.rows)
        layout.addWidget(self.scroll, 1)
        self.status = QLabel()
        self.status.setObjectName('muted')
        self.status.setWordWrap(True)
        self.status.setAccessibleName('Approvals status')
        layout.addWidget(self.status)
        self.refresh()

    def _manager(self):
        return getattr(self.executor, 'approvals', None)

    def open_approval(self, approval_id: str) -> bool:
        """Open safe details for a known approval without deciding it."""
        wanted = str(approval_id or '').strip()
        if not wanted or len(wanted) > 200:
            self.status.setText('This approval identifier is unavailable.')
            return False
        manager = self._manager()
        if manager is None or not hasattr(manager, 'record'):
            self.status.setText('The canonical approval authority is unavailable.')
            return False
        try:
            record = manager.record(wanted)
            if record is None:
                self.status.setText('This approval is no longer available.')
                return False
            action = record.get('tool_id') or 'Governed action' if isinstance(record, dict) else 'Governed action'
            self._details({'approval_id': wanted, 'action': action})
            return True
        except Exception as exc:
            self.status.setText(f'Could not open this approval. ({type(exc).__name__})')
            return False

    def _action_summary(self, approval):
        """Describe the registered action without exposing ticket parameters."""
        tool_id = str(approval.get('tool_id') or '')
        registry = self.runtime.get('tools')
        try:
            tool = registry.get(tool_id) if registry is not None else None
        except Exception:
            tool = None
        if tool is None:
            return 'The registered action has no available impact summary. Review its destination and scope; decline if they are unclear.'

        description = getattr(tool, 'description', '')
        risk = getattr(tool, 'risk', None)
        if isinstance(tool, dict):
            description = tool.get('description', description)
            risk = tool.get('risk', risk)
        risk = getattr(risk, 'name', risk)
        risk_label = {
            'READ_ONLY': 'Read only',
            'REVERSIBLE': 'Reversible change',
            'EXTERNAL_SIDE_EFFECT': 'External change',
            'DESTRUCTIVE': 'Destructive change',
            'CRITICAL': 'Critical action',
        }.get(str(risk or '').upper(), 'Risk not reported')
        safe_description = sanitize_sensitive_text(str(description or '')).strip()[:500]
        if not safe_description:
            return f'{risk_label}. The tool has no owner-facing description; review its destination and scope carefully.'
        return f'{risk_label}. {safe_description}'

    def _clear_cards(self):
        while self.rows_layout.count():
            item = self.rows_layout.takeAt(0)
            widget = item.widget()
            if widget is not None:
                widget.deleteLater()

    def refresh(self):
        self.refresh_button.setEnabled(False)
        self._clear_cards()
        manager = self._manager()
        if manager is None or not hasattr(manager, 'list_pending'):
            self.summary.setText('Approval queue unavailable')
            self.status.setText('This runtime does not provide the canonical approval authority.')
            self.refresh_button.setEnabled(True)
            return
        try:
            projection = ApprovalsProjection(manager)
            pending = projection.pending(owner_id='owner', limit=ApprovalsProjection.MAX_ITEMS)
            self.summary.setText(f'{len(pending)} pending · one-use governed decisions')
            if not pending:
                self._empty_state('You’re all caught up. No pending approvals.')
            for item in pending:
                row = dict(item)
                row['action'] = row.get('tool_id') or 'Governed action'
                self._add_card(row)
            self.status.setText('Approval decisions are bound to the saved action scope. Vishnu rechecks those bindings when you decide.')
        except Exception as exc:
            self.summary.setText('Approval queue could not be loaded')
            self.status.setText(f'Refresh to try again. ({type(exc).__name__})')
        finally:
            self.rows_layout.addStretch(1)
            self.refresh_button.setEnabled(True)

    def _empty_state(self, message):
        label = QLabel(message)
        label.setObjectName('muted')
        self.rows_layout.addWidget(label)

    def _add_card(self, approval):
        card = QFrame()
        card.setObjectName('card')
        card_layout = QVBoxLayout(card)
        action = QLabel(str(approval.get('action') or 'Governed action'))
        action.setTextFormat(Qt.TextFormat.PlainText)
        action.setStyleSheet('font-weight:650;font-size:16px')
        action.setWordWrap(True)
        card_layout.addWidget(action)
        details = QLabel(
            f"Destination: {approval.get('destination') or 'No destination supplied'}\n"
            f"Data: {approval.get('data_classification') or 'internal'} · "
            f"Created: {_time_label(approval.get('created_at'))} · "
            f"Expires: {_time_label(approval.get('expires_at'))}\n"
            f"Use limit: {int(approval.get('max_uses') or 1)} · "
            f"Device bound: {'Yes' if approval.get('device_bound') else 'No'} · "
            f"Session bound: {'Yes' if approval.get('session_bound') else 'No'}"
        )
        details.setTextFormat(Qt.TextFormat.PlainText)
        details.setObjectName('muted')
        details.setWordWrap(True)
        card_layout.addWidget(details)
        impact = QLabel(
            f"Impact summary: {self._action_summary(approval)}\n"
            'Exact action parameters are withheld. Approve only when the destination and requested scope are clear.'
        )
        impact.setObjectName('approvalImpactSummary')
        impact.setTextFormat(Qt.TextFormat.PlainText)
        impact.setObjectName('muted')
        impact.setWordWrap(True)
        impact.setAccessibleName(f"Impact summary for {approval.get('action') or 'governed action'}")
        card_layout.addWidget(impact)
        actions = QHBoxLayout()
        inspect = QPushButton('Details')
        inspect.setAccessibleName(f"View approval details for {approval.get('action') or 'governed action'}")
        inspect.clicked.connect(lambda _checked=False, row=dict(approval): self._details(row))
        actions.addWidget(inspect)
        allow = QPushButton('Approve once…')
        allow.setObjectName('navAction')
        allow.setAccessibleName(f"Approve once: {approval.get('action') or 'governed action'}")
        allow.clicked.connect(lambda _checked=False, row=dict(approval): self.decide(row, True))
        actions.addWidget(allow)
        decline = QPushButton('Decline')
        decline.setAccessibleName(f"Decline: {approval.get('action') or 'governed action'}")
        decline.clicked.connect(lambda _checked=False, row=dict(approval): self.decide(row, False))
        actions.addWidget(decline)
        card_layout.addLayout(actions)
        self.rows_layout.addWidget(card)

    def _details(self, approval):
        manager = self._manager()
        try:
            record = manager.record(str(approval.get('approval_id') or ''))
            if record is None:
                self.status.setText('This approval is no longer available. Refresh the queue.')
                return
            safe = ApprovalsProjection(manager).project_record(record)
            dialog = QDialog(self)
            dialog.setWindowTitle('Approval details')
            dialog.resize(640, 520)
            layout = QVBoxLayout(dialog)
            heading = QLabel(str(approval.get('action') or 'Governed action'))
            heading.setTextFormat(Qt.TextFormat.PlainText)
            heading.setStyleSheet('font-size:20px;font-weight:650')
            heading.setWordWrap(True)
            layout.addWidget(heading)
            note = QLabel('Safe review metadata only. Parameters and credentials are never displayed here.')
            note.setObjectName('muted')
            note.setWordWrap(True)
            layout.addWidget(note)
            impact = QLabel(f"Impact summary: {self._action_summary(approval)}")
            impact.setObjectName('approvalImpactSummary')
            impact.setTextFormat(Qt.TextFormat.PlainText)
            impact.setWordWrap(True)
            impact.setAccessibleName('Registered action impact summary')
            layout.addWidget(impact)
            view = QTextBrowser()
            view.setAccessibleName('Safe approval details')
            view.setPlainText(json.dumps(safe, ensure_ascii=False, indent=2, sort_keys=True))
            layout.addWidget(view, 1)
            buttons = QDialogButtonBox(QDialogButtonBox.StandardButton.Close)
            buttons.rejected.connect(dialog.reject)
            buttons.accepted.connect(dialog.accept)
            layout.addWidget(buttons)
            dialog.exec()
            return True
        except Exception as exc:
            self.status.setText(f'Could not open approval details. ({type(exc).__name__})')
