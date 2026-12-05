from __future__ import annotations

import json

from PyQt6.QtCore import Qt
from PyQt6.QtWidgets import (
    QCheckBox, QDialog, QDialogButtonBox, QFormLayout, QHBoxLayout, QLabel, QLineEdit, QListWidget,
    QListWidgetItem, QMessageBox, QPlainTextEdit, QPushButton, QSplitter, QTableWidget,
    QTableWidgetItem, QTextBrowser, QVBoxLayout, QWidget,
)

from automation.projection import AutomationWorkflowProjection


class AutomationPanel(QWidget):
    """Desktop workflow overview backed by the canonical AutomationEngine."""

    def __init__(self, runtime: dict, parent=None):
        super().__init__(parent)
        self.runtime = runtime
        self.workflows = []
        self.runs = []
        self._selected_workflow_id = None

        root = QVBoxLayout(self)
        root.setContentsMargins(18, 18, 18, 18)
        root.setSpacing(10)
        title = QLabel('Automations')
        title.setStyleSheet('font-size:28px;font-weight:650')
        root.addWidget(title)
        intro = QLabel(
            'Inspect scheduled workflows and their saved run history. '
            'Execution, approvals, and scheduling remain governed by the existing workflow engine.'
        )
        intro.setObjectName('muted')
        intro.setWordWrap(True)
        root.addWidget(intro)

        controls = QHBoxLayout()
        self.create_button = QPushButton('New workflow')
        self.create_button.setAccessibleName('Create a workflow draft')
        self.create_button.clicked.connect(self._create_workflow)
        controls.addWidget(self.create_button)
        self.search = QLineEdit()
        self.search.setPlaceholderText('Search workflows')
        self.search.setAccessibleName('Search automations')
        self.search.textChanged.connect(self._render_workflows)
        controls.addWidget(self.search, 1)
        self.show_archived = QCheckBox('Show archived')
        self.show_archived.setAccessibleName('Show archived workflows')
        self.show_archived.toggled.connect(self.refresh)
        controls.addWidget(self.show_archived)
        self.refresh_button = QPushButton('Refresh')
        self.refresh_button.clicked.connect(self.refresh)
        controls.addWidget(self.refresh_button)
        root.addLayout(controls)

        self.summary = QLabel()
        self.summary.setAccessibleName('Automations summary')
        root.addWidget(self.summary)

        splitter = QSplitter(Qt.Orientation.Horizontal)
        self.workflow_list = QListWidget()
        self.workflow_list.setAccessibleName('Saved workflows')
        self.workflow_list.currentItemChanged.connect(self._select_workflow)
        splitter.addWidget(self.workflow_list)

        detail = QWidget()
        detail_layout = QVBoxLayout(detail)
        detail_layout.setContentsMargins(8, 0, 0, 0)
        self.detail_title = QLabel('Select a workflow')
        self.detail_title.setStyleSheet('font-size:20px;font-weight:650')
        self.detail_title.setWordWrap(True)
        detail_layout.addWidget(self.detail_title)
        workflow_actions = QHBoxLayout()
        self.pause_button = QPushButton('Pause workflow')
        self.pause_button.setAccessibleName('Pause selected workflow')
        self.pause_button.clicked.connect(self._toggle_paused)
        self.pause_button.setEnabled(False)
        self.enable_button = QPushButton('Disable workflow')
        self.enable_button.setAccessibleName('Disable selected workflow')
        self.enable_button.clicked.connect(self._toggle_enabled)
        self.enable_button.setEnabled(False)
        workflow_actions.addWidget(self.pause_button)
        workflow_actions.addWidget(self.enable_button)
        self.edit_button = QPushButton('Edit definition')
        self.edit_button.setAccessibleName('Edit selected workflow definition')
        self.edit_button.setEnabled(False)
        self.edit_button.clicked.connect(self._edit_definition)
        workflow_actions.addWidget(self.edit_button)
        self.archive_button = QPushButton('Archive workflow')
        self.archive_button.setAccessibleName('Archive selected workflow')
        self.archive_button.clicked.connect(self._toggle_archived)
        self.archive_button.setEnabled(False)
        workflow_actions.addWidget(self.archive_button)
        workflow_actions.addStretch(1)
        detail_layout.addLayout(workflow_actions)
        self.detail = QTextBrowser()
        self.detail.setAccessibleName('Workflow details')
        detail_layout.addWidget(self.detail, 1)
        runs_heading = QLabel('Recent runs')
        runs_heading.setStyleSheet('font-size:16px;font-weight:650')
        runs_header = QHBoxLayout()
        runs_header.addWidget(runs_heading)
        runs_header.addStretch(1)
        self.run_detail_button = QPushButton('Open run details')
        self.run_detail_button.setAccessibleName('Open selected workflow run details')
        self.run_detail_button.setEnabled(False)
        self.run_detail_button.clicked.connect(self._show_run_detail)
        runs_header.addWidget(self.run_detail_button)
        detail_layout.addLayout(runs_header)
        self.runs_table = QTableWidget(0, 5)
        self.runs_table.setHorizontalHeaderLabels(['Status', 'Step', 'Started', 'Updated', 'Result / error'])
        self.runs_table.setAccessibleName('Workflow run history')
        self.runs_table.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self.runs_table.setSelectionBehavior(QTableWidget.SelectionBehavior.SelectRows)
        self.runs_table.setSelectionMode(QTableWidget.SelectionMode.SingleSelection)
        self.runs_table.itemSelectionChanged.connect(self._sync_run_detail_action)
        self.runs_table.cellDoubleClicked.connect(lambda _row, _column: self._show_run_detail())
        self.runs_table.verticalHeader().setVisible(False)
        self.runs_table.horizontalHeader().setStretchLastSection(True)
        detail_layout.addWidget(self.runs_table, 1)
        splitter.addWidget(detail)
        splitter.setStretchFactor(0, 1)
        splitter.setStretchFactor(1, 2)
        root.addWidget(splitter, 1)

        self.status = QLabel()
        self.status.setObjectName('muted')
        self.status.setWordWrap(True)
        self.status.setAccessibleName('Automations status')
        root.addWidget(self.status)
        self.refresh()

    def _create_workflow(self):
        engine = self.runtime.get('automations')
        if engine is None:
            self.status.setText('The canonical workflow engine is unavailable.')
            return
        dialog = QDialog(self)
        dialog.setWindowTitle('Create workflow draft')
        dialog.setMinimumWidth(560)
        layout = QVBoxLayout(dialog)
        help_text = QLabel(
            'New workflows are saved disabled. Review the trigger, steps and approval policy, '
            'then use Enable only when you are ready for future triggers to run.'
        )
        help_text.setWordWrap(True)
        layout.addWidget(help_text)
        form = QFormLayout()
        title = QLineEdit()
        title.setMaxLength(200)
        title.setObjectName('newWorkflowName')
        title.setAccessibleName('New workflow name')
        form.addRow('Name', title)

        def editor(name, value, height):
            field = QPlainTextEdit()
            field.setObjectName(name)
            field.setAccessibleName(name.replace('_', ' ').title())
            field.setPlainText(json.dumps(value, ensure_ascii=False, indent=2))
            field.setMinimumHeight(height)
            field.setTabChangesFocus(True)
            return field

        trigger = editor('newWorkflowTriggerJson', {'type': 'manual'}, 80)
        steps = editor('newWorkflowStepsJson', [], 150)
        policy = editor('newWorkflowPolicyJson', {'approval_threshold': 'consequential'}, 100)
        form.addRow('Trigger JSON', trigger)
        form.addRow('Steps JSON', steps)
        form.addRow('Execution policy JSON', policy)
        next_run = QLineEdit()
        next_run.setAccessibleName('First scheduled run time')
        next_run.setPlaceholderText('ISO 8601 timestamp when trigger type is schedule')
        form.addRow('Next run time', next_run)
        interval = QLineEdit()
        interval.setAccessibleName('Repeat interval in seconds')
        interval.setPlaceholderText('Optional positive number of seconds')
        form.addRow('Repeat interval (seconds)', interval)
        layout.addLayout(form)
        error = QLabel()
        error.setObjectName('newWorkflowError')
        error.setWordWrap(True)
        error.setStyleSheet('color:#b42318')
        layout.addWidget(error)
        buttons = QDialogButtonBox(QDialogButtonBox.StandardButton.Save | QDialogButtonBox.StandardButton.Cancel)
        buttons.button(QDialogButtonBox.StandardButton.Save).setAccessibleName('Create disabled workflow draft')
        buttons.accepted.connect(lambda: save_draft())
        buttons.rejected.connect(dialog.reject)
        layout.addWidget(buttons)
        created_id = None

        def save_draft():
            nonlocal created_id
            error.clear()
            try:
                trigger_value = json.loads(trigger.toPlainText())
                steps_value = json.loads(steps.toPlainText())
                policy_value = json.loads(policy.toPlainText())
                if not isinstance(trigger_value, dict):
                    raise ValueError('Trigger JSON must be an object.')
                if not isinstance(steps_value, list) or not steps_value:
                    raise ValueError('Add at least one workflow step.')
                if len(steps_value) > 50:
                    raise ValueError('A workflow can have at most 50 steps.')
                if any(not isinstance(step, dict) or len(json.dumps(step, ensure_ascii=False).encode('utf-8')) > 32768 for step in steps_value):
                    raise ValueError('Each step must be an object no larger than 32 KB.')
                if not isinstance(policy_value, dict):
                    raise ValueError('Execution policy JSON must be an object.')
                if not title.text().strip():
                    raise ValueError('Workflow name must contain 1 to 200 characters.')
                interval_value = int(interval.text()) if interval.text().strip() else None
                if interval_value is not None and not 1 <= interval_value <= 31536000:
                    raise ValueError('Repeat interval must be between 1 and 31536000 seconds.')
                scheduled = str(trigger_value.get('type') or 'event') == 'schedule'
                created_id = engine.create_workflow(
                    title=title.text(), trigger=trigger_value, steps=steps_value,
                    next_run_at=(next_run.text().strip() or None) if scheduled else None,
                    interval_seconds=interval_value if scheduled else None,
                    policy=policy_value, enabled=False,
                )
            except (json.JSONDecodeError, TypeError, ValueError, KeyError, RuntimeError) as exc:
                error.setText(str(exc)[:500] or type(exc).__name__)
                return
            dialog.accept()

        if dialog.exec() != QDialog.DialogCode.Accepted or not created_id:
            return
        self._selected_workflow_id = created_id
        self.refresh()
        self.status.setText('Disabled workflow draft created. Review its definition before enabling future triggers.')

    def _projection(self):
        engine = self.runtime.get('automations')
        if engine is None:
            raise RuntimeError('canonical AutomationEngine is unavailable')
        return AutomationWorkflowProjection(engine)

    def refresh(self):
        self.refresh_button.setEnabled(False)
        try:
            projection = self._projection()
            self.workflows = projection.workflows(limit=100, include_archived=self.show_archived.isChecked())
            self._render_workflows()
            archived = sum(row['archived'] for row in self.workflows)
            enabled = sum(row['enabled'] and not row['paused'] and not row['archived'] for row in self.workflows)
            self.summary.setText(f'{enabled} active · {len(self.workflows)} workflows · {archived} archived')
            self.status.setText('Archive preserves workflow history and disables future triggers. Restore returns the saved enabled and paused state.')
        except Exception as exc:
            self.workflows = []
            self.workflow_list.clear()
            self.detail_title.setText('Automations are unavailable')
            self.detail.clear()
            self.pause_button.setEnabled(False)
            self.enable_button.setEnabled(False)
            self.archive_button.setEnabled(False)
            self.edit_button.setEnabled(False)
            self.runs = []
            self.runs_table.setRowCount(0)
            self.run_detail_button.setEnabled(False)
            self.summary.setText('Workflow data could not be loaded')
            self.status.setText(f'Refresh to try again. ({type(exc).__name__})')
        finally:
            self.refresh_button.setEnabled(True)

    @staticmethod
    def _when(value):
        return str(value or 'Not scheduled')[:120]

    def _render_workflows(self, *_):
        if not hasattr(self, 'workflow_list'):
            return
        old_id = self._selected_workflow_id
        query = self.search.text().strip().casefold()
        visible = [row for row in self.workflows if not query or query in json.dumps(row, ensure_ascii=False).casefold()]
        self.workflow_list.blockSignals(True)
        self.workflow_list.clear()
        selected = None
        for row in visible:
            state = 'Archived' if row.get('archived') else 'Paused' if row['paused'] else 'Active' if row['enabled'] else 'Disabled'
            item = QListWidgetItem(f"{row['title'] or 'Untitled workflow'}\n{state} · {row['step_count']} steps")
            item.setData(Qt.ItemDataRole.UserRole, row['workflow_id'])
            item.setToolTip(f"Next run: {self._when(row['next_run_at'])} · Last run: {self._when(row['last_run_at'])}")
            self.workflow_list.addItem(item)
            if row['workflow_id'] == old_id:
                selected = item
        if selected is None and self.workflow_list.count():
            selected = self.workflow_list.item(0)
        self.workflow_list.setCurrentItem(selected)
        self.workflow_list.blockSignals(False)
        if selected is not None:
            self._select_workflow(selected, None)
        else:
            self._selected_workflow_id = None
            self.detail_title.setText('No matching workflows' if query else 'No workflows yet')
            self.detail.setPlainText('Create and manage workflows in the existing workflow workspace.')
            self.pause_button.setEnabled(False)
            self.enable_button.setEnabled(False)
            self.archive_button.setEnabled(False)
            self.edit_button.setEnabled(False)
            self.runs = []
            self.runs_table.setRowCount(0)
            self.run_detail_button.setEnabled(False)

    def _select_workflow(self, current, _previous):
        if current is None:
            return
        workflow_id = str(current.data(Qt.ItemDataRole.UserRole) or '')
        row = next((item for item in self.workflows if item['workflow_id'] == workflow_id), None)
        if row is None:
            return
        self._selected_workflow_id = workflow_id
        self.detail_title.setText(row['title'] or 'Untitled workflow')
        self.detail.setPlainText(json.dumps(row, ensure_ascii=False, indent=2, sort_keys=True))
        self.pause_button.setText('Resume workflow' if row['paused'] else 'Pause workflow')
        self.pause_button.setAccessibleName(('Resume' if row['paused'] else 'Pause') + f" workflow {row['title'] or 'selected'}")
        self.pause_button.setEnabled(bool(row['enabled']) and not row.get('archived'))
        self.enable_button.setText('Enable workflow' if not row['enabled'] else 'Disable workflow')
        self.enable_button.setAccessibleName(('Enable' if not row['enabled'] else 'Disable') + f" workflow {row['title'] or 'selected'}")
        self.enable_button.setEnabled(not row.get('archived'))
        self.archive_button.setText('Restore workflow' if row.get('archived') else 'Archive workflow')
        self.archive_button.setAccessibleName(('Restore' if row.get('archived') else 'Archive') + f" workflow {row['title'] or 'selected'}")
        self.archive_button.setEnabled(True)
        self.edit_button.setEnabled(False)
        self.edit_button.setToolTip('Pause or disable this workflow before editing its definition.')
        history_available = True
        active_runs = True
        try:
            runs = self._projection().runs(workflow_id=workflow_id, limit=50)
            active_probe = getattr(self.runtime.get('automations'), 'workflow_has_active_runs', None)
            if not callable(active_probe):
                raise RuntimeError('canonical active-run status is unavailable')
            active_runs = bool(active_probe(workflow_id))
        except Exception as exc:
            runs = []
            history_available = False
            self.status.setText(f'Workflow detail or run status is unavailable. ({type(exc).__name__})')
            self.edit_button.setToolTip('Refresh workflow and run status before editing this workflow.')
        self.runs = runs
        editable = (not row.get('archived') and not active_runs and history_available
                    and (not row['enabled'] or row['paused']))
        self.edit_button.setEnabled(editable)
        if editable:
            self.edit_button.setToolTip('Edit using the canonical AutomationEngine validator.')
        elif active_runs:
            self.edit_button.setToolTip('Finish or recover active runs before editing this workflow.')
        elif row.get('archived'):
            self.edit_button.setToolTip('Restore this archived workflow before editing it.')
        self.runs_table.setRowCount(len(runs))
        for index, run in enumerate(runs):
            result = run.get('error') or json.dumps(run.get('result'), ensure_ascii=False) if run.get('result') is not None else run.get('error') or '—'
            values = (run.get('status'), run.get('current_step'), run.get('started_at'), run.get('updated_at'), result)
            for column, value in enumerate(values):
                cell = QTableWidgetItem(str(value if value is not None else '—')[:500])
                cell.setFlags(cell.flags() & ~Qt.ItemFlag.ItemIsEditable)
                self.runs_table.setItem(index, column, cell)
        if runs:
            self.runs_table.setCurrentCell(0, 0)
        self._sync_run_detail_action()

    def _edit_definition(self):
        workflow_id = self._selected_workflow_id
        engine = self.runtime.get('automations')
        row = next((item for item in self.workflows if item['workflow_id'] == workflow_id), None)
        if not row or not engine or not self.edit_button.isEnabled():
            return
        try:
            workflow = engine.workflow(workflow_id)
        except Exception as exc:
            self.status.setText(f'Workflow definition could not be loaded. ({type(exc).__name__})')
            return

        dialog = QDialog(self)
        dialog.setWindowTitle('Edit workflow definition')
        dialog.setMinimumWidth(560)
        layout = QVBoxLayout(dialog)
        help_text = QLabel(
            'Edit the canonical trigger, steps, schedule and approval policy as JSON. '
            'The workflow must be paused or disabled, with no active runs. '
            'The AutomationEngine validates every change.'
        )
        help_text.setWordWrap(True)
        layout.addWidget(help_text)
        form = QFormLayout()
        title = QLineEdit(str(workflow.get('title') or ''))
        title.setObjectName('workflowName')
        title.setMaxLength(200)
        title.setAccessibleName('Workflow name')
        form.addRow('Name', title)

        def json_editor(name, value, height=110):
            editor = QPlainTextEdit()
            editor.setObjectName(name)
            editor.setAccessibleName(name.replace('_', ' ').title())
            editor.setPlainText(json.dumps(value, ensure_ascii=False, indent=2))
            editor.setMinimumHeight(height)
            editor.setTabChangesFocus(True)
            return editor

        trigger = json_editor('workflowTriggerJson', workflow.get('trigger') or {})
        steps = json_editor('workflowStepsJson', workflow.get('steps') or [], 170)
        policy = json_editor('workflowPolicyJson', workflow.get('policy') or {})
        form.addRow('Trigger JSON', trigger)
        form.addRow('Steps JSON', steps)
        form.addRow('Execution policy JSON', policy)
        next_run = QLineEdit(str(workflow.get('next_run_at') or ''))
        next_run.setAccessibleName('Next scheduled run time')
        next_run.setPlaceholderText('ISO 8601 timestamp or blank')
        form.addRow('Next run time', next_run)
        interval = QLineEdit('' if workflow.get('interval_seconds') is None else str(workflow.get('interval_seconds')))
        interval.setAccessibleName('Repeat interval in seconds')
        interval.setPlaceholderText('Optional positive number of seconds')
        form.addRow('Repeat interval (seconds)', interval)
        layout.addLayout(form)
        error = QLabel()
        error.setObjectName('workflowEditError')
        error.setWordWrap(True)
        error.setStyleSheet('color:#b42318')
        layout.addWidget(error)
        buttons = QDialogButtonBox(QDialogButtonBox.StandardButton.Save | QDialogButtonBox.StandardButton.Cancel)
        buttons.button(QDialogButtonBox.StandardButton.Save).setAccessibleName('Save workflow definition')
        buttons.accepted.connect(lambda: save_definition())
        buttons.rejected.connect(dialog.reject)
        layout.addWidget(buttons)

        def save_definition():
            error.clear()
            try:
                trigger_value = json.loads(trigger.toPlainText())
                steps_value = json.loads(steps.toPlainText())
                policy_value = json.loads(policy.toPlainText())
                if not isinstance(trigger_value, dict):
                    raise ValueError('Trigger JSON must be an object.')
                if not isinstance(steps_value, list) or not steps_value:
                    raise ValueError('Steps JSON must be a non-empty list.')
                if len(steps_value) > 50:
                    raise ValueError('A workflow can have at most 50 steps.')
                if any(not isinstance(step, dict) or len(json.dumps(step, ensure_ascii=False).encode('utf-8')) > 32768 for step in steps_value):
                    raise ValueError('Each step must be an object no larger than 32 KB.')
                if not isinstance(policy_value, dict):
                    raise ValueError('Execution policy JSON must be an object.')
                if len(json.dumps(trigger_value, ensure_ascii=False).encode('utf-8')) > 32768:
                    raise ValueError('Trigger JSON must be no larger than 32 KB.')
                if len(json.dumps(policy_value, ensure_ascii=False).encode('utf-8')) > 32768:
                    raise ValueError('Execution policy JSON must be no larger than 32 KB.')
                if not title.text().strip():
                    raise ValueError('Workflow name must contain 1 to 200 characters.')
                interval_value = int(interval.text()) if interval.text().strip() else None
                if interval_value is not None and not 1 <= interval_value <= 31536000:
                    raise ValueError('Repeat interval must be between 1 and 31536000 seconds.')
                scheduled = str(trigger_value.get('type') or 'event') == 'schedule'
                trigger_value['policy'] = policy_value
                engine.update_workflow(
                    workflow_id, title=title.text(), trigger=trigger_value, steps=steps_value,
                    next_run_at=(next_run.text().strip() or None) if scheduled else None,
                    interval_seconds=interval_value if scheduled else None,
                )
            except (json.JSONDecodeError, TypeError, ValueError, KeyError, RuntimeError) as exc:
                error.setText(str(exc)[:500] or type(exc).__name__)
                return
            dialog.accept()

        if dialog.exec() != QDialog.DialogCode.Accepted:
            return
        self.refresh()
        self.status.setText('Workflow definition saved and validated.')

    def _sync_run_detail_action(self):
        self.run_detail_button.setEnabled(
            bool(self.runs) and self.runs_table.currentRow() >= 0
            and self.runs_table.currentRow() < len(self.runs)
        )

    def _show_run_detail(self):
        index = self.runs_table.currentRow()
        if index < 0 or index >= len(self.runs):
            return
        run = self.runs[index]
        detail = json.dumps(run, ensure_ascii=False, indent=2, sort_keys=True)
        QMessageBox.information(
            self, f"Workflow run {run.get('run_id') or 'details'}", detail,
            QMessageBox.StandardButton.Ok,
        )

    def _toggle_paused(self):
        workflow_id = self._selected_workflow_id
        row = next((item for item in self.workflows if item['workflow_id'] == workflow_id), None)
        engine = self.runtime.get('automations')
        if not row or not engine:
            return
        paused = not row['paused']
        if not paused:
            answer = QMessageBox.question(
                self, 'Resume workflow',
                'Resume future scheduled and event-triggered runs under this workflow’s saved policy?',
                QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No,
                QMessageBox.StandardButton.No,
            )
            if answer != QMessageBox.StandardButton.Yes:
                return
        try:
            engine.pause_workflow(workflow_id, paused=paused)
            self.refresh()
            self.status.setText('Workflow resumed.' if not paused else 'Future workflow triggers paused.')
        except Exception as exc:
            self.status.setText(f'Workflow state could not be changed. ({type(exc).__name__})')

    def _toggle_enabled(self):
        workflow_id = self._selected_workflow_id
        row = next((item for item in self.workflows if item['workflow_id'] == workflow_id), None)
        engine = self.runtime.get('automations')
        if not row or not engine:
            return
        enabled = not row['enabled']
        if enabled:
            answer = QMessageBox.question(
                self, 'Enable workflow',
                'Enabling this workflow allows future scheduled or event-triggered runs under its saved policy. Continue?',
                QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No,
                QMessageBox.StandardButton.No,
            )
            if answer != QMessageBox.StandardButton.Yes:
                return
        try:
            engine.enable_workflow(workflow_id, enabled=enabled)
            self.refresh()
            self.status.setText('Workflow enabled.' if enabled else 'Workflow disabled.')
        except Exception as exc:
            self.status.setText(f'Workflow state could not be changed. ({type(exc).__name__})')

    def _toggle_archived(self):
        workflow_id = self._selected_workflow_id
        row = next((item for item in self.workflows if item['workflow_id'] == workflow_id), None)
        engine = self.runtime.get('automations')
        if not row or not engine:
            return
        restoring = bool(row.get('archived'))
        title = row['title'] or 'selected workflow'
        if restoring:
            message = (
                f'Restore “{title}” with its saved enabled and paused state? '
                'If it was enabled and unpaused, future triggers may run under its saved policy.'
            )
        else:
            message = (
                f'Archive “{title}”? This disables future triggers and preserves its definition and run history. '
                'An active or recoverable run must be completed or cancelled first.'
            )
        answer = QMessageBox.question(
            self, 'Restore workflow' if restoring else 'Archive workflow', message,
            QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No,
            QMessageBox.StandardButton.No,
        )
        if answer != QMessageBox.StandardButton.Yes:
            return
        try:
            if restoring:
                engine.restore_workflow(workflow_id)
            else:
                engine.archive_workflow(workflow_id)
            self.refresh()
            self.status.setText('Workflow restored.' if restoring else 'Workflow archived; run history is preserved.')
        except Exception as exc:
            self.status.setText(f'Workflow could not be {"restored" if restoring else "archived"}. ({type(exc).__name__})')
