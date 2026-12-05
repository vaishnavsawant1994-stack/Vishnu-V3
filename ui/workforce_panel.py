from __future__ import annotations

import json

from PyQt6.QtCore import Qt
from PyQt6.QtWidgets import (
    QComboBox, QDialog, QDialogButtonBox, QFormLayout, QGridLayout, QHBoxLayout, QLabel, QMessageBox,
    QPushButton, QScrollArea, QSpinBox, QTableWidget, QTableWidgetItem, QTextBrowser, QVBoxLayout, QWidget,
    QPlainTextEdit, QLineEdit,
    QInputDialog,
)


class TeamProvisionDialog(QDialog):
    """Collect bounded additions to a Project team; does not start Work."""

    def __init__(self, service, parent=None):
        super().__init__(parent)
        self.setWindowTitle('Add Project specialists')
        self.resize(520, 560)
        root = QVBoxLayout(self)
        note = QLabel('Choose how many specialist instances to add. Vishnu adds the Project Manager automatically when required. This does not start work or grant tool authority.')
        note.setWordWrap(True)
        root.addWidget(note)
        form_widget = QWidget()
        form = QFormLayout(form_widget)
        self.counts = {}
        agents = [row for row in service.catalog() if row.get('slug') != 'project-manager']
        for agent in agents:
            count = QSpinBox()
            count.setRange(0, 5)
            count.setValue(0)
            count.setAccessibleName(f"Add {agent.get('name') or agent.get('slug') or 'specialist'} instances")
            slug = str(agent.get('slug') or '').strip()
            if slug:
                self.counts[slug] = count
                form.addRow(f"{agent.get('name') or agent.get('role') or slug} · {agent.get('role') or 'Specialist'}", count)
        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        scroll.setWidget(form_widget)
        root.addWidget(scroll, 1)
        buttons = QDialogButtonBox(QDialogButtonBox.StandardButton.Ok | QDialogButtonBox.StandardButton.Cancel)
        buttons.button(QDialogButtonBox.StandardButton.Ok).setText('Add selected specialists')
        buttons.accepted.connect(self.accept)
        buttons.rejected.connect(self.reject)
        root.addWidget(buttons)

    def requirements(self) -> dict[str, int]:
        return {slug: count.value() for slug, count in self.counts.items() if count.value() > 0}


class CandidateVersionDialog(QDialog):
    """Collect a new immutable candidate's label, parent, and instructions."""

    def __init__(self, versions: list[dict], parent=None):
        super().__init__(parent)
        self.setWindowTitle('Create candidate version')
        self.resize(600, 500)
        layout = QVBoxLayout(self)
        layout.addWidget(QLabel('A new candidate keeps its own history. Capabilities, tools, skills, memory, and model policy inherit from the selected version. It starts unqualified and has no execution authority.'))
        form = QFormLayout()
        self.parent_select = QComboBox()
        for row in versions:
            self.parent_select.addItem(f"v{row.get('version')} · {row.get('state')}", str(row.get('id') or ''))
        form.addRow('Copy from', self.parent_select)
        self.version_edit = QLineEdit()
        form.addRow('New version label', self.version_edit)
        layout.addLayout(form)
        self.instructions_edit = QPlainTextEdit()
        self.instructions_edit.setAccessibleName('Candidate instructions')
        self.instructions_edit.setPlaceholderText('Instructions for this Agent version')
        layout.addWidget(QLabel('Instructions'))
        layout.addWidget(self.instructions_edit, 1)
        buttons = QDialogButtonBox(QDialogButtonBox.StandardButton.Save | QDialogButtonBox.StandardButton.Cancel)
        buttons.accepted.connect(self.accept)
        buttons.rejected.connect(self.reject)
        layout.addWidget(buttons)
        if versions:
            selected = versions[0]
            self.instructions_edit.setPlainText(str(selected.get('instructions') or ''))
            self.version_edit.setText(self._next_label(str(selected.get('version') or '1.0')))

    @staticmethod
    def _next_label(current: str) -> str:
        parts = current.split('.')
        if parts and parts[-1].isdigit():
            parts[-1] = str(int(parts[-1]) + 1)
            return '.'.join(parts)
        return current + '.1'

    def values(self) -> tuple[str, str, str]:
        return (str(self.parent_select.currentData() or ''), self.version_edit.text().strip(), self.instructions_edit.toPlainText())


class WorkforceDetailDialog(QDialog):
    def __init__(self, service, template_id: str, parent=None):
        super().__init__(parent)
        self.service = service
        self.template_id = template_id
        self.setWindowTitle('Agent details')
        self.resize(760, 620)
        layout = QVBoxLayout(self)
        self.heading = QLabel('Agent details')
        self.heading.setStyleSheet('font-size:22px;font-weight:650')
        layout.addWidget(self.heading)
        version_row = QHBoxLayout()
        version_row.addWidget(QLabel('Version'))
        self.version_select = QComboBox()
        self.version_select.currentIndexChanged.connect(self._update_version_actions)
        version_row.addWidget(self.version_select, 1)
        layout.addLayout(version_row)
        self.new_version_button = QPushButton('Create candidate version')
        self.new_version_button.clicked.connect(self.create_candidate_version)
        layout.addWidget(self.new_version_button)
        action_row = QHBoxLayout()
        self.qualify_button = QPushButton('Run governance checks')
        self.qualify_button.clicked.connect(self.qualify_selected)
        action_row.addWidget(self.qualify_button)
        self.state_button = QPushButton('Mark experimental')
        self.state_button.clicked.connect(self.toggle_candidate_state)
        action_row.addWidget(self.state_button)
        self.stable_button = QPushButton('Mark stable')
        self.stable_button.clicked.connect(lambda: self.promote_selected('stable'))
        action_row.addWidget(self.stable_button)
        self.preferred_button = QPushButton('Make preferred')
        self.preferred_button.clicked.connect(lambda: self.promote_selected('preferred'))
        action_row.addWidget(self.preferred_button)
        layout.addLayout(action_row)
        self.version_status = QLabel()
        self.version_status.setWordWrap(True)
        layout.addWidget(self.version_status)
        self.view = QTextBrowser()
        layout.addWidget(self.view, 1)
        close = QPushButton('Close')
        close.clicked.connect(self.accept)
        layout.addWidget(close)
        self.refresh()

    def refresh(self):
        item = self.service.detail(self.template_id)
        self.heading.setText(str(item.get('name') or 'Agent'))
        selected_version_id = str(self.version_select.currentData() or '')
        versions_by_id = {str(row.get('id') or ''): row for row in item.get('versions') or []}
        self.version_select.blockSignals(True)
        self.version_select.clear()
        for row in item.get('versions') or []:
            self.version_select.addItem(f"v{row.get('version')} · {row.get('state')}", str(row.get('id') or ''))
        selected_index = self.version_select.findData(selected_version_id)
        if selected_index >= 0:
            self.version_select.setCurrentIndex(selected_index)
        self.version_select.blockSignals(False)
        self._version_rows = versions_by_id
        self._update_version_actions()
        self.new_version_button.setEnabled(bool(item.get('versions')))
        versions = [{
            'version': row.get('version'), 'state': row.get('state'),
            'capabilities': row.get('capabilities') or [],
            'tools': row.get('tools') or [],
            'qualification': (row.get('qualification') or {}).get('status'),
        } for row in item.get('versions') or []]
        instances = [{key: row.get(key) for key in (
            'id', 'project_id', 'state', 'current_work_order_id', 'created_at', 'updated_at'
        )} for row in item.get('instances') or []]
        observations = [{key: row.get(key) for key in (
            'kind', 'score', 'summary', 'created_at', 'evidence_ref'
        )} for row in item.get('observations') or []]
        payload = {
            'role': item.get('role'),
            'description': item.get('description'),
            'system_owned': item.get('system_owned'),
            'version_count': item.get('version_count'),
            'instance_count': item.get('instance_count'),
            'active_instance_count': item.get('active_instance_count'),
            'versions': versions,
            'instances': instances,
            'observations': observations,
            'authority_boundary': 'Agent output is not execution authority. Project WorkOrders retain their existing approval, evidence, and completion gates.',
        }
        self.view.setPlainText(json.dumps(payload, ensure_ascii=False, indent=2, default=str))

    def _selected_version(self):
        return self._version_rows.get(str(self.version_select.currentData() or ''))

    def _update_version_actions(self, *_args):
        version = self._selected_version() if hasattr(self, '_version_rows') else None
        state = str((version or {}).get('state') or '')
        qualification = (version or {}).get('qualification') or {}
        qualified = (
            qualification.get('method') == 'server_governance_v1'
            and qualification.get('passed') is True
            and qualification.get('authority') is False
        )
        editable = state in {'candidate', 'experimental'}
        self.qualify_button.setEnabled(editable)
        self.state_button.setEnabled(editable)
        self.state_button.setText('Mark experimental' if state == 'candidate' else 'Return to candidate')
        self.stable_button.setEnabled(qualified and state not in {'stable', 'preferred'})
        self.preferred_button.setEnabled(qualified and state != 'preferred')
        if version:
            self.version_status.setText(
                f"State: {state}. Governance: {'passed' if qualified else 'not passed'}. "
                "Checks verify the safety envelope; they do not evaluate model quality or grant execution authority."
            )
        else:
            self.version_status.setText('This Agent has no version to manage.')

    def qualify_selected(self):
        version = self._selected_version()
        if not version:
            return
        try:
            qualification = self.service.qualify_version(str(version['id']), qualified_by='desktop-owner')
            self.version_status.setText(
                'Governance checks passed. Model quality was not evaluated; execution authority remains off.'
                if qualification.get('passed') else 'Governance checks did not pass.'
            )
            self.refresh()
        except Exception as exc:
            self.version_status.setText(f'Governance checks could not run ({type(exc).__name__}).')

    def create_candidate_version(self):
        versions = list(self._version_rows.values())
        if not versions:
            return
        dialog = CandidateVersionDialog(versions, self)
        if dialog.exec() != QDialog.DialogCode.Accepted:
            return
        parent_id, label, instructions = dialog.values()
        if not label or not instructions.strip():
            self.version_status.setText('Enter a version label and instructions before saving.')
            return
        try:
            created = self.service.create_version(
                self.template_id, version=label, parent_version_id=parent_id, instructions=instructions,
            )
            self.refresh()
            index = self.version_select.findData(created['id'])
            if index >= 0:
                self.version_select.setCurrentIndex(index)
            self.version_status.setText('Candidate created. It remains unqualified and has no execution authority.')
        except Exception as exc:
            self.version_status.setText(f'Candidate could not be created ({type(exc).__name__}): {exc}')

    def toggle_candidate_state(self):
        version = self._selected_version()
        if not version:
            return
        target = 'experimental' if version.get('state') == 'candidate' else 'candidate'
        try:
            self.service.promote_version(str(version['id']), state=target)
            self.refresh()
        except Exception as exc:
            self.version_status.setText(f'Agent version could not move to {target} ({type(exc).__name__}).')

    def promote_selected(self, target: str):
        version = self._selected_version()
        if not version:
            return
        if QMessageBox.question(
            self, f'Make version {target}',
            f"Promote version {version.get('version')} to {target}? This changes which version new instances may select. It does not grant execution authority.",
            QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No,
        ) != QMessageBox.StandardButton.Yes:
            return
        try:
            self.service.promote_version(str(version['id']), state=target)
            self.refresh()
        except Exception as exc:
            self.version_status.setText(f'Agent version could not be promoted ({type(exc).__name__}).')


class WorkforcePanel(QWidget):
    """Read-only desktop overview of governed Agent Workforce and Project teams."""

    def __init__(self, runtime: dict, parent=None):
        super().__init__(parent)
        self.runtime = runtime
        layout = QVBoxLayout(self)
        layout.setContentsMargins(18, 18, 18, 18)
        heading = QLabel('Agent Workforce')
        heading.setStyleSheet('font-size:28px;font-weight:650')
        layout.addWidget(heading)
        intro = QLabel('Inspect registered specialists and Project teams, add idle specialists, assign eligible WorkOrders, and pause or resume idle workers. Canonical WorkOrders, approvals, and completion evidence remain the execution authority.')
        intro.setObjectName('muted')
        intro.setWordWrap(True)
        layout.addWidget(intro)
        self.summary_labels = {}
        cards = QGridLayout()
        for index, key in enumerate(('total_agents', 'total_instances', 'active_instances', 'working_now', 'running_tasks', 'projects_using_agents')):
            card = QLabel()
            card.setObjectName('card')
            card.setAccessibleName(key.replace('_', ' ').title())
            self.summary_labels[key] = card
            cards.addWidget(card, index // 3, index % 3)
        layout.addLayout(cards)
        controls = QHBoxLayout()
        controls.addWidget(QLabel('Project team'))
        self.project_select = QComboBox()
        self.project_select.currentIndexChanged.connect(self.refresh_team)
        controls.addWidget(self.project_select, 1)
        self.add_team_button = QPushButton('Add specialists')
        self.add_team_button.clicked.connect(self.add_specialists)
        self.add_team_button.setEnabled(False)
        controls.addWidget(self.add_team_button)
        self.assign_button = QPushButton('Assign to WorkOrder')
        self.assign_button.clicked.connect(self.assign_to_work_order)
        self.assign_button.setEnabled(False)
        controls.addWidget(self.assign_button)
        self.pause_resume_button = QPushButton('Pause worker')
        self.pause_resume_button.clicked.connect(self.toggle_pause_resume)
        self.pause_resume_button.setEnabled(False)
        controls.addWidget(self.pause_resume_button)
        self.stop_worker_button = QPushButton('Stop worker')
        self.stop_worker_button.clicked.connect(self.stop_worker)
        self.stop_worker_button.setEnabled(False)
        controls.addWidget(self.stop_worker_button)
        refresh = QPushButton('Refresh workforce')
        refresh.clicked.connect(self.refresh)
        controls.addWidget(refresh)
        layout.addLayout(controls)
        self.team = QTableWidget(0, 5)
        self.team.setHorizontalHeaderLabels(['Worker', 'Role', 'State', 'Current WorkOrder', 'Manager'])
        self.team.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self.team.setSelectionBehavior(QTableWidget.SelectionBehavior.SelectRows)
        self.team.itemSelectionChanged.connect(self._update_assignment_enabled)
        self.team.verticalHeader().setVisible(False)
        layout.addWidget(self.team, 1)
        self.catalog = QTableWidget(0, 5)
        self.catalog.setHorizontalHeaderLabels(['Agent', 'Role', 'Versions', 'Instances', 'Details'])
        self.catalog.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self.catalog.verticalHeader().setVisible(False)
        layout.addWidget(QLabel('Registered agents'))
        layout.addWidget(self.catalog, 1)
        self.status = QLabel()
        self.status.setObjectName('muted')
        self.status.setWordWrap(True)
        layout.addWidget(self.status)
        self.refresh()

    def _service(self):
        service = self.runtime.get('agent_workforce')
        if service is None:
            raise RuntimeError('Agent Workforce is unavailable in this runtime')
        return service

    def refresh(self, *_args):
        try:
            service = self._service()
            summary = service.summary()
            for key, label in self.summary_labels.items():
                label.setText(f"<b>{key.replace('_', ' ').title()}</b><br>{summary.get(key, 0)}")
            agents = service.catalog()
            self.catalog.setRowCount(len(agents))
            for row, agent in enumerate(agents):
                values = (
                    str(agent.get('name') or 'Agent'), str(agent.get('role') or 'Specialist'),
                    str(agent.get('version_count') or 0), str(agent.get('instance_count') or 0), 'View details',
                )
                for column, value in enumerate(values):
                    self.catalog.setItem(row, column, QTableWidgetItem(value))
                button = QPushButton('View details')
                button.clicked.connect(lambda _checked=False, ident=str(agent.get('id') or ''): self.open_detail(ident))
                self.catalog.setCellWidget(row, 4, button)
            projects = self.runtime.get('base_project_store') or self.runtime.get('project_store')
            project_rows = projects.list() if projects is not None else []
            selected = self.project_select.currentData()
            self.project_select.blockSignals(True)
            self.project_select.clear()
            self.project_select.addItem('Select a project', '')
            for project in project_rows:
                self.project_select.addItem(str(project.get('name') or 'Project'), str(project.get('id') or ''))
            index = self.project_select.findData(selected)
            if index >= 0:
                self.project_select.setCurrentIndex(index)
            self.project_select.blockSignals(False)
            self.add_team_button.setEnabled(self.project_select.currentData() is not None and bool(self.project_select.currentData()))
            self.status.setText(f"{len(agents)} registered agent definitions · {summary.get('total_instances', 0)} saved instances · Project WorkOrders remain the execution authority")
            self.refresh_team()
        except Exception as exc:
            self.status.setText(f'Agent Workforce is unavailable ({type(exc).__name__}).')
            self.add_team_button.setEnabled(False)
            for label in self.summary_labels.values():
                label.setText('<b>Unavailable</b><br>—')
            self.catalog.setRowCount(0)
            self.team.setRowCount(0)
            self.assign_button.setEnabled(False)
            self.pause_resume_button.setEnabled(False)
            self.stop_worker_button.setEnabled(False)

    def refresh_team(self, *_args):
        service = self.runtime.get('agent_workforce')
        project_id = str(self.project_select.currentData() or '') if self.project_select.count() else ''
        if service is None or not project_id:
            self.team.setRowCount(0)
            self.add_team_button.setEnabled(False)
            self.assign_button.setEnabled(False)
            self.pause_resume_button.setEnabled(False)
            self.stop_worker_button.setEnabled(False)
            return
        self.add_team_button.setEnabled(True)
        try:
            members = service.project_team(project_id)
            catalog = {str(item.get('id')): item for item in service.catalog()}
            selected = self._selected_team_member()
            selected_id = selected.get('instance_id') if selected else None
            self.team.setRowCount(len(members))
            for row, member in enumerate(members):
                agent = catalog.get(str(member.get('template_id'))) or {}
                values = (
                    str(agent.get('name') or member.get('instance_id')),
                    str(member.get('role') or agent.get('role') or 'Specialist'),
                    str(member.get('state') or 'unknown'),
                    str(member.get('current_work_order_id') or '—'),
                    'Yes' if member.get('is_manager') else 'No',
                )
                for column, value in enumerate(values):
                    cell = QTableWidgetItem(value)
                    if column == 0:
                        cell.setData(Qt.ItemDataRole.UserRole, str(member.get('instance_id') or ''))
                    if column == 2:
                        cell.setData(Qt.ItemDataRole.UserRole, str(member.get('state') or ''))
                    if column == 1:
                        cell.setData(Qt.ItemDataRole.UserRole + 1, bool(member.get('is_manager')))
                    self.team.setItem(row, column, cell)
                if selected_id and str(member.get('instance_id') or '') == selected_id:
                    self.team.selectRow(row)
            self._update_assignment_enabled()
        except Exception as exc:
            self.team.setRowCount(0)
            self.add_team_button.setEnabled(False)
            self.assign_button.setEnabled(False)
            self.pause_resume_button.setEnabled(False)
            self.stop_worker_button.setEnabled(False)
            self.status.setText(f'Project team is unavailable ({type(exc).__name__}).')

    def _selected_team_member(self):
        row = self.team.currentRow()
        if row < 0:
            return None
        first = self.team.item(row, 0)
        state = self.team.item(row, 2)
        if first is None or state is None:
            return None
        role = self.team.item(row, 1)
        current_work = self.team.item(row, 3)
        return {"instance_id": str(first.data(Qt.ItemDataRole.UserRole) or ""),
                "name": first.text(), "state": str(state.data(Qt.ItemDataRole.UserRole) or state.text()),
                "is_manager": bool(role.data(Qt.ItemDataRole.UserRole + 1)) if role else False,
                "current_work_order_id": (current_work.text() if current_work and current_work.text() != '—' else None)}

    def _update_assignment_enabled(self):
        member = self._selected_team_member()
        service = self.runtime.get('agent_workforce')
        self.assign_button.setEnabled(bool(
            member and member['instance_id'] and member['state'] in {'idle', 'completed'}
            and service is not None and service.work_store is not None
            and self.project_select.currentData()
        ))
        can_pause_resume = bool(
            member and member['instance_id'] and not member['is_manager']
            and member['state'] in {'idle', 'paused'}
            and self.runtime.get('agent_workforce') is not None
        )
        self.pause_resume_button.setEnabled(can_pause_resume)
        self.pause_resume_button.setText('Resume worker' if member and member['state'] == 'paused' else 'Pause worker')
        stop_eligible = bool(
            member and member['instance_id'] and not member['is_manager']
            and member['state'] in {'idle', 'paused', 'completed', 'failed'}
            and not member['current_work_order_id']
            and self.runtime.get('agent_workforce') is not None
        )
        self.stop_worker_button.setEnabled(stop_eligible)

    def toggle_pause_resume(self):
        member = self._selected_team_member()
        if not member or member['is_manager'] or member['state'] not in {'idle', 'paused'}:
            self.status.setText('Only an idle or paused non-manager worker can be paused or resumed here.')
            return
        try:
            service = self._service()
            if member['state'] == 'idle':
                service.pause_instance(member['instance_id'])
                outcome = 'paused'
            else:
                service.resume_instance(member['instance_id'])
                outcome = 'resumed'
            project_id = str(self.project_select.currentData() or '')
            self.refresh()
            project_index = self.project_select.findData(project_id)
            if project_index >= 0:
                self.project_select.setCurrentIndex(project_index)
            for row in range(self.team.rowCount()):
                first = self.team.item(row, 0)
                if first and first.data(Qt.ItemDataRole.UserRole) == member['instance_id']:
                    self.team.selectRow(row)
                    break
            self.status.setText(f'Worker {outcome}. Any active canonical WorkOrder remains unchanged.')
        except Exception as exc:
            self.status.setText(f'Worker state could not be changed ({type(exc).__name__}). Active work remains under its canonical WorkOrder.')

    def stop_worker(self):
        member = self._selected_team_member()
        if (
            not member or member['is_manager']
            or member['state'] not in {'idle', 'paused', 'completed', 'failed'}
            or member['current_work_order_id']
        ):
            self.status.setText('Only an idle, paused, completed, or failed non-manager worker without active work can be stopped.')
            return
        answer = QMessageBox.question(
            self, 'Stop Agent worker',
            f"Stop {member['name']} for this Project? Its Project binding and history will remain; create a new instance to use this role again. Active WorkOrders are never stopped here.",
            QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No,
        )
        if answer != QMessageBox.StandardButton.Yes:
            return
        try:
            service = self._service()
            service.stop_instance(member['instance_id'])
            project_id = str(self.project_select.currentData() or '')
            self.refresh()
            project_index = self.project_select.findData(project_id)
            if project_index >= 0:
                self.project_select.setCurrentIndex(project_index)
            for row in range(self.team.rowCount()):
                first = self.team.item(row, 0)
                if first and first.data(Qt.ItemDataRole.UserRole) == member['instance_id']:
                    self.team.selectRow(row)
                    break
            self.status.setText('Worker stopped. Its Project binding and history remain; no WorkOrder was changed.')
        except Exception as exc:
            self.status.setText(f'Worker could not be stopped ({type(exc).__name__}). Active Work remains under its canonical WorkOrder.')

    def assign_to_work_order(self):
        member = self._selected_team_member()
        project_id = str(self.project_select.currentData() or '')
        if not member or not project_id or member['state'] not in {'idle', 'completed'}:
            self.status.setText('Select an idle or completed team member and Project first.')
            return
        try:
            service = self._service()
            work_orders = service.assignable_work_orders(member['instance_id'], project_id=project_id)
            if not work_orders:
                QMessageBox.information(
                    self, 'Assign to WorkOrder',
                    'There are no unassigned draft or queued WorkOrders in this Project that this specialist can take.',
                )
                return
            labels = [f"{order['title']} · {order['id'][:8]} · {order['status']}" for order in work_orders]
            choice, accepted = QInputDialog.getItem(self, 'Assign to WorkOrder', 'Select an unassigned Project WorkOrder', labels, 0, False)
            if not accepted:
                return
            order = work_orders[labels.index(choice)]
            answer = QMessageBox.question(
                self, 'Confirm WorkOrder assignment',
                f"Assign {member['name']} to “{order['title']}”? This records routing only. Vishnu’s existing WorkOrder execution, approval, evidence, and completion gates remain in force.",
                QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No,
            )
            if answer != QMessageBox.StandardButton.Yes:
                return
            service.assign(member['instance_id'], project_id=project_id, work_order_id=order['id'])
            self.refresh()
            index = self.project_select.findData(project_id)
            if index >= 0:
                self.project_select.setCurrentIndex(index)
            self.status.setText('WorkOrder assignment saved. Canonical Work execution and approval gates are unchanged.')
        except Exception as exc:
            self.status.setText(f'WorkOrder assignment could not be saved ({type(exc).__name__}). Check the Project and try again.')

    def add_specialists(self):
        project_id = str(self.project_select.currentData() or '')
        if not project_id:
            self.status.setText('Select a Project before adding specialists.')
            return
        try:
            service = self._service()
            project_store = self.runtime.get('base_project_store') or self.runtime.get('project_store')
            project = project_store.get(project_id) if project_store is not None else None
            if project is None:
                raise LookupError('The selected Project is no longer available.')
            dialog = TeamProvisionDialog(service, self)
            if dialog.exec() != QDialog.DialogCode.Accepted:
                return
            requirements = dialog.requirements()
            if not requirements:
                self.status.setText('Choose at least one specialist to add.')
                return
            names = [row.get('name') or row.get('slug') for row in service.catalog() if row.get('slug') in requirements]
            summary = ', '.join(f"{name} × {requirements[slug]}" for name, slug in zip(names, requirements))
            answer = QMessageBox.question(
                self, 'Add Project specialists',
                f"Add {summary} to {project.get('name') or 'this Project'}? This creates idle specialist instances and does not start or execute work.",
                QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No,
            )
            if answer != QMessageBox.StandardButton.Yes:
                return
            result = service.create_team(project_id, requirements)
            self.refresh()
            index = self.project_select.findData(project_id)
            if index >= 0:
                self.project_select.setCurrentIndex(index)
            self.status.setText(f"Project team updated: {len(result.get('members') or [])} members. No WorkOrder was started.")
        except Exception as exc:
            self.status.setText(f'Project team could not be updated ({type(exc).__name__}). Check the Project and try again.')

    def open_detail(self, template_id: str):
        try:
            WorkforceDetailDialog(self._service(), template_id, self).exec()
        except Exception as exc:
            QMessageBox.warning(self, 'Agent details', f'Could not load agent details ({type(exc).__name__}).')
