from __future__ import annotations

from types import SimpleNamespace

from fastapi import FastAPI
from fastapi.testclient import TestClient

from devices.registry import DeviceRegistry
from integrations.state import ConnectorStateStore
from memory.store import MemoryStore
from future_intelligence.work_orchestration.durable_store import DurableWorkStore
from future_intelligence.work_orchestration.models import GoalSpec, ReadinessStatus, WorkOrder, WorkOrderStatus, WorkPlan, WorkPlanStatus
from security.request_context import TrustedRequestContext, reset_trusted_request, set_trusted_request
from server.activities_api import activities_router


def app_for(tmp_path, scopes):
    registry = DeviceRegistry(tmp_path / 'devices.sqlite3')
    device, _ = registry.enroll('Owner browser', 'web-pwa')
    registry.set_permissions(device['id'], scopes)
    memory = MemoryStore(tmp_path / 'memory.sqlite3')
    memory.audit('tool', 'execute', {'tool': 'safe-tool', 'ok': True})
    app = FastAPI(); app.include_router(activities_router({'device_registry': registry, 'memory': memory}))
    return app, registry, device['id']


def get_with_context(app, device_id, session_id='session-1'):
    token = set_trusted_request(TrustedRequestContext(device_id, session_id, 123.0))
    try:
        return TestClient(app).get('/iphone/api/activities')
    finally:
        reset_trusted_request(token)


def test_owner_device_with_activities_read_is_allowed(tmp_path):
    app, _, device_id = app_for(tmp_path, {'activities:read'})
    response = get_with_context(app, device_id)
    assert response.status_code == 200
    assert len(response.json()['activities']) == 1


def test_chat_only_device_cannot_read_activities(tmp_path):
    app, _, device_id = app_for(tmp_path, {'ai:chat'})
    assert get_with_context(app, device_id).status_code == 403


def test_untrusted_and_revoked_devices_are_denied(tmp_path):
    app, registry, device_id = app_for(tmp_path, {'activities:read'})
    assert TestClient(app).get('/iphone/api/activities').status_code == 401
    registry.revoke(device_id)
    assert get_with_context(app, device_id).status_code == 401


def test_cross_device_context_without_scope_is_denied(tmp_path):
    app, registry, _ = app_for(tmp_path, {'activities:read'})
    other, _ = registry.enroll('Other trusted browser', 'web-pwa')
    registry.set_permissions(other['id'], {'ai:chat'})
    assert get_with_context(app, other['id']).status_code == 403


def test_integration_audit_is_visible_only_through_activities_read(tmp_path):
    registry = DeviceRegistry(tmp_path / 'devices.sqlite3')
    device, _ = registry.enroll('Owner browser', 'web-pwa')
    registry.set_permissions(device['id'], {'activities:read'})
    memory = MemoryStore(tmp_path / 'memory.sqlite3')
    connectors = ConnectorStateStore(tmp_path / 'connectors' / 'state.sqlite3')
    connectors.audit('drive.search', connector_id='drive', payload={'api_key': 'private'})
    app = FastAPI()
    app.include_router(activities_router({
        'device_registry': registry, 'memory': memory,
        'integrations': SimpleNamespace(state_store=connectors),
    }))
    response = get_with_context(app, device['id'])
    assert response.status_code == 200
    assert len(response.json()['activities']) == 1
    assert response.json()['activities'][0]['kind'] == 'connector'
    assert response.json()['activities'][0]['details']['api_key'] == '[redacted]'

    registry.set_permissions(device['id'], {'ai:chat'})
    assert get_with_context(app, device['id']).status_code == 403


def test_canonical_work_history_is_visible_only_through_activities_read(tmp_path):
    registry = DeviceRegistry(tmp_path / 'devices.sqlite3')
    device, _ = registry.enroll('Owner browser', 'web-pwa')
    registry.set_permissions(device['id'], {'activities:read'})
    memory = MemoryStore(tmp_path / 'memory.sqlite3')
    work = DurableWorkStore(tmp_path / 'work.sqlite3')
    goal = GoalSpec(id='g', title='Goal', objective='Review', desired_outcome='Done', project_id='p')
    order = WorkOrder(
        id='wo', plan_id='plan', title='Review launch', objective='Private objective',
        worker_type='reviewer', project_id='p', project_task_id='task',
        status=WorkOrderStatus.QUEUED,
    )
    plan = WorkPlan(
        id='plan', goal_id='g', version=1, summary='Plan', project_id='p', work_orders=(order,),
        readiness=ReadinessStatus.READY, status=WorkPlanStatus.READY,
    )
    work.upsert_goal(goal)
    work.save_plan(plan)
    work.append_work_event('wo', 'work.attempt.started', {'prompt': 'private prompt', 'api_key': 'secret'})
    app = FastAPI()
    app.include_router(activities_router({
        'device_registry': registry, 'memory': memory, 'canonical_work_store': work,
    }))

    response = get_with_context(app, device['id'])
    assert response.status_code == 200
    row = response.json()['activities'][0]
    assert row['kind'] == 'work'
    assert row['details']['work_order_id'] == 'wo'
    assert row['details']['title'] == 'Review launch'
    assert 'Private objective' not in response.text
    assert 'private prompt' not in response.text
    assert 'secret' not in response.text

    registry.set_permissions(device['id'], {'ai:chat'})
    assert get_with_context(app, device['id']).status_code == 403
