import json
from types import SimpleNamespace

import pytest
import requests

from models.governed_router import GovernedModelRouter
from models.router import InvalidModelResponse, StreamingInterrupted
from agent.executor import ExecutionCancelled


def settings():
    return SimpleNamespace(
        ai_provider='local', cloud_runtime_enabled=False, hosted_runtime=False,
        local_ai_explicit=True, local_ai_url='https://local.test/v1', local_ai_model='m',
        self_hosted_ai_url='https://local.test/v1', self_hosted_ai_api_key='', self_hosted_ai_model='m',
        model_fallback_providers=(), model_disabled_providers=(), model_request_timeout_seconds=1,
        model_health_timeout_seconds=.5, model_retry_attempts=1, model_retry_backoff_seconds=0,
        model_max_failovers=0, model_local_first=True, allow_external_for_sensitive=False,
        openrouter_api_key='', openrouter_model='', openai_api_key='', openai_base_url='',
        openai_model='', gemini_api_key='', gemini_base_url='', gemini_model='', embedding_model='e',
        model_max_response_bytes=128,
    )


class StreamResponse:
    status_code = 200
    headers = {}

    def __init__(self, lines):
        self.lines = iter(lines)
        self.closed = False

    def iter_lines(self, decode_unicode=False):
        yield from self.lines

    def close(self):
        self.closed = True


def event(payload):
    return ('data: ' + json.dumps(payload)).encode()


def test_governed_stream_emits_deltas_and_records_usage(monkeypatch):
    response = StreamResponse([
        event({'choices': [{'delta': {'content': 'Hello'}}]}),
        event({'choices': [{'delta': {'content': ' Vishnu.'}}]}),
        event({'choices': [], 'usage': {'prompt_tokens': 8, 'completion_tokens': 3, 'total_tokens': 11}}),
        b'data: [DONE]',
    ])
    calls = []

    def request(method, url, **kwargs):
        calls.append((method, url, kwargs))
        return response

    monkeypatch.setattr(requests, 'request', request)
    router = GovernedModelRouter(settings())
    deltas = []
    answer = router.chat_stream('hello', on_delta=deltas.append)

    assert answer == 'Hello Vishnu.'
    assert deltas == ['Hello', ' Vishnu.']
    assert calls[0][2]['json']['stream'] is True
    assert calls[0][2]['headers']['Accept'] == 'text/event-stream'
    assert response.closed
    generation = router.status()['w8']['recent_generations'][-1]
    assert generation['output_tokens'] == 3
    assert generation['total_tokens'] == 11


def test_stream_failure_after_visible_delta_is_recorded_and_not_retried(monkeypatch):
    response = StreamResponse([
        event({'choices': [{'delta': {'content': 'Partial'}}]}),
    ])

    def broken_lines(decode_unicode=False):
        yield event({'choices': [{'delta': {'content': 'Partial'}}]})
        raise requests.Timeout('provider stopped')

    response.iter_lines = broken_lines
    calls = []
    monkeypatch.setattr(requests, 'request', lambda *a, **k: calls.append((a, k)) or response)
    router = GovernedModelRouter(settings())
    deltas = []

    with pytest.raises(StreamingInterrupted):
        router.chat_stream('hello', on_delta=deltas.append)

    assert deltas == ['Partial']
    assert len(calls) == 1
    assert response.closed
    generation = router.status()['w8']['recent_generations'][-1]
    assert generation['result'] == 'failed'
    assert generation['error_code'] == 'malformed_response'


def test_streaming_response_limit_is_enforced(monkeypatch):
    response = StreamResponse([b'data: ' + b' ' * (64 * 1024)])
    monkeypatch.setattr(requests, 'request', lambda *a, **k: response)
    router = GovernedModelRouter(settings())

    with pytest.raises(InvalidModelResponse, match='size limit'):
        router.chat_stream('hello', on_delta=lambda _delta: None)

    assert response.closed


def test_stream_callback_cancellation_remains_canonical_cancellation(monkeypatch):
    response = StreamResponse([event({'choices': [{'delta': {'content': 'first'}}]})])
    monkeypatch.setattr(requests, 'request', lambda *a, **k: response)
    router = GovernedModelRouter(settings())

    def cancel(_delta):
        raise ExecutionCancelled('owner cancelled')

    with pytest.raises(ExecutionCancelled, match='owner cancelled'):
        router.chat_stream('hello', on_delta=cancel)

    assert response.closed
