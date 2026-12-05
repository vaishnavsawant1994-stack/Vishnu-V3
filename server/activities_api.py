from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query

from activities.projection import ActivitiesProjection
from activities.work_events import WorkEventAudit
from activities.workflow_runs import WorkflowRunAudit
from security.request_context import current_trusted_request


def activities_router(runtime):
    """Least-privilege owner-safe Activities view over canonical Audit."""
    router = APIRouter(prefix='/iphone/api/activities', tags=['activities'])
    registry = runtime['device_registry']
    integrations = runtime.get('integrations')
    state_store = getattr(integrations, 'state_store', None)
    lifecycle = getattr(state_store, 'lifecycle', None)
    work_audit = WorkEventAudit(runtime.get('canonical_work_store'))
    workflow_audit = WorkflowRunAudit(runtime.get('automations'), binding_provider=current_trusted_request)
    projection = ActivitiesProjection(runtime['memory'], additional_audits=(lifecycle, work_audit, workflow_audit))

    def require_owner():
        context = current_trusted_request()
        if context is None:
            raise HTTPException(401, 'Trusted owner session required')
        if not registry.is_active(context.device_id):
            raise HTTPException(401, 'Trusted device is revoked')
        if not hasattr(registry, 'authorize') or not registry.authorize(context.device_id, 'activities:read'):
            raise HTTPException(403, 'This device is not permitted to read Activities')
        return context

    @router.get('')
    def list_activities(
        limit: int = Query(default=50, ge=1, le=200),
        category: str | None = Query(default=None, max_length=100),
        status: str | None = Query(default=None, max_length=80),
        project: str | None = Query(default=None, max_length=200),
        system: str | None = Query(default=None, max_length=200),
        cursor: str | None = Query(default=None, max_length=768),
    ):
        require_owner()
        try:
            return projection.page(
                limit=max(1, min(int(limit), projection.MAX_PAGE)),
                category=category,
                status=status,
                project=project,
                system=system,
                cursor=cursor,
            )
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc

    @router.get('/{activity_id}')
    def activity_detail(activity_id: str):
        require_owner()
        detail = projection.detail(activity_id)
        if detail is None:
            raise HTTPException(404, 'Activity not found')
        return {'activity': detail}

    return router
