import json
import sqlite3
import pytest

from automation.engine import AutomationEngine

def test_create_and_list_automation(tmp_path):
    a=AutomationEngine(tmp_path/"a.sqlite3")
    i=a.create("One","hello","2999-01-01T00:00:00+00:00")
    rows=a.list()
    assert rows[0]["id"]==i and rows[0]["enabled"]==1


def test_workflow_can_be_created_as_a_disabled_draft_without_changing_default(tmp_path):
    engine = AutomationEngine(tmp_path / 'workflow-draft.sqlite3')
    draft_id = engine.create_workflow(
        'Draft', {'type': 'schedule', 'repeat': 'once'},
        [{'kind': 'set', 'key': 'reviewed', 'value': True}],
        next_run_at='2999-01-01T00:00:00+00:00', enabled=False,
    )
    default_id = engine.create_workflow(
        'Existing default', {'type': 'manual'},
        [{'kind': 'set', 'key': 'reviewed', 'value': True}],
    )
    assert engine.workflow(draft_id)['enabled'] == 0
    assert engine.workflow(default_id)['enabled'] == 1
    with pytest.raises(RuntimeError, match='disabled'):
        engine.run_workflow(draft_id)
    with pytest.raises(ValueError, match='boolean'):
        engine.create_workflow(
            'Invalid enabled flag', {'type': 'manual'},
            [{'kind': 'set', 'key': 'reviewed', 'value': True}], enabled=1,
        )
    engine.stop()


class _SecretFailingExecutor:
    def chat(self, prompt, **kwargs):
        raise RuntimeError(
            "provider failed Authorization: Bearer automation-secret-123456 "
            "api_key=automation-api-secret-234567 "
            "https://provider.invalid/?access_token=automation-access-secret-345678"
        )


def test_automation_failure_persistence_redacts_provider_credentials(tmp_path):
    engine=AutomationEngine(tmp_path/"a.sqlite3",executor=_SecretFailingExecutor())
    automation_id=engine.create("Secret failure","hello","2999-01-01T00:00:00+00:00")
    row=engine.list()[0]
    engine._run_one(row)
    stored=engine.list()[0]
    rendered=str(stored)
    assert "automation-secret-123456" not in rendered
    assert "automation-api-secret-234567" not in rendered
    assert "automation-access-secret-345678" not in rendered


def test_automation_failure_persistence_preserves_nonsecret_error_text(tmp_path):
    class Executor:
        def chat(self, prompt, **kwargs):
            raise RuntimeError("public request 550e8400-e29b-41d4-a716-446655440000 failed")
    engine=AutomationEngine(tmp_path/"a.sqlite3",executor=Executor())
    engine.create("Failure","hello","2999-01-01T00:00:00+00:00")
    engine._run_one(engine.list()[0])
    assert "550e8400-e29b-41d4-a716-446655440000" in str(engine.list()[0])


def test_workflow_archive_schema_migration_preserves_existing_workflows(tmp_path):
    path = tmp_path / 'legacy-automation.sqlite3'
    with sqlite3.connect(path) as con:
        con.execute('''CREATE TABLE workflows(
            id TEXT PRIMARY KEY,title TEXT NOT NULL,trigger_json TEXT NOT NULL,steps_json TEXT NOT NULL,
            enabled INTEGER NOT NULL DEFAULT 1,paused INTEGER NOT NULL DEFAULT 0,next_run_at TEXT,
            interval_seconds INTEGER,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,last_run_at TEXT)''')
        con.execute(
            'INSERT INTO workflows(id,title,trigger_json,steps_json,enabled,paused,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)',
            ('legacy-workflow', 'Legacy workflow', json.dumps({'type':'manual'}), json.dumps([{'kind':'prompt','prompt':'keep me'}]), 1, 0, '2026-01-01T00:00:00+00:00', '2026-01-01T00:00:00+00:00'),
        )

    engine = AutomationEngine(path)
    migrated = engine.workflow('legacy-workflow')
    assert migrated['title'] == 'Legacy workflow'
    assert migrated['steps'][0]['prompt'] == 'keep me'
    assert migrated['enabled'] == 1
    assert migrated['paused'] == 0
    assert migrated['archived_at'] is None
    assert [row['id'] for row in engine.workflows()] == ['legacy-workflow']
    archived = engine.archive_workflow('legacy-workflow')
    assert archived['archived_at']
    restored = engine.restore_workflow('legacy-workflow')
    assert restored['enabled'] == 1
    assert restored['paused'] == 0
    assert restored['archived_at'] is None
    engine.stop()


def test_archived_due_workflow_is_not_scheduled(tmp_path):
    engine = AutomationEngine(tmp_path / 'scheduled-workflow.sqlite3')
    workflow_id = engine.create_workflow(
        'Archived schedule',
        {'type':'schedule', 'repeat':'once'},
        [{'kind':'prompt','prompt':'Do not run this archived workflow.'}],
        next_run_at='2000-01-01T00:00:00+00:00',
        interval_seconds=60,
    )
    engine.archive_workflow(workflow_id)
    engine._run_due_workflows()
    assert engine.runs(workflow_id=workflow_id) == []
    engine.stop()


def test_workflow_has_active_runs_checks_all_rows_without_expiring_or_loading_runs(tmp_path):
    engine = AutomationEngine(tmp_path / 'active-runs.sqlite3')
    workflow_id = engine.create_workflow('Review', {'type': 'manual'}, [{'kind': 'set', 'key': 'x', 'value': 1}])
    assert engine.workflow_has_active_runs(workflow_id) is False
    with engine._con() as con:
        con.execute(
            "INSERT INTO workflow_runs(id,workflow_id,status,started_at,updated_at) VALUES(?,?,?,?,?)",
            ('active-old-run', workflow_id, 'recovery_required', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
        )
        for index in range(120):
            con.execute(
                "INSERT INTO workflow_runs(id,workflow_id,status,started_at,updated_at) VALUES(?,?,?,?,?)",
                (f'finished-{index}', workflow_id, 'completed', f'2026-11-{(index % 28) + 1:02d}T00:00:00Z', '2026-11-20T00:00:00Z'),
            )
    assert engine.workflow_has_active_runs(workflow_id) is True
    assert engine.workflow_has_active_runs('another-workflow') is False
    engine.stop()


def test_update_workflow_refuses_active_or_recoverable_runs(tmp_path):
    engine = AutomationEngine(tmp_path / 'workflow-edit-active.sqlite3')
    workflow_id = engine.create_workflow('Review', {'type': 'manual'}, [{'kind': 'set', 'key': 'x', 'value': 1}])
    with engine._con() as con:
        con.execute(
            "INSERT INTO workflow_runs(id,workflow_id,status,started_at,updated_at) VALUES(?,?,?,?,?)",
            ('recoverable-run', workflow_id, 'recovery_required', '2026-11-19T00:00:00Z', '2026-11-19T00:00:00Z'),
        )
    with pytest.raises(RuntimeError, match='active or recoverable'):
        engine.update_workflow(
            workflow_id, title='Changed', trigger={'type': 'manual'},
            steps=[{'kind': 'set', 'key': 'x', 'value': 2}],
        )
    assert engine.workflow(workflow_id)['title'] == 'Review'
    engine.stop()
