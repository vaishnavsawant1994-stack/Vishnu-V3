from __future__ import annotations

import multiprocessing
import threading
import time
import json
from datetime import datetime, timedelta, timezone

from automation.engine import AutomationEngine


def _shared_database_scheduler_process(database, barrier, results):
    engine = AutomationEngine(database, poll_seconds=0.01)
    original = engine.run_workflow

    def wait_for_competing_scheduler(*args, **kwargs):
        barrier.wait(timeout=5)
        return original(*args, **kwargs)

    engine.run_workflow = wait_for_competing_scheduler
    try:
        workflow_id = engine.workflows()[0]['id']
        engine._run_due_workflows()
        deadline = time.monotonic() + 5
        runs = engine.runs(workflow_id=workflow_id)
        while time.monotonic() < deadline and (not runs or runs[0]['status'] != 'completed'):
            time.sleep(0.01)
            runs = engine.runs(workflow_id=workflow_id)
        results.put((len(runs), runs[0]['status'] if runs else 'missing'))
    finally:
        engine.stop()

class Events:
    def __init__(self):
        self.rows = []

    def subscribe(self, _name, _handler):
        pass

    def emit(self, name, **payload):
        self.rows.append((name, payload))


def test_scheduler_survives_unexpected_cycle_error_and_recovers(tmp_path):
    events = Events()
    engine = AutomationEngine(tmp_path / 'automations.sqlite3', events=events, poll_seconds=0.01)
    calls = 0

    def expire_once_then_stop():
        nonlocal calls
        calls += 1
        if calls == 1:
            raise RuntimeError('private provider token must not escape')
        engine._stop.set()

    engine._expire_waiting_approvals = expire_once_then_stop
    engine.start()
    engine._thread.join(timeout=2)
    try:
        assert not engine._thread.is_alive()
        assert calls == 2
        assert engine.scheduler_status()['state'] == 'stopped'
        assert engine.scheduler_status()['last_cycle_at']
        assert engine.scheduler_status()['last_error_type'] is None
        failures = [payload for name, payload in events.rows if name == 'automation.scheduler_cycle_failed']
        assert failures == [{'error_type': 'RuntimeError'}]
        assert 'private provider token' not in str(events.rows)
    finally:
        engine.stop()


def test_live_scheduler_runs_due_workflow_and_consumes_one_time_schedule(tmp_path):
    engine = AutomationEngine(tmp_path / 'automations.sqlite3', poll_seconds=0.01)
    workflow_id = engine.create_workflow(
        'Scheduled local check',
        {'type': 'schedule', 'repeat': 'once'},
        [{'kind': 'set', 'key': 'scheduled_value', 'value': 'ran'}],
        next_run_at='2000-01-01T00:00:00+00:00',
    )
    try:
        engine.start()
        deadline = time.monotonic() + 3
        rows = []
        while time.monotonic() < deadline:
            rows = engine.runs(workflow_id=workflow_id)
            if rows and rows[0]['status'] in {'completed', 'failed', 'budget_exceeded'}:
                break
            time.sleep(0.01)

        assert rows and rows[0]['status'] == 'completed'
        assert json.loads(rows[0]['trigger_json']) == {'type': 'schedule'}
        assert json.loads(rows[0]['result_json'])['context']['scheduled_value'] == 'ran'
        assert engine.workflow(workflow_id)['next_run_at'] is None
        assert engine.scheduler_status()['state'] == 'running'
    finally:
        engine.stop()


def test_scheduler_catches_up_one_time_workflow_due_while_runtime_was_stopped(tmp_path):
    database = tmp_path / 'automations.sqlite3'
    first_runtime = AutomationEngine(database, poll_seconds=0.01)
    due_at = (datetime.now(timezone.utc) + timedelta(milliseconds=150)).isoformat()
    workflow_id = first_runtime.create_workflow(
        'Resume after local runtime restart',
        {'type': 'schedule', 'repeat': 'once'},
        [{'kind': 'set', 'key': 'restart_marker', 'value': 'caught-up'}],
        next_run_at=due_at,
    )
    first_runtime.stop()

    # The first process is down across the due instant; startup of a new
    # scheduler instance must recover the due row from the durable database.
    time.sleep(0.2)
    restarted_runtime = AutomationEngine(database, poll_seconds=0.01)
    try:
        restarted_runtime.start()
        deadline = time.monotonic() + 3
        rows = []
        while time.monotonic() < deadline:
            rows = restarted_runtime.runs(workflow_id=workflow_id)
            if rows and rows[0]['status'] in {'completed', 'failed', 'budget_exceeded'}:
                break
            time.sleep(0.01)

        assert rows and rows[0]['status'] == 'completed'
        assert json.loads(rows[0]['result_json'])['context']['restart_marker'] == 'caught-up'
        assert restarted_runtime.workflow(workflow_id)['next_run_at'] is None
        time.sleep(0.05)
        assert len(restarted_runtime.runs(workflow_id=workflow_id)) == 1, 'one-time catch-up must not duplicate after restart'
    finally:
        restarted_runtime.stop()


def test_live_scheduler_executes_recurring_workflow_across_spring_dst_gap(tmp_path, monkeypatch):
    from datetime import datetime as RealDateTime, timezone
    from zoneinfo import ZoneInfo
    import automation.engine as engine_module

    frozen_now = RealDateTime.fromisoformat('2026-03-29T01:35:00+00:00')

    class FrozenDateTime(RealDateTime):
        @classmethod
        def now(cls, tz=None):
            return frozen_now.astimezone(tz) if tz else frozen_now.replace(tzinfo=None)

    monkeypatch.setattr(engine_module, 'datetime', FrozenDateTime)
    engine = AutomationEngine(tmp_path / 'spring-dst-scheduler.sqlite3', poll_seconds=0.01)
    workflow_id = engine.create_workflow(
        'Spring DST schedule',
        {'type': 'schedule', 'repeat': 'weekly', 'weekday': 6,
         'timezone': 'Europe/Berlin', 'local_time': '02:30'},
        [{'kind': 'set', 'key': 'spring_dst_ran', 'value': True}],
        next_run_at='2026-03-29T01:30:00+00:00',
    )
    try:
        engine._run_due_workflows()
        deadline = time.monotonic() + 3
        rows = []
        while time.monotonic() < deadline:
            rows = engine.runs(workflow_id=workflow_id)
            if rows and rows[0]['status'] == 'completed':
                break
            time.sleep(0.01)

        assert rows and rows[0]['status'] == 'completed'
        assert json.loads(rows[0]['trigger_json']) == {'type': 'schedule'}
        assert json.loads(rows[0]['result_json'])['context']['spring_dst_ran'] is True
        next_run = RealDateTime.fromisoformat(engine.workflow(workflow_id)['next_run_at'])
        assert next_run.astimezone(ZoneInfo('Europe/Berlin')).isoformat() == '2026-04-05T02:30:00+02:00'
        assert next_run.astimezone(timezone.utc).isoformat() == '2026-04-05T00:30:00+00:00'
    finally:
        engine.stop()

def test_two_scheduler_instances_claim_a_due_occurrence_once(tmp_path):
    database = tmp_path / 'shared-automation.sqlite3'
    events = Events()
    first = AutomationEngine(database, events=events, poll_seconds=0.01)
    workflow_id = first.create_workflow(
        'Shared scheduler occurrence',
        {'type': 'schedule', 'repeat': 'once'},
        [{'kind': 'emit', 'event': 'scheduled.effect', 'payload': {'value': 'once'}}],
        next_run_at='2000-01-01T00:00:00+00:00',
    )
    second = AutomationEngine(database, events=events, poll_seconds=0.01)
    barrier = threading.Barrier(2)

    for engine in (first, second):
        original = engine.run_workflow

        def synchronize_due_occurrence(*args, _original=original, **kwargs):
            barrier.wait(timeout=2)
            return _original(*args, **kwargs)

        engine.run_workflow = synchronize_due_occurrence

    threads = [threading.Thread(target=engine._run_due_workflows) for engine in (first, second)]
    try:
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=3)
        assert all(not thread.is_alive() for thread in threads), 'both scheduler instances should finish their shared due scan'
        runs = first.runs(workflow_id=workflow_id)
        deadline = time.monotonic() + 2
        while time.monotonic() < deadline and (not runs or runs[0]['status'] != 'completed'):
            time.sleep(0.01)
            runs = first.runs(workflow_id=workflow_id)
        assert len(runs) == 1, 'a schedule occurrence must have one canonical run row'
        assert runs[0]['status'] == 'completed'
        assert len([name for name, _payload in events.rows if name == 'scheduled.effect']) == 1
        assert first.workflow(workflow_id)['next_run_at'] is None
    finally:
        first.stop()
        second.stop()
def test_separate_scheduler_processes_claim_a_due_occurrence_once(tmp_path):
    database = tmp_path / 'multi-process-automation.sqlite3'
    setup = AutomationEngine(database, poll_seconds=0.01)
    workflow_id = setup.create_workflow(
        'Cross-process shared occurrence',
        {'type': 'schedule', 'repeat': 'once'},
        [{'kind': 'set', 'key': 'side_effect', 'value': 'once'}],
        next_run_at='2000-01-01T00:00:00+00:00',
    )
    setup.stop()

    context = multiprocessing.get_context('spawn')
    barrier = context.Barrier(2)
    results = context.Queue()
    processes = [
        context.Process(target=_shared_database_scheduler_process, args=(str(database), barrier, results))
        for _ in range(2)
    ]
    try:
        for process in processes:
            process.start()
        for process in processes:
            process.join(timeout=12)
        assert all(not process.is_alive() for process in processes), 'scheduler processes should complete the shared due occurrence'
        assert [process.exitcode for process in processes] == [0, 0]
        process_results = [results.get(timeout=2) for _ in processes]
        assert all(result == (1, 'completed') for result in process_results)
        verifier = AutomationEngine(database)
        try:
            runs = verifier.runs(workflow_id=workflow_id)
            assert len(runs) == 1
            assert json.loads(runs[0]['result_json'])['context']['side_effect'] == 'once'
            assert verifier.workflow(workflow_id)['next_run_at'] is None
        finally:
            verifier.stop()
    finally:
        for process in processes:
            if process.is_alive():
                process.terminate()
                process.join(timeout=2)
        results.close()
        results.join_thread()
def test_idempotent_retry_submits_an_existing_queued_run(tmp_path):
    engine = AutomationEngine(tmp_path / 'queued-retry.sqlite3', poll_seconds=0.01)
    workflow_id = engine.create_workflow(
        'Queued idempotent retry', {'type': 'manual'},
        [{'kind': 'set', 'key': 'retried', 'value': True}],
    )
    submit = engine._workflow_pool.submit
    engine._workflow_pool.submit = lambda *_args, **_kwargs: None
    try:
        run_id = engine.run_workflow(workflow_id, background=True, idempotency_key='queued-request')
        assert engine._run(run_id)['status'] == 'queued'
        engine._workflow_pool.submit = submit
        assert engine.run_workflow(workflow_id, background=True, idempotency_key='queued-request') == run_id
        deadline = time.monotonic() + 2
        while time.monotonic() < deadline and engine._run(run_id)['status'] != 'completed':
            time.sleep(0.01)
        assert engine._run(run_id)['status'] == 'completed'
        assert len(engine.runs(workflow_id=workflow_id)) == 1
        assert json.loads(engine._run(run_id)['result_json'])['context']['retried'] is True
    finally:
        engine._workflow_pool.submit = submit
        engine.stop()
