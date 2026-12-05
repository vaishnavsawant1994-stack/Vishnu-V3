from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query, Response
from pydantic import BaseModel, StrictBool

from automation.projection import AutomationWorkflowProjection
from security.request_context import current_trusted_request


class AutomationEnabledBody(BaseModel):
    enabled: StrictBool


def automation_visibility_router(runtime):
    """Owner-protected AutomationEngine visibility and state controls."""
    router = APIRouter(prefix='/iphone/api/automation-visibility', tags=['automation-visibility'])
    registry = runtime['device_registry']
    projection = AutomationWorkflowProjection(runtime['automations'])

    def require_owner(scope='workflow:read'):
        context = current_trusted_request()
        if context is None:
            raise HTTPException(401, 'Trusted owner session required')
        if not registry.is_active(context.device_id):
            raise HTTPException(401, 'Trusted device is revoked')
        if hasattr(registry, 'authorize') and not registry.authorize(context.device_id, scope):
            raise HTTPException(403, f'This device is not permitted to use {scope}')
        return context

    @router.get('/automations')
    def automations(response: Response, limit: int = Query(default=50, ge=1, le=100)):
        response.headers['Cache-Control'] = 'no-store, private'
        require_owner()
        return {'automations': projection.automations(limit=limit)}

    @router.post('/automations/{automation_id}/enabled')
    def set_automation_enabled(automation_id: str, body: AutomationEnabledBody):
        require_owner('workflow:write')
        engine = runtime['automations']
        if not any(str(item.get('id')) == str(automation_id) for item in engine.list()):
            raise HTTPException(404, 'Automation not found')
        engine.enable(automation_id, body.enabled)
        return {'automation_id': str(automation_id), 'enabled': body.enabled}

    @router.get('/workflows')
    def workflows(response: Response, limit: int = Query(default=50, ge=1, le=100)):
        response.headers['Cache-Control'] = 'no-store, private'
        require_owner()
        return {'workflows': projection.workflows(limit=limit)}

    @router.get('/runs')
    def runs(response: Response, workflow_id: str | None = None, limit: int = Query(default=50, ge=1, le=100)):
        response.headers['Cache-Control'] = 'no-store, private'
        context = require_owner()
        return {'runs': projection.runs(
            workflow_id=workflow_id,
            owner_id='owner',
            device_id=context.device_id,
            session_id=context.session_id,
            limit=limit,
        )}

    @router.get('/scheduler')
    def scheduler(response: Response):
        response.headers['Cache-Control'] = 'no-store, private'
        require_owner()
        return {'scheduler': runtime['automations'].scheduler_status()}

    return router
