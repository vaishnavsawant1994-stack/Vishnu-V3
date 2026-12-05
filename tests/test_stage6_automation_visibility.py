from __future__ import annotations

from types import SimpleNamespace

from fastapi import FastAPI
from fastapi.testclient import TestClient

from automation.engine import AutomationEngine
from automation.projection import AutomationWorkflowProjection
from security.request_context import TrustedRequestContext, reset_trusted_request, set_trusted_request
from server.automation_visibility_api import automation_visibility_router


class Devices:
    def __init__(self, active=True, allowed=True, write_allowed=False): self.active=active; self.allowed=allowed; self.write_allowed=write_allowed
    def is_active(self, device_id): return self.active and device_id == 'd1'
    def authorize(self, device_id, scope): return self.allowed and (scope == 'workflow:read' or (scope == 'workflow:write' and self.write_allowed))


def context():
    return TrustedRequestContext(device_id='d1', session_id='s1', reauthenticated_at=None)


def engine(tmp_path):
    return AutomationEngine(tmp_path/'automations.sqlite3')


def test_projection_is_read_only_bounded_and_redacts_results(tmp_path):
    eng=engine(tmp_path)
    aid=eng.create('Daily','do work','2099-01-01T00:00:00+00:00',condition={'api_key':'x','safe':'yes'})
    with eng._con() as con:
        con.execute("UPDATE automations SET last_result_json=? WHERE id=?", ('{\"access_token\":\"secret\",\"approval_id\":\"A1\",\"reply\":\"ok\"}',aid))
    rows=AutomationWorkflowProjection(eng).automations()
    assert rows[0]['automation_id']==aid
    assert rows[0]['condition']['api_key']=='[redacted]'
    assert rows[0]['last_result']['access_token']=='[redacted]'
    assert rows[0]['approval_id']=='A1'
    assert 'prompt' not in rows[0]


def test_workflow_projection_does_not_expose_steps_or_prompts(tmp_path):
    eng=engine(tmp_path)
    wid=eng.create_workflow('Safe',{'type':'manual'},[{'kind':'prompt','prompt':'private instruction'}])
    row=AutomationWorkflowProjection(eng).workflows()[0]
    assert row['workflow_id']==wid and row['step_count']==1
    assert 'steps' not in row
    assert row['step_kinds']==['prompt']
    assert 'private instruction' not in str(row)


def test_archived_workflows_are_opt_in_and_projection_stays_payload_safe(tmp_path):
    eng=engine(tmp_path)
    wid=eng.create_workflow('Archived safe',{'type':'manual'},[{'kind':'prompt','prompt':'private instruction'}])
    eng.archive_workflow(wid)
    projection=AutomationWorkflowProjection(eng)
    assert projection.workflows()==[]
    row=projection.workflows(include_archived=True)[0]
    assert row['workflow_id']==wid and row['archived'] is True
    assert row['enabled'] is False and row['paused'] is True
    assert 'private instruction' not in str(row)


def test_run_visibility_is_owner_device_and_session_bound(tmp_path):
    eng=engine(tmp_path)
    wid=eng.create_workflow('Safe',{'type':'manual'},[{'kind':'set','key':'x','value':'y'}])
    run=eng.run_workflow(wid,owner_id='owner',device_id='d1',session_id='s1',idempotency_key='owner-session-retry-key')
    projection=AutomationWorkflowProjection(eng)
    row=projection.runs(device_id='d1',session_id='s1')[0]
    assert row['run_id']==run
    assert row['idempotency_key']=='owner-session-retry-key'
    assert projection.runs(device_id='d2',session_id='s1')==[]
    assert projection.runs(device_id='d1',session_id='other')==[]


def test_api_requires_trusted_active_authorized_device(tmp_path):
    eng=engine(tmp_path)
    runtime={'automations':eng,'device_registry':Devices()}
    app=FastAPI(); app.include_router(automation_visibility_router(runtime)); client=TestClient(app)
    assert client.get('/iphone/api/automation-visibility/workflows').status_code==401
    token=set_trusted_request(context())
    try:
        workflow_response=client.get('/iphone/api/automation-visibility/workflows')
        assert workflow_response.status_code==200
        assert workflow_response.headers['cache-control']=='no-store, private'
        automation_response=client.get('/iphone/api/automation-visibility/automations')
        assert automation_response.headers['cache-control']=='no-store, private'
        health=client.get('/iphone/api/automation-visibility/scheduler')
        assert health.status_code==200 and health.json()['scheduler']['state']=='stopped'
        assert 'last_error_type' in health.json()['scheduler']
        runtime['device_registry'].allowed=False
        assert client.get('/iphone/api/automation-visibility/workflows').status_code==403
        assert client.get('/iphone/api/automation-visibility/scheduler').status_code==403
        runtime['device_registry'].allowed=True; runtime['device_registry'].active=False
        assert client.get('/iphone/api/automation-visibility/workflows').status_code==401
    finally: reset_trusted_request(token)


def test_automation_enable_requires_workflow_write_and_updates_exact_saved_automation(tmp_path):
    eng=engine(tmp_path)
    aid=eng.create('Daily','private prompt','2099-01-01T00:00:00+00:00')
    other=eng.create('Other','private prompt','2099-01-02T00:00:00+00:00')
    devices=Devices(write_allowed=True)
    runtime={'automations':eng,'device_registry':devices}
    app=FastAPI(); app.include_router(automation_visibility_router(runtime)); client=TestClient(app)
    assert client.post(f'/iphone/api/automation-visibility/automations/{aid}/enabled',json={'enabled':False}).status_code==401
    token=set_trusted_request(context())
    try:
        devices.write_allowed=False
        assert client.post(f'/iphone/api/automation-visibility/automations/{aid}/enabled',json={'enabled':False}).status_code==403
        devices.write_allowed=True
        assert client.post(f'/iphone/api/automation-visibility/automations/missing/enabled',json={'enabled':False}).status_code==404
        assert client.post(f'/iphone/api/automation-visibility/automations/{aid}/enabled',json={'enabled':'false'}).status_code==422
        response=client.post(f'/iphone/api/automation-visibility/automations/{aid}/enabled',json={'enabled':False})
        assert response.status_code==200 and response.json()=={'automation_id':aid,'enabled':False}
        states={row['id']:row['enabled'] for row in eng.list()}
        assert states=={aid:False,other:True}
    finally: reset_trusted_request(token)


def test_projection_does_not_create_second_scheduler_or_executor(tmp_path):
    eng=engine(tmp_path); projection=AutomationWorkflowProjection(eng)
    assert projection.engine is eng
    assert not hasattr(projection,'start')
    assert not hasattr(projection,'run_workflow')
    assert not hasattr(projection,'approve')


def test_run_projection_does_not_echo_free_form_provider_error(tmp_path):
    eng=engine(tmp_path)
    wid=eng.create_workflow('Safe',{'type':'manual'},[{'kind':'set','key':'x','value':'y'}])
    run=eng.run_workflow(wid,owner_id='owner',device_id='d1',session_id='s1')
    # runs() deliberately omits the raw error field. Simulate a canonical engine\n    # implementation that supplies one and prove the projection never echoes it.\n    original_runs=eng.runs\n    def runs_with_provider_error(*args,**kwargs):\n        rows=original_runs(*args,**kwargs)\n        rows[0]['error']='Authorization: Bearer secret-token https://example.invalid/?token=secret'\n        return rows\n    eng.runs=runs_with_provider_error\n    row=AutomationWorkflowProjection(eng).runs(device_id='d1',session_id='s1')[0]\n    assert row['error']=='Workflow run reported an error'\n    assert 'secret-token' not in str(row)


def test_run_projection_exposes_redacted_owner_outcome_without_run_context(tmp_path):
    eng=engine(tmp_path)
    wid=eng.create_workflow('Safe',{'type':'manual'},[{'kind':'set','key':'x','value':'y'}])
    run=eng.run_workflow(wid,owner_id='owner',device_id='d1',session_id='s1')
    eng._update_run(
        run,
        status='completed',
        result_json='{"answer":"ready","api_key":"credential-value","authorization":"Bearer abcdefghijklmnop"}',
        completed_at='2026-11-23T12:00:00+00:00',
    )
    row=AutomationWorkflowProjection(eng).runs(device_id='d1',session_id='s1')[0]
    assert row['run_id']==run and row['workflow_id']==wid
    assert row['result']=={
        'answer':'ready',
        'api_key':'[redacted]',
        'authorization':'[redacted]',
    }
    assert row['completed_at']=='2026-11-23T12:00:00+00:00'
    assert 'context' not in row and 'private instruction' not in str(row)
    assert 'credential-value' not in str(row) and 'abcdefghijklmnop' not in str(row)
