"""Trusted-device projection for persistent and session-only PWA conversations."""
from __future__ import annotations

import json
from threading import RLock
from uuid import uuid4

from devices.continuity import ContinuityService
from security.request_context import current_trusted_request


class CanonicalConversationProjection:
    """Route opted-out PWA conversations to a per-device memory-only ledger."""

    def __init__(self, continuity, *, device_registry):
        self._continuity = continuity
        self._device_registry = device_registry
        self._volatile_stores = {}
        self._lock = RLock()

    def __getattr__(self, name):
        return getattr(self._continuity, name)

    @staticmethod
    def _request_device_id():
        context = current_trusted_request()
        return str(context.device_id) if context and context.device_id else None

    def saving_enabled(self, device_id=None):
        device_id = str(device_id or self._request_device_id() or '').strip()
        if not device_id or self._device_registry is None:
            return True
        try:
            metadata = self._device_registry.metadata(device_id) or {}
            preferences = json.loads(metadata.get('ui.preferences', '{}'))
        except (TypeError, ValueError, json.JSONDecodeError):
            return True
        return bool(preferences.get('privacy_save_conversations', True))

    def _volatile_store(self, device_id, *, create=False):
        device_id = str(device_id or '').strip()
        if not device_id:
            return None
        with self._lock:
            store = self._volatile_stores.get(device_id)
            if store is None and create:
                uri = f'file:vishnu-volatile-{uuid4().hex}?mode=memory&cache=shared'
                store = ContinuityService(uri, second_brain=self._continuity.second_brain)
                self._volatile_stores[device_id] = store
            return store

    def _store_for_thread(self, thread_id, *, device_id=None):
        device_id = str(device_id or self._request_device_id() or '').strip()
        store = self._volatile_store(device_id)
        if store is not None and store.thread(str(thread_id)) is not None:
            return store
        return self._continuity

    def is_ephemeral(self, thread_id, *, device_id=None):
        device_id = str(device_id or self._request_device_id() or '').strip()
        store = self._volatile_store(device_id)
        return bool(store and store.thread(str(thread_id)) is not None)

    def create_ephemeral_thread(self, title='New conversation', *, device_id=None, context=None):
        device_id = str(device_id or self._request_device_id() or '').strip()
        request_device = self._request_device_id()
        if request_device and device_id != request_device:
            raise PermissionError('session-only conversations are bound to this trusted device')
        store = self._volatile_store(device_id, create=True)
        if store is None:
            raise PermissionError('trusted device is required for a session-only conversation')
        # No-save mode keeps one active in-memory conversation per device. A new
        # chat discards the previous unsaved chat from this runtime's memory.
        store.delete_all_threads()
        return store.create_thread(title, device_id=device_id, context=context)

    def create_thread(self, title='New conversation', *, device_id=None, context=None):
        device_id = str(device_id or self._request_device_id() or '').strip()
        if not self.saving_enabled(device_id):
            return self.create_ephemeral_thread(title, device_id=device_id, context=context)
        return self._continuity.create_thread(title, device_id=device_id or None, context=context)

    def thread(self, thread_id):
        return self._store_for_thread(thread_id).thread(thread_id)

    def append(self, thread_id, *, device_id, kind, payload, event_id=None):
        return self._store_for_thread(thread_id, device_id=device_id).append(
            thread_id, device_id=device_id, kind=kind, payload=payload, event_id=event_id,
        )

    def set_active(self, device_id, thread_id, *, authority_guard=None):
        return self._store_for_thread(thread_id, device_id=device_id).set_active(
            device_id, thread_id, authority_guard=authority_guard,
        )

    def active_for_device(self, device_id, *, authority_guard=None):
        volatile = self._volatile_store(device_id)
        if volatile is not None:
            active = volatile.active_for_device(device_id, authority_guard=authority_guard)
            if active is not None:
                return active
        return self._continuity.active_for_device(device_id, authority_guard=authority_guard)

    def resume(self, device_id, *, thread_id=None, event_limit=30):
        if thread_id is not None:
            return self._store_for_thread(thread_id, device_id=device_id).resume(
                device_id, thread_id=thread_id, event_limit=event_limit,
            )
        volatile = self._volatile_store(device_id)
        if volatile is not None and volatile.active_for_device(device_id) is not None:
            return volatile.resume(device_id, event_limit=event_limit)
        if not self.saving_enabled(device_id):
            volatile = self._volatile_store(device_id, create=True)
            return volatile.resume(device_id, event_limit=event_limit)
        return self._continuity.resume(device_id, event_limit=event_limit)

    def events_for_thread(self, thread_id, *, after_sequence=0, limit=100):
        return self._store_for_thread(thread_id).events_for_thread(
            thread_id, after_sequence=after_sequence, limit=limit,
        )

    def conversation_history(self, thread_id, *, limit=16):
        return self._store_for_thread(thread_id).conversation_history(thread_id, limit=limit)

    def list_threads(self, query='', *, limit=50, include_closed=False, kind=None, project_id=None, workspace_id=None):
        rows = self._continuity.list_threads(
            query, limit=limit, include_closed=include_closed, kind=kind,
            project_id=project_id, workspace_id=workspace_id,
        )
        device_id = self._request_device_id()
        volatile = self._volatile_store(device_id) if device_id else None
        if volatile is not None:
            rows += volatile.list_threads(
                query, limit=limit, include_closed=include_closed, kind=kind,
                project_id=project_id, workspace_id=workspace_id,
            )
        rows.sort(key=lambda item: (item.get('updated_at') or '', item.get('id') or ''), reverse=True)
        return rows[:max(1, min(int(limit), 200))]

    def sync(self, device_id, *, limit=200, after_sequence=None):
        volatile = self._volatile_store(device_id)
        if volatile is not None and volatile.active_for_device(device_id) is not None:
            return volatile.sync(device_id, limit=limit, after_sequence=after_sequence)
        if not self.saving_enabled(device_id):
            return self.resume(device_id, event_limit=limit)
        return self._continuity.sync(device_id, limit=limit, after_sequence=after_sequence)

    def update_context(self, thread_id, patch, *, replace=False):
        return self._store_for_thread(thread_id).update_context(thread_id, patch, replace=replace)

    def rename_thread(self, thread_id, title):
        return self._store_for_thread(thread_id).rename_thread(thread_id, title)

    def update_history_metadata(self, thread_id, **kwargs):
        return self._store_for_thread(thread_id).update_history_metadata(thread_id, **kwargs)

    def organize_thread(self, thread_id, *, kind, target_id=None):
        return self._store_for_thread(thread_id).organize_thread(thread_id, kind=kind, target_id=target_id)

    def archive_thread(self, thread_id):
        return self._store_for_thread(thread_id).archive_thread(thread_id)

    def restore_thread(self, thread_id):
        return self._store_for_thread(thread_id).restore_thread(thread_id)

    def close_thread(self, thread_id):
        return self._store_for_thread(thread_id).close_thread(thread_id)

    def delete_thread(self, thread_id):
        return self._store_for_thread(thread_id).delete_thread(thread_id)

    def export_thread(self, thread_id):
        return self._store_for_thread(thread_id).export_thread(thread_id)

    def delete_all_threads(self):
        deleted = self._continuity.delete_all_threads()
        with self._lock:
            stores = list(self._volatile_stores.values())
        for store in stores:
            deleted += store.delete_all_threads()
        return deleted

    def close(self):
        with self._lock:
            stores = list(self._volatile_stores.values())
            self._volatile_stores.clear()
        for store in stores:
            store.close()
