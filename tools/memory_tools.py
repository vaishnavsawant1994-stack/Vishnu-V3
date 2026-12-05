from tools.registry import Tool, Risk


def register(reg, store, second_brain=None, is_enabled=None, settings=None, device_registry=None):
    data_plane_runtime = {'settings': settings, 'device_registry': device_registry} if settings is not None else None

    def require_enabled():
        if is_enabled is not None and not bool(is_enabled()):
            raise PermissionError('Memory is turned off in Privacy & data settings.')

    def remember(p):
        require_enabled()
        content = str(p['content'])
        prior_ids = {
            str(row['id']) for row in store.search(content[:120], limit=10)
            if str(row.get('content') or '').strip().lower() == content.strip().lower()
        } if hasattr(store, 'search') else set()
        if second_brain is not None:
            from memory.second_brain import MemoryCandidate

            memory_id = second_brain.remember(
                MemoryCandidate(
                    type=str(p.get('type', 'note')),
                    subject=str(p.get('subject', 'note')),
                    content=content,
                    source='explicit-user',
                    confidence=float(p.get('confidence', 1.0)),
                    verified=True,
                    tags=list(p.get('tags', [])),
                    importance=float(p.get('importance', 0.7)),
                    sensitivity=str(p.get('sensitivity', 'normal')),
                    occurred_at=p.get('occurred_at'),
                    evidence=list(p.get('evidence') or []),
                    metadata=dict(p.get('metadata') or {}),
                )
            )
        else:
            memory_id = store.remember(
                type=str(p.get('type', 'note')),
                subject=str(p.get('subject', 'note')),
                content=content,
                source='explicit-user',
                verified=True,
                tags=list(p.get('tags', [])),
                importance=float(p.get('importance', 0.7)),
                sensitivity=str(p.get('sensitivity', 'normal')),
                occurred_at=p.get('occurred_at'),
                evidence=list(p.get('evidence') or []),
                metadata=dict(p.get('metadata') or {}),
            )
        if memory_id and str(memory_id) not in prior_ids and data_plane_runtime is not None:
            try:
                canonical = store.get(str(memory_id))
            except (KeyError, TypeError, ValueError):
                canonical = None
            context = None
            if canonical is not None:
                try:
                    from desktop.operator_context import current_operator_request

                    context = current_operator_request()
                except Exception:
                    context = None
            if canonical is not None and context is not None and str(context.device_id or '').strip():
                from data_plane.runtime import get_data_plane

                data_plane = get_data_plane(data_plane_runtime)
                if data_plane is not None:
                    sensitive = str(canonical.get('sensitivity') or p.get('sensitivity') or '').lower() in {'sensitive', 'secret'}
                    global_id = f'memory:{memory_id}'
                    try:
                        data_plane.item(global_id)
                    except KeyError:
                        data_plane.register_item(
                            global_id,
                            entity_type='memory',
                            primary_device_id=str(context.device_id),
                            policy='device_only' if sensitive else None,
                            remote_access_allowed=not sensitive,
                            copy_allowed=False,
                            metadata={'record_kind': 'memory'},
                        )
        return {'memory_id': memory_id}

    reg.register(
        Tool(
            'remember',
            'Save verified memory; params: type,subject,content,tags,importance,sensitivity,occurred_at,evidence,metadata',
            remember,
            Risk.REVERSIBLE,
        )
    )
    reg.register(
        Tool(
            'search_memory',
            'Search memory; params: query,limit',
            lambda p: (require_enabled(), second_brain.context(str(p['query']), int(p.get('limit', 20))))[1]
            if second_brain is not None
            else (require_enabled(), store.search(str(p['query']), int(p.get('limit', 20))))[1],
            Risk.READ_ONLY,
        )
    )
    reg.register(
        Tool(
            'memory_temporal',
            'Search memory by time; params: query,start,end,type,limit',
            lambda p: (require_enabled(), second_brain.temporal(
                str(p.get('query', '')),
                start=p.get('start'),
                end=p.get('end'),
                memory_type=p.get('type'),
                limit=int(p.get('limit', 50)),
            ))[1]
            if second_brain is not None
            else (require_enabled(), store.temporal_search(
                str(p.get('query', '')),
                start=p.get('start'),
                end=p.get('end'),
                memory_type=p.get('type'),
                limit=int(p.get('limit', 50)),
            ))[1],
            Risk.READ_ONLY,
        )
    )
    reg.register(
        Tool(
            'memory_detail',
            'Read one memory with salience, usage, relationships and conflicts; params: memory_id',
            lambda p: (require_enabled(), second_brain.memory_detail(str(p['memory_id'])))[1]
            if second_brain is not None
            else (require_enabled(), store.get(str(p['memory_id'])))[1],
            Risk.READ_ONLY,
        )
    )
    reg.register(
        Tool(
            'memory_conflicts',
            'List detected memory conflicts and supersessions',
            lambda p: (require_enabled(), store.conflicts(int(p.get('limit', 100))))[1],
            Risk.READ_ONLY,
        )
    )
