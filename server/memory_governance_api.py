from __future__ import annotations

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from security.request_context import current_trusted_request


class MemoryCandidateEdit(BaseModel):
    model_config = ConfigDict(extra='forbid')
    subject: str | None = Field(default=None, min_length=1, max_length=240)
    content: str | None = Field(default=None, min_length=1, max_length=20000)
    type: str | None = Field(default=None, min_length=1, max_length=60)


def memory_governance_router(runtime):
    router = APIRouter(prefix='/iphone/api/memory/candidates', tags=['memory-governance'])
    registry = runtime['device_registry']
    governed = runtime['second_brain']

    def require_owner(scope: str):
        context = current_trusted_request()
        if context is None:
            raise HTTPException(401, 'Trusted owner session required')
        if not registry.is_active(context.device_id):
            raise HTTPException(401, 'Trusted device is revoked')
        if hasattr(registry, 'authorize') and not registry.authorize(context.device_id, scope):
            raise HTTPException(403, f'This device is not permitted to use {scope}')
        return context

    @router.get('')
    def pending_memory_candidates(limit: int = 100):
        require_owner('memory:read')
        candidates = getattr(governed, 'candidates', None)
        if not callable(candidates):
            raise HTTPException(503, 'Governed Memory candidate review is unavailable')
        return {'candidates': candidates(status='pending', limit=max(1, min(int(limit), 500)))}

    @router.post('/{candidate_id}/approve')
    def approve_memory_candidate(candidate_id: str):
        context = require_owner('memory:write')
        approve = getattr(governed, 'approve_candidate', None)
        if not callable(approve):
            raise HTTPException(503, 'Governed Memory candidate review is unavailable')
        candidate_lookup = getattr(governed, 'candidate', None)
        candidate = candidate_lookup(candidate_id, owner_id='owner') if callable(candidate_lookup) else None
        if not candidate:
            raise HTTPException(404, 'memory candidate not found')
        candidate_data = candidate.get('candidate') if isinstance(candidate.get('candidate'), dict) else {}
        previously_canonical = {
            str(row['id']) for row in runtime['memory'].search(str(candidate_data.get('content') or '')[:120], limit=10)
            if str(row.get('content') or '').strip().lower() == str(candidate_data.get('content') or '').strip().lower()
        }
        try:
            memory_id = approve(candidate_id, owner_id='owner')
        except KeyError as exc:
            raise HTTPException(404, str(exc)) from exc
        detail = governed.memory_detail(memory_id)
        if candidate.get('status') != 'approved' and memory_id not in previously_canonical:
            from data_plane.runtime import get_data_plane

            data_plane = get_data_plane(runtime)
            if data_plane is not None:
                sensitive = str(detail.get('sensitivity') or '').lower() in {'sensitive', 'secret'}
                global_id = f'memory:{memory_id}'
                try:
                    data_plane.item(global_id)
                except KeyError:
                    data_plane.register_item(
                        global_id,
                        entity_type='memory',
                        primary_device_id=context.device_id,
                        policy='device_only' if sensitive else None,
                        remote_access_allowed=not sensitive,
                        copy_allowed=False,
                        metadata={'record_kind': 'memory'},
                    )
        runtime['memory'].audit(
            'owner-product',
            'memory.candidate.approved',
            {'device_id': context.device_id, 'candidate_id': candidate_id, 'memory_id': memory_id},
        )
        return {'ok': True, 'memory_id': memory_id, 'memory': detail}

    @router.patch('/{candidate_id}')
    def edit_memory_candidate(candidate_id: str, body: MemoryCandidateEdit):
        context = require_owner('memory:write')
        edit = getattr(governed, 'update_candidate', None)
        if not callable(edit):
            raise HTTPException(503, 'Governed Memory candidate editing is unavailable')
        changes = body.model_dump(exclude_unset=True, exclude_none=True)
        if any(not value.strip() for value in changes.values()):
            raise HTTPException(422, 'Candidate fields cannot be blank')
        try:
            result = edit(candidate_id, changes, owner_id='owner')
        except KeyError as exc:
            raise HTTPException(404, str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        runtime['memory'].audit(
            'owner-product',
            'memory.candidate.edited',
            {'device_id': context.device_id, 'candidate_id': candidate_id, 'fields': sorted(changes)},
        )
        return result

    @router.delete('/{candidate_id}')
    def reject_memory_candidate(candidate_id: str):
        context = require_owner('memory:write')
        reject = getattr(governed, 'reject_candidate', None)
        if not callable(reject):
            raise HTTPException(503, 'Governed Memory candidate review is unavailable')
        if not reject(candidate_id, owner_id='owner'):
            raise HTTPException(404, 'Pending memory candidate not found')
        runtime['memory'].audit(
            'owner-product',
            'memory.candidate.rejected',
            {'device_id': context.device_id, 'candidate_id': candidate_id},
        )
        return {'ok': True, 'candidate_id': candidate_id}

    return router
