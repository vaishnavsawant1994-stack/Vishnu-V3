from __future__ import annotations

import pytest
from types import SimpleNamespace

pytest.importorskip('PyQt6')
from PyQt6.QtWidgets import QApplication, QDialog, QDialogButtonBox, QLabel, QLineEdit, QMessageBox, QPlainTextEdit

from automation.engine import AutomationEngine
from ui.automation_panel import AutomationPanel
from ui.main_window import MainWindow


@pytest.fixture(scope='module')
def app():
    return QApplication.instance() or QApplication([])


class WorkflowEngine:
    def __init__(self):
        self.last_update = None
        self.rows = [{
            'id': 'wf-1', 'title': 'Morning review', 'enabled': True, 'paused': False,
            'archived_at': None, 'archived_enabled': None, 'archived_paused': None,
            'trigger': {'type': 'schedule', 'repeat': 'weekdays', 'password': 'hidden'},
            'steps': [{'kind': 'prompt', 'prompt': 'Review approved sources', 'api_key': 'hidden'}],
            'next_run_at': '2026-11-19T09:00:00Z', 'last_run_at': '2026-11-18T09:00:00Z',
            'interval_seconds': None, 'policy': {'approval_threshold': 'consequential'},
        }, {
            'id': 'wf-2', 'title': 'Weekly archive', 'enabled': False, 'paused': True,
            'archived_at': None, 'archived_enabled': None, 'archived_paused': None,
            'trigger': {'type': 'manual'}, 'steps': [{'kind': 'emit', 'event': 'archive'}],
            'next_run_at': None, 'last_run_at': None, 'interval_seconds': None, 'policy': {},
        }]

    def workflows(self, *, include_archived=False):
        return [row for row in self.rows if include_archived or not row['archived_at']]

    def archive_workflow(self, workflow_id):
        row = next(row for row in self.rows if row['id'] == workflow_id)
        if row['archived_at']:
            return row
        row['archived_enabled'], row['archived_paused'] = row['enabled'], row['paused']
        row['enabled'], row['paused'], row['archived_at'] = False, True, 'archived'
        return row

    def restore_workflow(self, workflow_id):
        row = next(row for row in self.rows if row['id'] == workflow_id)
        row['enabled'], row['paused'] = row['archived_enabled'], row['archived_paused']
        row['archived_enabled'], row['archived_paused'], row['archived_at'] = None, None, None
        return row

    def pause_workflow(self, workflow_id, paused=True):
        row = next(row for row in self.rows if row['id'] == workflow_id)
        row['paused'] = paused
        return {'workflow_id': workflow_id, 'paused': paused}

    def enable_workflow(self, workflow_id, enabled=True):
        row = next(row for row in self.rows if row['id'] == workflow_id)
        row['enabled'] = enabled
        return {'workflow_id': workflow_id, 'enabled': enabled}

    def runs(self, workflow_id=None, limit=100):
        return [{
            'id': 'run-1', 'workflow_id': workflow_id, 'owner_id': 'owner', 'device_id': None,
            'status': 'completed', 'current_step': 1, 'pending_approval_id': None,
            'started_at': '2026-11-18T09:00:00Z', 'updated_at': '2026-11-18T09:00:01Z',
            'completed_at': '2026-11-18T09:00:01Z', 'error': None,
            'result_json': '{"summary":"done","access_token":"hidden"}', 'budget': {},
        }]

    def workflow(self, workflow_id):
        row = next(row for row in self.rows if row['id'] == workflow_id)
        return {**row, 'policy': {'approval_threshold': 'consequential', 'max_steps': 50}}

    def update_workflow(self, workflow_id, *, title, trigger, steps, next_run_at=None, interval_seconds=None):
        row = next(row for row in self.rows if row['id'] == workflow_id)
        policy = trigger.pop('policy', {})
        self.last_update = {
            'workflow_id': workflow_id, 'title': title, 'trigger': trigger, 'steps': steps,
            'policy': policy, 'next_run_at': next_run_at, 'interval_seconds': interval_seconds,
        }
        row.update(title=title, trigger=trigger, steps=steps)
        return row

    def workflow_has_active_runs(self, workflow_id):
        return any(
            row.get('workflow_id') == workflow_id
            and row.get('status') not in {'completed', 'failed', 'cancelled', 'interrupted', 'budget_exceeded'}
            for row in self.runs(workflow_id=workflow_id)
        )

    def run_binding(self, _run_id):
        return {'session_id': None}


def test_desktop_automation_panel_lists_filters_and_shows_safe_detail_and_history(app):
    panel = AutomationPanel({'automations': WorkflowEngine()})
    assert panel.summary.text() == '1 active · 2 workflows · 0 archived'
    assert panel.workflow_list.count() == 2
    assert panel.detail_title.text() == 'Morning review'
    assert panel.runs_table.rowCount() == 1
    detail = panel.detail.toPlainText()
    assert 'prompt' in detail
    assert 'Review approved sources' not in detail
    assert 'hidden' not in detail
    assert panel.runs_table.item(0, 4).text().find('hidden') == -1

    panel.search.setText('Weekly')
    assert panel.workflow_list.count() == 1
    assert panel.detail_title.text() == 'Weekly archive'
    assert panel.runs_table.rowCount() == 1


def test_automations_is_reachable_from_main_desktop_navigation(app):
    assert 'Automations' in MainWindow.NAV
    page = MainWindow._build_page(SimpleNamespace(runtime={'automations': WorkflowEngine()}), 'Automations')
    assert isinstance(page, AutomationPanel)


def test_desktop_automation_panel_pauses_resumes_enables_and_disables_with_confirmation(app, monkeypatch):
    engine = WorkflowEngine()
    panel = AutomationPanel({'automations': engine})
    answers = []

    def confirm(*args):
        answers.append(args[2])
        return QMessageBox.StandardButton.Yes

    monkeypatch.setattr(QMessageBox, 'question', confirm)
    assert panel.pause_button.text() == 'Pause workflow'
    panel.pause_button.click()
    assert engine.rows[0]['paused'] is True
    assert panel.pause_button.text() == 'Resume workflow'
    panel.pause_button.click()
    assert engine.rows[0]['paused'] is False
    panel.enable_button.click()
    assert engine.rows[0]['enabled'] is False
    assert panel.enable_button.text() == 'Enable workflow'
    panel.enable_button.click()
    assert engine.rows[0]['enabled'] is True
    assert len(answers) == 2
    assert any('saved policy' in str(message) for message in answers)
    panel.close()
    app.processEvents()


def test_desktop_automation_panel_archives_and_restores_without_losing_saved_state(app, monkeypatch):
    engine = WorkflowEngine()
    panel = AutomationPanel({'automations': engine})
    answers = []

    def confirm(*args):
        answers.append(args[2])
        return QMessageBox.StandardButton.Yes

    monkeypatch.setattr(QMessageBox, 'question', confirm)
    assert panel.archive_button.text() == 'Archive workflow'
    panel.archive_button.click()
    assert engine.rows[0]['archived_at'] == 'archived'
    assert engine.rows[0]['enabled'] is False
    assert engine.rows[0]['paused'] is True
    assert panel.workflow_list.count() == 1

    panel.show_archived.setChecked(True)
    panel.search.setText('Morning review')
    assert panel.workflow_list.count() == 1
    assert 'Archived' in panel.workflow_list.item(0).text()
    assert panel.pause_button.isEnabled() is False
    assert panel.enable_button.isEnabled() is False
    assert panel.archive_button.text() == 'Restore workflow'
    panel.archive_button.click()
    assert engine.rows[0]['archived_at'] is None
    assert engine.rows[0]['enabled'] is True
    assert engine.rows[0]['paused'] is False
    assert len(answers) == 2
    assert 'future triggers may run' in answers[1]
    panel.close()
    app.processEvents()


def test_desktop_automation_run_details_show_full_redacted_projection(app, monkeypatch):
    panel = AutomationPanel({'automations': WorkflowEngine()})
    captured = []
    monkeypatch.setattr(
        QMessageBox, 'information',
        lambda *args: captured.append(args),
    )

    assert panel.run_detail_button.isEnabled()
    panel.run_detail_button.click()

    assert len(captured) == 1
    assert 'run-1' in captured[0][1]
    assert 'completed' in captured[0][2]
    assert '[redacted]' in captured[0][2]
    assert 'hidden' not in captured[0][2]
    panel.close()
    app.processEvents()


def test_desktop_automation_editor_updates_canonical_definition(app, monkeypatch):
    engine = WorkflowEngine()
    engine.rows[0]['paused'] = True
    panel = AutomationPanel({'automations': engine})
    assert panel.edit_button.isEnabled()

    def accept_editor(dialog):
        dialog.findChild(QLineEdit, 'workflowName').setText('Edited morning review')
        trigger = dialog.findChild(QPlainTextEdit, 'workflowTriggerJson')
        trigger.setPlainText('{')
        buttons = dialog.findChild(QDialogButtonBox)
        buttons.button(QDialogButtonBox.StandardButton.Save).click()
        assert 'Expecting' in dialog.findChild(QLabel, 'workflowEditError').text()
        assert dialog.result() == 0
        trigger.setPlainText('{"type":"manual"}')
        dialog.findChild(QPlainTextEdit, 'workflowStepsJson').setPlainText('[{"kind":"prompt","prompt":"Updated approved instructions"}]')
        dialog.findChild(QPlainTextEdit, 'workflowPolicyJson').setPlainText('{"approval_threshold":"consequential","max_steps":12}')
        buttons.button(QDialogButtonBox.StandardButton.Save).click()
        return dialog.result()

    monkeypatch.setattr(QDialog, 'exec', accept_editor)
    panel.edit_button.click()

    assert engine.last_update == {
        'workflow_id': 'wf-1', 'title': 'Edited morning review',
        'trigger': {'type': 'manual'},
        'steps': [{'kind': 'prompt', 'prompt': 'Updated approved instructions'}],
        'policy': {'approval_threshold': 'consequential', 'max_steps': 12},
        'next_run_at': None, 'interval_seconds': None,
    }
    assert panel.detail_title.text() == 'Edited morning review'
    assert panel.status.text() == 'Workflow definition saved and validated.'
    panel.close()
    app.processEvents()


def test_desktop_automation_editor_is_gated_when_run_is_active(app):
    engine = WorkflowEngine()
    engine.rows[0]['paused'] = True
    engine.runs = lambda workflow_id=None, limit=100: [{
        'id': 'run-active', 'workflow_id': workflow_id, 'owner_id': 'owner', 'device_id': None,
        'status': 'waiting_approval', 'current_step': 1, 'pending_approval_id': 'approval-1',
        'started_at': '2026-11-20T09:00:00Z', 'updated_at': '2026-11-20T09:00:01Z',
        'completed_at': None, 'error': None, 'result_json': None, 'budget': {},
    }]
    panel = AutomationPanel({'automations': engine})
    assert not panel.edit_button.isEnabled()
    assert 'active runs' in panel.edit_button.toolTip()
    panel.close()
    app.processEvents()


def test_desktop_workflow_editor_persists_through_real_automation_engine(app, monkeypatch, tmp_path):
    engine = AutomationEngine(tmp_path / 'desktop-workflow-editor.sqlite3')
    workflow_id = engine.create_workflow(
        'Paused workflow', {'type': 'manual'},
        [{'kind': 'set', 'key': 'phase', 'value': 'old'}],
    )
    engine.pause_workflow(workflow_id, paused=True)
    panel = AutomationPanel({'automations': engine})
    assert panel.edit_button.isEnabled()

    def accept_editor(dialog):
        dialog.findChild(QLineEdit, 'workflowName').setText('Updated in Desktop')
        dialog.findChild(QPlainTextEdit, 'workflowTriggerJson').setPlainText('{"type":"manual"}')
        dialog.findChild(QPlainTextEdit, 'workflowStepsJson').setPlainText('[{"kind":"set","key":"phase","value":"new"}]')
        dialog.findChild(QPlainTextEdit, 'workflowPolicyJson').setPlainText('{"approval_threshold":"read_only","max_steps":8}')
        dialog.findChild(QDialogButtonBox).button(QDialogButtonBox.StandardButton.Save).click()
        return dialog.result()

    monkeypatch.setattr(QDialog, 'exec', accept_editor)
    panel.edit_button.click()

    saved = engine.workflow(workflow_id)
    assert saved['title'] == 'Updated in Desktop'
    assert saved['steps'][0]['value'] == 'new'
    assert saved['policy']['approval_threshold'] == 'read_only'
    assert saved['policy']['max_steps'] == 8
    assert panel.status.text() == 'Workflow definition saved and validated.'
    panel.close()
    engine.stop()
    app.processEvents()


def test_desktop_creates_validated_workflow_as_disabled_draft(app, monkeypatch, tmp_path):
    engine = AutomationEngine(tmp_path / 'desktop-workflow-create.sqlite3')
    panel = AutomationPanel({'automations': engine})
    assert panel.create_button.isEnabled()

    def accept_creation(dialog):
        dialog.findChild(QLineEdit, 'newWorkflowName').setText('Desktop draft')
        dialog.findChild(QPlainTextEdit, 'newWorkflowTriggerJson').setPlainText('{"type":"schedule","repeat":"once"}')
        dialog.findChild(QPlainTextEdit, 'newWorkflowStepsJson').setPlainText('[{"kind":"set","key":"reviewed","value":true}]')
        dialog.findChild(QPlainTextEdit, 'newWorkflowPolicyJson').setPlainText('{"approval_threshold":"consequential","max_steps":8}')
        for field in dialog.findChildren(QLineEdit):
            if field.accessibleName() == 'First scheduled run time':
                field.setText('2999-01-01T00:00:00+00:00')
        dialog.findChild(QDialogButtonBox).button(QDialogButtonBox.StandardButton.Save).click()
        return dialog.result()

    monkeypatch.setattr(QDialog, 'exec', accept_creation)
    panel.create_button.click()

    created = next(row for row in engine.workflows() if row['title'] == 'Desktop draft')
    assert created['enabled'] == 0
    assert created['trigger']['type'] == 'schedule'
    assert created['next_run_at'] == '2999-01-01T00:00:00+00:00'
    assert panel.detail_title.text() == 'Desktop draft'
    assert panel.status.text() == 'Disabled workflow draft created. Review its definition before enabling future triggers.'
    engine.stop()
    panel.close()
    app.processEvents()
