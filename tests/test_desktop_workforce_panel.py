import os
from types import SimpleNamespace

os.environ.setdefault('QT_QPA_PLATFORM', 'offscreen')

from PyQt6.QtCore import Qt
from PyQt6.QtWidgets import QApplication, QDialog, QMessageBox

from future_intelligence.agent_workforce.service import AgentWorkforceService
from future_intelligence.agent_workforce.store import AgentWorkforceStore
from future_intelligence.work_orchestration.models import WorkOrderStatus
from projects.store import ProjectStore
from ui.canonical_main_window import CanonicalMainWindow
from ui.main_window import MainWindow
from ui.workforce_panel import TeamProvisionDialog, CandidateVersionDialog, WorkforcePanel, WorkforceDetailDialog


def test_desktop_workforce_panel_projects_canonical_agents_and_team(tmp_path):
    app = QApplication.instance() or QApplication([])
    workforce = AgentWorkforceService(AgentWorkforceStore(tmp_path / 'agents.sqlite3'))
    projects = ProjectStore(tmp_path / 'projects.sqlite3')
    project = projects.create(name='Release plan')
    workforce.create_team(project['id'], {'research': 1})
    runtime = {'agent_workforce': workforce, 'base_project_store': projects}

    panel = WorkforcePanel(runtime)
    assert panel.catalog.rowCount() >= 12
    assert panel.summary_labels['total_agents'].text().endswith('12')
    assert panel.project_select.findData(project['id']) >= 0
    panel.project_select.setCurrentIndex(panel.project_select.findData(project['id']))
    assert panel.team.rowCount() == 2  # Project Manager plus Research Agent
    names = {panel.team.item(row, 1).text() for row in range(panel.team.rowCount())}
    assert names == {'project_manager', 'research'}

    template = workforce.catalog()[0]
    detail = WorkforceDetailDialog(workforce, template['id'])
    assert template['name'] in detail.heading.text()
    assert 'execution authority' in detail.view.toPlainText().lower()
    assert 'instructions' not in detail.view.toPlainText().lower()

    assert 'Agent Workforce' in CanonicalMainWindow.NAV
    page = MainWindow._build_page(type('Owner', (), {'runtime': runtime})(), 'Agent Workforce')
    assert isinstance(page, WorkforcePanel)
    detail.close()
    page.close()
    panel.close()
    app.processEvents()


def test_desktop_workforce_add_specialists_button_creates_idle_project_team_only(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    workforce = AgentWorkforceService(AgentWorkforceStore(tmp_path / 'agents.sqlite3'))
    projects = ProjectStore(tmp_path / 'projects.sqlite3')
    project = projects.create(name='Research plan')
    panel = WorkforcePanel({'agent_workforce': workforce, 'base_project_store': projects})
    panel.project_select.setCurrentIndex(panel.project_select.findData(project['id']))
    assert panel.add_team_button.isEnabled()

    def accept_research(dialog):
        assert 'research' in dialog.counts
        dialog.counts['research'].setValue(1)
        return QDialog.DialogCode.Accepted

    monkeypatch.setattr(TeamProvisionDialog, 'exec', accept_research)
    monkeypatch.setattr(QMessageBox, 'question', lambda *_args, **_kwargs: QMessageBox.StandardButton.Yes)
    panel.add_team_button.click()

    members = workforce.project_team(project['id'])
    assert len(members) == 2  # Project Manager plus one Research specialist.
    assert {member['role'] for member in members} == {'project_manager', 'research'}
    assert panel.team.rowCount() == 2
    assert 'No WorkOrder was started' in panel.status.text()
    assert all(member['state'] == 'idle' for member in members)
    monkeypatch.setattr(QMessageBox, 'question', lambda *_args, **_kwargs: QMessageBox.StandardButton.No)
    panel.add_team_button.click()
    assert len(workforce.project_team(project['id'])) == 2, 'declining the confirmation must not change the team'
    panel.close()
    app.processEvents()


def test_desktop_workforce_pause_resume_buttons_only_change_idle_registry_state(tmp_path):
    app = QApplication.instance() or QApplication([])
    workforce = AgentWorkforceService(AgentWorkforceStore(tmp_path / 'agents.sqlite3'))
    projects = ProjectStore(tmp_path / 'projects.sqlite3')
    project = projects.create(name='Worker state')
    workforce.create_team(project['id'], {'research': 1})
    panel = WorkforcePanel({'agent_workforce': workforce, 'base_project_store': projects})
    panel.project_select.setCurrentIndex(panel.project_select.findData(project['id']))

    research_row = next(row for row in range(panel.team.rowCount()) if panel.team.item(row, 1).text() == 'research')
    panel.team.selectRow(research_row)
    assert panel.pause_resume_button.isEnabled()
    assert panel.pause_resume_button.text() == 'Pause worker'
    panel.pause_resume_button.click()
    member_id = panel.team.item(research_row, 0).data(Qt.ItemDataRole.UserRole)
    assert workforce.store.get_instance(member_id)['state'] == 'paused'
    assert panel.pause_resume_button.text() == 'Resume worker'
    panel.pause_resume_button.click()
    assert workforce.store.get_instance(member_id)['state'] == 'idle'
    assert panel.pause_resume_button.text() == 'Pause worker'

    manager_row = next(row for row in range(panel.team.rowCount()) if panel.team.item(row, 1).text() == 'project_manager')
    panel.team.selectRow(manager_row)
    assert not panel.pause_resume_button.isEnabled(), 'the Project Manager anchor stays protected in this UI'
    panel.close()
    app.processEvents()


def test_desktop_workforce_stop_button_confirms_and_preserves_project_history(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    workforce = AgentWorkforceService(AgentWorkforceStore(tmp_path / 'agents.sqlite3'))
    projects = ProjectStore(tmp_path / 'projects.sqlite3')
    project = projects.create(name='Stop worker')
    workforce.create_team(project['id'], {'research': 1})
    panel = WorkforcePanel({'agent_workforce': workforce, 'base_project_store': projects})
    panel.project_select.setCurrentIndex(panel.project_select.findData(project['id']))
    research_row = next(row for row in range(panel.team.rowCount()) if panel.team.item(row, 1).text() == 'research')
    panel.team.selectRow(research_row)
    member_id = panel.team.item(research_row, 0).data(Qt.ItemDataRole.UserRole)
    original = workforce.store.get_instance(member_id)
    assert panel.stop_worker_button.isEnabled()

    monkeypatch.setattr(QMessageBox, 'question', lambda *_args, **_kwargs: QMessageBox.StandardButton.No)
    panel.stop_worker_button.click()
    assert workforce.store.get_instance(member_id)['state'] == 'idle'
    monkeypatch.setattr(QMessageBox, 'question', lambda *_args, **_kwargs: QMessageBox.StandardButton.Yes)
    panel.stop_worker_button.click()
    stopped = workforce.store.get_instance(member_id)
    assert stopped['state'] == 'stopped'
    assert stopped['project_id'] == original['project_id'] == project['id']
    assert stopped['version_id'] == original['version_id']
    assert not panel.stop_worker_button.isEnabled()
    assert 'history remain' in panel.status.text().lower()
    panel.close()
    app.processEvents()


def test_desktop_workforce_version_governance_and_preferred_promotion(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    workforce = AgentWorkforceService(AgentWorkforceStore(tmp_path / 'agents.sqlite3'))
    created = workforce.create_custom_agent(
        name='Local Research Helper', role='Research specialist',
        description='Summarizes project sources.',
        instructions='Use only the assigned Project and cite its source material.',
    )
    version = created['version']
    dialog = WorkforceDetailDialog(workforce, created['template']['id'])
    assert dialog.version_select.currentData() == version['id']
    assert dialog.qualify_button.isEnabled()

    dialog.state_button.click()
    assert workforce.store.get_version(version['id'])['state'] == 'experimental'
    assert dialog.state_button.text() == 'Return to candidate'
    dialog.state_button.click()
    dialog.qualify_button.click()
    qualified = workforce.store.get_version(version['id'])
    assert qualified['qualification']['passed'] is True
    assert qualified['qualification']['authority'] is False
    assert dialog.preferred_button.isEnabled()
    assert 'do not evaluate model quality' in dialog.version_status.text().lower()

    monkeypatch.setattr(QMessageBox, 'question', lambda *_args, **_kwargs: QMessageBox.StandardButton.No)
    dialog.preferred_button.click()
    assert workforce.store.get_version(version['id'])['state'] == 'candidate'
    monkeypatch.setattr(QMessageBox, 'question', lambda *_args, **_kwargs: QMessageBox.StandardButton.Yes)
    dialog.preferred_button.click()
    preferred = workforce.store.get_version(version['id'])
    assert preferred['state'] == 'preferred'
    assert preferred['qualification']['authority'] is False
    assert not dialog.qualify_button.isEnabled()
    assert 'instructions' not in dialog.view.toPlainText().lower()
    dialog.close()
    app.processEvents()


def test_desktop_workforce_creates_immutable_candidate_from_selected_version(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    workforce = AgentWorkforceService(AgentWorkforceStore(tmp_path / 'agents.sqlite3'))
    created = workforce.create_custom_agent(
        name='Versioned Helper', role='Research specialist', description='Researches project sources.',
        instructions='Use project sources and cite them.',
    )
    original = created['version']
    original_snapshot = dict(original)
    dialog = WorkforceDetailDialog(workforce, created['template']['id'])

    def accept_candidate(candidate_dialog):
        assert isinstance(candidate_dialog, CandidateVersionDialog)
        assert candidate_dialog.parent_select.currentData() == original['id']
        candidate_dialog.version_edit.setText('1.1')
        candidate_dialog.instructions_edit.setPlainText('Compare source evidence and cite each claim.')
        return QDialog.DialogCode.Accepted

    monkeypatch.setattr(CandidateVersionDialog, 'exec', accept_candidate)
    dialog.new_version_button.click()
    candidate_id = dialog.version_select.currentData()
    candidate = workforce.store.get_version(candidate_id)
    assert candidate['id'] != original['id']
    assert candidate['version'] == '1.1'
    assert candidate['parent_version_id'] == original['id']
    assert candidate['instructions'] == 'Compare source evidence and cite each claim.'
    assert candidate['capabilities'] == original['capabilities']
    assert candidate['tools'] == original['tools']
    assert candidate['skill_package_ids'] == original['skill_package_ids']
    assert candidate['memory_policy'] == original['memory_policy'] == 'project_only'
    assert candidate['model_policy'] == original['model_policy']
    assert candidate['state'] == 'candidate'
    assert candidate['qualification']['requires_qualification'] is True
    assert candidate['qualification']['authority'] is False
    assert workforce.store.get_version(original['id']) == original_snapshot
    assert 'unqualified' in dialog.version_status.text().lower()
    dialog.close()
    app.processEvents()


def test_desktop_workforce_assigns_only_unassigned_same_project_work_with_confirmation(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    project_store = ProjectStore(tmp_path / 'projects.sqlite3')
    project = project_store.create(name='Work assignment')
    other_project = project_store.create(name='Other project')

    def order(work_id, project_id, title, worker_type='unmapped'):
        return SimpleNamespace(
            id=work_id, project_id=project_id, title=title, worker_type=worker_type,
            status=WorkOrderStatus.QUEUED, dependencies=(), allowed_capabilities=(),
        )

    existing = order('work-existing', project['id'], 'Already assigned')
    eligible = order('work-eligible', project['id'], 'Unmapped owner-reviewed work')
    wrong_project = order('work-other', other_project['id'], 'Other project work')
    wrong_specialist = order('work-coding', project['id'], 'Coding specialist work', 'coding')

    class WorkStore:
        orders = [existing, eligible, wrong_project, wrong_specialist]

        def latest_project_plan_record(self, project_id):
            return {'plan': SimpleNamespace(work_orders=self.orders)}

        def get_order(self, work_order_id):
            return next((item for item in self.orders if item.id == work_order_id), None)

    work_store = WorkStore()
    workforce = AgentWorkforceService(AgentWorkforceStore(tmp_path / 'agents.sqlite3'), work_store=work_store)
    workforce.create_team(project['id'], {'research': 2})
    members = workforce.project_team(project['id'])
    assigned_member = next(row for row in members if row['role'] == 'research')
    workforce.assign(assigned_member['instance_id'], project_id=project['id'], work_order_id='work-existing')

    panel = WorkforcePanel({'agent_workforce': workforce, 'base_project_store': project_store})
    panel.project_select.setCurrentIndex(panel.project_select.findData(project['id']))
    research_row = next(row for row in range(panel.team.rowCount()) if panel.team.item(row, 1).text() == 'research'
                        and panel.team.item(row, 0).data(Qt.ItemDataRole.UserRole) != assigned_member['instance_id'])
    panel.team.selectRow(research_row)
    assert panel.assign_button.isEnabled()
    choices = []
    monkeypatch.setattr(
        'ui.workforce_panel.QInputDialog.getItem',
        lambda _self, _title, _prompt, items, *_args, **_kwargs: (choices.extend(items) or items[0], True),
    )
    monkeypatch.setattr(QMessageBox, 'question', lambda *_args, **_kwargs: QMessageBox.StandardButton.No)
    panel.assign_button.click()
    assert workforce._assignment_for_work_order('work-eligible') is None
    choices.clear()
    monkeypatch.setattr(QMessageBox, 'question', lambda *_args, **_kwargs: QMessageBox.StandardButton.Yes)
    panel.assign_button.click()

    assert len(choices) == 1
    assert 'Unmapped owner-reviewed work' in choices[0]
    assignment = workforce._assignment_for_work_order('work-eligible')
    assert assignment is not None
    assert assignment['project_id'] == project['id']
    assert assignment['instance_id'] != assigned_member['instance_id']
    assert not panel.pause_resume_button.isEnabled(), 'workers assigned to active WorkOrders cannot be paused from this table'
    assert not panel.stop_worker_button.isEnabled(), 'workers assigned to active WorkOrders cannot be stopped from this table'
    assert eligible.status == WorkOrderStatus.QUEUED
    assert 'execution and approval gates are unchanged' in panel.status.text().lower()
    panel.close()
    app.processEvents()
