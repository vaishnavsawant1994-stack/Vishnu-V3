from __future__ import annotations

import json
import sqlite3
from pathlib import Path
from uuid import uuid4

from agent.executor import AgentExecutor
from core.events import EventBus
from core.personal_ai_runtime import CanonicalTurnRuntime
from devices.continuity import ContinuityService
from memory.store import MemoryStore
from models.router import InvalidModelResponse
from security.request_context import TrustedRequestContext, reset_trusted_request, set_trusted_request
from server.canonical_conversation_projection import CanonicalConversationProjection


class PreferencesRegistry:
    def __init__(self):
        self.values = {}

    def metadata(self, device_id):
        return dict(self.values.get(device_id, {}))

    def set_preferences(self, device_id, *, save):
        self.values[device_id] = {'ui.preferences': json.dumps({'privacy_save_conversations': save})}


class ReplyExecutor:
    approvals = None

    def chat(self, text, **kwargs):
        return f'Reply to: {text}'


def _trusted(device_id):
    return set_trusted_request(TrustedRequestContext(device_id, 'session-' + device_id, 0))


def test_opted_out_chat_uses_memory_only_continuity_and_turns(tmp_path: Path):
    registry = PreferencesRegistry()
    registry.set_preferences('device-a', save=False)
    persistent = ContinuityService(tmp_path / 'continuity.sqlite3')
    projection = CanonicalConversationProjection(persistent, device_registry=registry)
    runtime = CanonicalTurnRuntime(ReplyExecutor(), persistent, tmp_path / 'turns.sqlite3')
    token = _trusted('device-a')
    request_id = str(uuid4())
    try:
        conversation = projection.create_thread('Temporary chat', device_id='device-a')
        reply = runtime.chat(
            'private prompt never persisted', request_id=request_id, device_id='device-a',
            session_id='session-device-a', surface='iphone-pwa', conversation_id=conversation,
            continuity_override=projection, persist_conversation=False,
        )
        assert reply == 'Reply to: private prompt never persisted'
        assert runtime.turn(request_id)['status'] == 'completed'
        assert projection.conversation_history(conversation) == [
            {'role': 'user', 'content': 'private prompt never persisted'},
            {'role': 'assistant', 'content': 'Reply to: private prompt never persisted'},
        ]
        assert persistent.thread(conversation) is None
        with sqlite3.connect(tmp_path / 'turns.sqlite3') as con:
            assert con.execute('SELECT COUNT(*) FROM canonical_turns').fetchone()[0] == 0
        assert [item['id'] for item in projection.list_threads()] == [conversation]
    finally:
        reset_trusted_request(token)
        projection.close()

    restarted_turns = CanonicalTurnRuntime(ReplyExecutor(), persistent, tmp_path / 'turns.sqlite3')
    assert restarted_turns.turn(request_id) is None
    reset = set_trusted_request(TrustedRequestContext('device-a', 'session-device-a', 0))
    try:
        assert projection.thread(conversation) is None
    finally:
        reset_trusted_request(reset)


def test_opted_out_chat_from_saved_thread_clones_context_without_old_messages(tmp_path: Path):
    registry = PreferencesRegistry()
    registry.set_preferences('device-a', save=False)
    persistent = ContinuityService(tmp_path / 'continuity.sqlite3')
    saved_id = persistent.create_thread('Saved Project chat', device_id='device-a', context={'conversation_kind': 'project', 'project_id': 'project-a'})
    persistent.append(saved_id, device_id='device-a', kind='user_message', payload={'text': 'old saved message'})
    projection = CanonicalConversationProjection(persistent, device_registry=registry)
    runtime = CanonicalTurnRuntime(ReplyExecutor(), persistent, tmp_path / 'turns.sqlite3')
    token = _trusted('device-a')
    try:
        request_id = str(uuid4())
        runtime.chat(
            'new temporary message', request_id=request_id, device_id='device-a',
            session_id='session-device-a', surface='iphone-pwa', conversation_id=saved_id,
            continuity_override=projection, persist_conversation=False,
        )
        active = runtime.turn(request_id)['conversation_id']
        assert active != saved_id
        assert projection.thread(active)['context'] == {'conversation_kind': 'project', 'project_id': 'project-a'}
        assert [item['content'] for item in projection.conversation_history(active)] == [
            'new temporary message', 'Reply to: new temporary message',
        ]
        assert [item['content'] for item in persistent.conversation_history(saved_id)] == ['old saved message']
    finally:
        reset_trusted_request(token)
        projection.close()


def test_session_only_conversations_are_isolated_to_the_trusted_device(tmp_path: Path):
    registry = PreferencesRegistry()
    registry.set_preferences('device-a', save=False)
    registry.set_preferences('device-b', save=False)
    persistent = ContinuityService(tmp_path / 'continuity.sqlite3')
    projection = CanonicalConversationProjection(persistent, device_registry=registry)
    token = _trusted('device-a')
    try:
        conversation = projection.create_thread('Private local chat', device_id='device-a')
    finally:
        reset_trusted_request(token)
    token = _trusted('device-b')
    try:
        assert projection.thread(conversation) is None
        assert projection.list_threads() == []
    finally:
        reset_trusted_request(token)
        projection.close()


def test_emergency_stop_cancels_volatile_no_save_turns(tmp_path: Path):
    runtime = CanonicalTurnRuntime(ReplyExecutor(), ContinuityService(tmp_path / 'continuity.sqlite3'), tmp_path / 'turns.sqlite3')
    runtime._claim_started(
        volatile=True, continuity_store=runtime.continuity, request_id='ephemeral-active',
        owner_id='owner', conversation_id='ephemeral-chat', device_id='device-a',
        session_id='session-device-a', surface='iphone-pwa', input_modality='text',
        privacy_level='normal', risk_level='low', user_text='private in-memory turn',
    )
    assert runtime.cancel_active_turns(reason='emergency_stop') == 1
    assert runtime.turn('ephemeral-active')['status'] == 'cancelled'
    assert runtime.cancel_active_turns(reason='emergency_stop') == 0
    with sqlite3.connect(tmp_path / 'turns.sqlite3') as con:
        assert con.execute('SELECT COUNT(*) FROM canonical_turns').fetchone()[0] == 0


def test_device_and_session_revocation_cancel_only_matching_volatile_turns(tmp_path: Path):
    runtime = CanonicalTurnRuntime(ReplyExecutor(), ContinuityService(tmp_path / 'continuity.sqlite3'), tmp_path / 'turns.sqlite3')
    for request_id, device_id, session_id in (
        ('ephemeral-a', 'device-a', 'session-a'), ('ephemeral-b', 'device-b', 'session-b'),
    ):
        runtime._claim_started(
            volatile=True, continuity_store=runtime.continuity, request_id=request_id,
            owner_id='owner', conversation_id='ephemeral-' + request_id,
            device_id=device_id, session_id=session_id, surface='iphone-pwa',
            input_modality='text', privacy_level='normal', risk_level='low', user_text='private',
        )
    assert runtime.cancel_device_turns('device-a') == 1
    assert runtime.turn('ephemeral-a')['status'] == 'cancelled'
    assert runtime.turn('ephemeral-b')['status'] == 'started'
    assert runtime.cancel_session_turns('session-b') == 1
    assert runtime.turn('ephemeral-b')['status'] == 'cancelled'


def test_no_save_chat_does_not_copy_prompt_into_durable_p10_goal_ledger(tmp_path: Path):
    class Autonomy:
        goals = []

        def create_goal(self, text, **kwargs):
            self.goals.append(text)
            raise AssertionError('no-save chat must not create durable planning records')

    registry = PreferencesRegistry()
    registry.set_preferences('device-a', save=False)
    continuity = ContinuityService(tmp_path / 'continuity.sqlite3')
    projection = CanonicalConversationProjection(continuity, device_registry=registry)
    runtime = CanonicalTurnRuntime(ReplyExecutor(), continuity, tmp_path / 'turns.sqlite3')
    autonomy = Autonomy()
    runtime.attach_autonomy(autonomy)
    token = _trusted('device-a')
    try:
        conversation = projection.create_thread('Temporary chat', device_id='device-a')
        reply = runtime.chat(
            'Research these companies, verify them, and prepare a report.',
            request_id=str(uuid4()), device_id='device-a', session_id='session-device-a',
            surface='iphone-pwa', conversation_id=conversation,
            continuity_override=projection, persist_conversation=False,
        )
        assert reply.startswith('Reply to:')
        assert autonomy.goals == []
    finally:
        reset_trusted_request(token)
        projection.close()


def test_real_agent_executor_keeps_opted_out_chat_out_of_memory_store_and_events(tmp_path: Path):
    class Models:
        def chat(self, prompt, **kwargs):
            return 'A temporary response.'

    events = EventBus()
    persistent = ContinuityService(tmp_path / 'continuity.sqlite3', events=events)
    registry = PreferencesRegistry()
    registry.set_preferences('device-a', save=False)
    projection = CanonicalConversationProjection(persistent, device_registry=registry)
    memory = MemoryStore(tmp_path / 'assistant.sqlite3')
    executor = AgentExecutor(models=Models(), tools=object(), memory=memory, events=events)
    class PlannerFallback:
        def plan(self, *args, **kwargs):
            raise InvalidModelResponse('exercise ordinary chat fallback')

    executor.planner = PlannerFallback()
    runtime = CanonicalTurnRuntime(executor, persistent, tmp_path / 'turns.sqlite3', events=events)
    conversation_events = []
    events.subscribe('conversation.user', lambda event: conversation_events.append(event))
    events.subscribe('conversation.assistant', lambda event: conversation_events.append(event))
    token = _trusted('device-a')
    try:
        conversation = projection.create_thread('Temporary chat', device_id='device-a')
        runtime.chat(
            'temporary prompt in browser', request_id=str(uuid4()), device_id='device-a',
            session_id='session-device-a', surface='iphone-pwa', conversation_id=conversation,
            continuity_override=projection, persist_conversation=False,
        )
        assert memory.recent_messages(20, conversation_id=conversation) == []
        assert conversation_events == []
        assert [row['content'] for row in projection.conversation_history(conversation)] == [
            'temporary prompt in browser', 'A temporary response.',
        ]
        with sqlite3.connect(memory.path) as con:
            assert con.execute('SELECT COUNT(*) FROM messages').fetchone()[0] == 0
    finally:
        reset_trusted_request(token)
        projection.close()
