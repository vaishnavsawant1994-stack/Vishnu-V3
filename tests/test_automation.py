import json
import sqlite3

from automation.engine import AutomationEngine

def test_create_and_list_automation(tmp_path):
    a=AutomationEngine(tmp_path/"a.sqlite3")
    i=a.create("One","hello","2999-01-01T00:00:00+00:00")
    rows=a.list()
    assert rows[0]["id"]==i and rows[0]["enabled"]==1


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
