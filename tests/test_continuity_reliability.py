from __future__ import annotations

import sqlite3
from datetime import datetime, timedelta, timezone

import pytest

from devices.continuity import ContinuityService


def test_switching_to_older_thread_resets_device_cursor(tmp_path):
    service = ContinuityService(tmp_path / 'continuity.sqlite3')
    older = service.create_thread('Older', device_id='device-1')
    service.append(older, device_id='device-1', kind='user_message', payload={'text': 'old event'})
    assert service.sync('device-1')['events']

    newer = service.create_thread('Newer', device_id='device-1')
    service.append(newer, device_id='device-1', kind='user_message', payload={'text': 'new event'})
    assert service.sync('device-1')['events']

    service.set_active('device-1', older)
    switched = service.sync('device-1')
    assert switched['after_sequence'] == 0
    assert [event['payload']['text'] for event in switched['events']] == ['old event']


def test_conversation_reopens_after_service_restart_and_on_second_device(tmp_path):
    path = tmp_path / 'continuity.sqlite3'
    first = ContinuityService(path)
    thread = first.create_thread('Persistent conversation', device_id='browser-a')
    first.append(thread, device_id='browser-a', kind='user_message', payload={'text': 'question'})
    first.append(thread, device_id='browser-a', kind='assistant_message', payload={'text': 'answer'})

    restarted = ContinuityService(path)
    reopened = restarted.resume('browser-a', thread_id=thread, event_limit=20)
    second = restarted.resume('browser-b', thread_id=thread, event_limit=20)

    assert reopened['thread']['id'] == thread
    assert second['thread']['id'] == thread
    assert [event['kind'] for event in reopened['events']] == ['user_message', 'assistant_message']
    assert [event['payload']['text'] for event in second['events']] == ['question', 'answer']


def test_archive_removes_active_binding_but_preserves_export(tmp_path):
    service = ContinuityService(tmp_path / 'continuity.sqlite3')
    thread = service.create_thread('Archive me', device_id='device-1')
    service.append(thread, device_id='device-1', kind='user_message', payload={'text': 'keep'})

    assert service.archive_thread(thread) is True
    assert service.thread(thread)['closed_at'] is not None
    assert service.list_threads() == []
    assert service.list_threads(include_closed=True)[0]['id'] == thread
    exported = service.export_thread(thread)
    assert exported['conversation']['id'] == thread
    assert exported['events'][0]['payload']['text'] == 'keep'

    with pytest.raises(KeyError, match='archived'):
        service.resume('device-1', thread_id=thread)


def test_delete_removes_conversation_events_and_device_binding(tmp_path):
    service = ContinuityService(tmp_path / 'continuity.sqlite3')
    thread = service.create_thread('Delete me', device_id='device-1')
    service.append(thread, device_id='device-1', kind='user_message', payload={'text': 'remove'})

    assert service.delete_thread(thread) is True
    assert service.thread(thread) is None
    assert service.events_for_thread(thread) == []
    assert service.delete_thread(thread) is False

    resumed = service.resume('device-1')
    assert resumed['thread']['id'] != thread


def test_retention_expires_only_stale_personal_conversations(tmp_path):
    service = ContinuityService(tmp_path / 'continuity.sqlite3')
    stale = service.create_thread('Old personal chat', device_id='device-1')
    service.append(stale, device_id='device-1', kind='user_message', payload={'text': 'expire me'})
    project = service.create_thread('Project history', context={
        'conversation_kind': 'project', 'project_id': 'project-1',
    })
    service.append(project, device_id='device-2', kind='user_message', payload={'text': 'keep project record'})
    workspace = service.create_thread('Workspace history', context={
        'conversation_kind': 'workspace', 'workspace_id': 'workspace-1',
    })
    service.append(workspace, device_id='device-2', kind='user_message', payload={'text': 'keep workspace record'})
    recent = service.create_thread('Recent personal chat', device_id='device-1')
    service.append(recent, device_id='device-1', kind='user_message', payload={'text': 'keep recent chat'})

    cutoff_stamp = (datetime.now(timezone.utc) - timedelta(days=100)).isoformat()
    with sqlite3.connect(service.path) as con:
        con.execute('UPDATE continuity_threads SET updated_at=? WHERE id IN (?,?,?)',
                    (cutoff_stamp, stale, project, workspace))
    service.set_active('device-1', stale)

    assert service.expire_personal_conversations(older_than_days=90) == 1
    assert service.thread(stale) is None
    assert service.events_for_thread(stale) == []
    assert service.thread(project) is not None
    assert service.events_for_thread(project)[0]['payload']['text'] == 'keep project record'
    assert service.thread(workspace) is not None
    assert service.events_for_thread(workspace)[0]['payload']['text'] == 'keep workspace record'
    assert service.thread(recent) is not None
    with sqlite3.connect(service.path) as con:
        active = con.execute("SELECT active_thread_id FROM continuity_device_state WHERE device_id='device-1'").fetchone()[0]
    assert active is None, 'expired active conversation bindings must be cleared'
    with pytest.raises(ValueError, match='between 1 and 3650'):
        service.expire_personal_conversations(older_than_days=0)



def test_shared_memory_continuity_is_volatile():
    from uuid import uuid4

    uri = f'file:vishnu-volatile-{uuid4().hex}?mode=memory&cache=shared'
    service = ContinuityService(uri)
    try:
        thread_id = service.create_thread('Temporary chat', device_id='device-1')
        service.append(thread_id, device_id='device-1', kind='user_message', payload={'text': 'session only'})
        assert service.thread(thread_id)['title'] == 'Temporary chat'
        assert service.conversation_history(thread_id)[0]['content'] == 'session only'
    finally:
        service.close()

    restarted = ContinuityService(uri)
    try:
        assert restarted.thread(thread_id) is None
        assert restarted.list_threads() == []
    finally:
        restarted.close()
