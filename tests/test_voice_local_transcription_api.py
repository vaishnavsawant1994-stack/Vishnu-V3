from __future__ import annotations

import asyncio
import io
import inspect
import wave
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from starlette.requests import Request

from security.request_context import TrustedRequestContext, reset_trusted_request, set_trusted_request
from server.conversation_voice_api import conversation_voice_router


class _Registry:
    def is_active(self, device_id):
        return device_id == "owner-device"

    def authorize(self, device_id, scope):
        return device_id == "owner-device" and scope == "ai:chat"


class _Executor:
    @staticmethod
    def cancel_turn(request_id):
        return {"request_id": request_id, "status": "cancelled"}


class _LocalSpeech:
    external = False

    def available(self):
        return True

    def transcribe(self, wav_bytes, *, filename="audio.wav", language=None):
        assert wav_bytes.startswith(b"RIFF")
        assert filename == "voice.wav"
        return [
            {"text": " Local voice marker", "language": "en"},
            {"text": " 8426 ", "language": "en"},
        ]


class _Decoder:
    @staticmethod
    def available():
        return True

    @staticmethod
    def probe(data, *, filename):
        return SimpleNamespace(has_audio=True, has_video=False, duration=1.0)

    @staticmethod
    def to_wav(data, *, filename):
        return _wav_bytes()


def _wav_bytes():
    output = io.BytesIO()
    with wave.open(output, "wb") as audio:
        audio.setnchannels(1)
        audio.setsampwidth(2)
        audio.setframerate(16000)
        audio.writeframes(b"\x00\x00" * 16000)
    return output.getvalue()


def _endpoint(router, path, method):
    return next(route.endpoint for route in router.routes if route.path == path and method in route.methods)


def _request(data=b"", *, content_type="audio/webm", filename="voice.webm"):
    headers = [
        (b"content-type", content_type.encode()),
        (b"x-audio-filename", filename.encode()),
    ]
    messages = [{"type": "http.request", "body": data, "more_body": False}]

    async def receive():
        if messages:
            return messages.pop(0)
        return {"type": "http.disconnect"}

    return Request(
        {
            "type": "http",
            "http_version": "1.1",
            "method": "POST",
            "scheme": "http",
            "path": "/iphone/api/voice/transcribe",
            "raw_path": b"/iphone/api/voice/transcribe",
            "query_string": b"",
            "headers": headers,
            "client": ("127.0.0.1", 123),
            "server": ("127.0.0.1", 8771),
        },
        receive=receive,
    )


def _call(endpoint, *args):
    token = set_trusted_request(TrustedRequestContext(device_id="owner-device", session_id="local-session"))
    try:
        result = endpoint(*args)
        return asyncio.run(result) if inspect.isawaitable(result) else result
    finally:
        reset_trusted_request(token)


def _router(*, direct_home=True):
    return conversation_voice_router(
        {"device_registry": _Registry(), "direct_home_enabled": direct_home},
        _Executor(),
    )


class _LocalOcrProvider:
    external = False

    def __init__(self):
        self.calls = []

    def extract(self, image_bytes, *, filename="image.png", access_class="owner"):
        self.calls.append((image_bytes, filename, access_class))
        return [{"text": "Private local screen text"}]


class _LocalOcrStore:
    ocr_provider = _LocalOcrProvider()
    ocr_available = True

    def __init__(self):
        self.calls = []

    def _image_segments(self, filename, image, access_class):
        self.calls.append((filename, image, access_class))
        return ([{"text": "Locally extracted screen words"}], b"sanitized pixels")


def _screen_request(data=b"x" * 64, *, content_type="image/png", filename="screen.png"):
    headers = [
        (b"content-type", content_type.encode()),
        (b"x-screen-filename", filename.encode()),
    ]
    messages = [{"type": "http.request", "body": data, "more_body": False}]

    async def receive():
        if messages:
            return messages.pop(0)
        return {"type": "http.disconnect"}

    return Request(
        {
            "type": "http", "http_version": "1.1", "method": "POST", "scheme": "http",
            "path": "/iphone/api/voice/screen-ocr", "raw_path": b"/iphone/api/voice/screen-ocr",
            "query_string": b"", "headers": headers, "client": ("127.0.0.1", 123),
            "server": ("127.0.0.1", 8771),
        },
        receive=receive,
    )


def test_local_voice_status_and_transcription_are_authenticated_and_transient(monkeypatch):
    import file_intelligence

    monkeypatch.setattr(file_intelligence, "discover_local_speech_provider", lambda: _LocalSpeech())
    monkeypatch.setattr(file_intelligence, "LocalMediaDecoder", _Decoder)
    router = _router()

    with pytest.raises(HTTPException) as unauthorized:
        asyncio.run(_endpoint(router, "/iphone/api/voice/local-status", "GET")())
    assert unauthorized.value.status_code == 401

    status = _call(_endpoint(router, "/iphone/api/voice/local-status", "GET"))
    assert status == {
        "available": True,
        "mode": "local",
        "max_duration_seconds": 30,
        "max_bytes": 10 * 1024 * 1024,
    }
    result = _call(_endpoint(router, "/iphone/api/voice/transcribe", "POST"), _request(b"recorded webm bytes" * 8))
    assert result == {"transcript": "Local voice marker 8426", "language": "en", "local_only": True}


def test_local_voice_rejects_bad_media_and_oversized_upload(monkeypatch):
    import file_intelligence

    monkeypatch.setattr(file_intelligence, "discover_local_speech_provider", lambda: _LocalSpeech())
    monkeypatch.setattr(file_intelligence, "LocalMediaDecoder", _Decoder)
    endpoint = _endpoint(_router(), "/iphone/api/voice/transcribe", "POST")

    with pytest.raises(HTTPException) as bad_type:
        _call(endpoint, _request(b"recorded webm bytes", content_type="application/json"))
    assert bad_type.value.status_code == 415
    with pytest.raises(HTTPException) as bad_name:
        _call(endpoint, _request(b"recorded webm bytes", filename="../../unsafe.webm"))
    assert bad_name.value.status_code == 415
    with pytest.raises(HTTPException) as too_large:
        _call(endpoint, _request(b"x" * (10 * 1024 * 1024 + 1)))
    assert too_large.value.status_code == 413

    monkeypatch.setattr(
        _Decoder,
        "probe",
        staticmethod(lambda data, *, filename: SimpleNamespace(has_audio=True, has_video=True, duration=1.0)),
    )
    with pytest.raises(HTTPException) as video_input:
        _call(endpoint, _request(b"recorded video plus audio" * 8))
    assert video_input.value.status_code == 415


def test_local_voice_endpoint_is_locked_out_without_direct_home(monkeypatch):
    import file_intelligence

    def unexpected_provider():
        raise AssertionError("production runtime must not discover a local Direct Home provider")

    monkeypatch.setattr(file_intelligence, "discover_local_speech_provider", unexpected_provider)
    router = _router(direct_home=False)
    status = _call(_endpoint(router, "/iphone/api/voice/local-status", "GET"))
    assert status["available"] is False
    assert status["mode"] == "unavailable"
    with pytest.raises(HTTPException) as production_lockout:
        _call(_endpoint(router, "/iphone/api/voice/transcribe", "POST"), _request(b"recorded webm bytes"))
    assert production_lockout.value.status_code == 404


def test_local_voice_unavailable_when_no_local_model_is_configured(monkeypatch):
    import file_intelligence

    monkeypatch.setattr(file_intelligence, "discover_local_speech_provider", lambda: None)
    monkeypatch.setattr(file_intelligence, "LocalMediaDecoder", _Decoder)
    router = _router()
    status = _call(_endpoint(router, "/iphone/api/voice/local-status", "GET"))
    assert status["available"] is False
    with pytest.raises(HTTPException) as unavailable:
        _call(_endpoint(router, "/iphone/api/voice/transcribe", "POST"), _request(b"recorded webm bytes" * 8))
    assert unavailable.value.status_code == 503


def test_local_screen_ocr_is_authenticated_local_and_non_persistent():
    store = _LocalOcrStore()
    router = conversation_voice_router(
        {"device_registry": _Registry(), "direct_home_enabled": True, "knowledge_store": store}, _Executor()
    )
    status_endpoint = _endpoint(router, "/iphone/api/voice/screen-status", "GET")
    ocr_endpoint = _endpoint(router, "/iphone/api/voice/screen-ocr", "POST")

    with pytest.raises(HTTPException) as unauthorized:
        asyncio.run(status_endpoint())
    assert unauthorized.value.status_code == 401
    with pytest.raises(HTTPException) as unauthorized_post:
        asyncio.run(ocr_endpoint(_screen_request()))
    assert unauthorized_post.value.status_code == 401
    assert _call(status_endpoint) == {"available": True, "mode": "local", "max_bytes": 5 * 1024 * 1024}
    result = _call(ocr_endpoint, _screen_request())
    assert result == {"text": "Locally extracted screen words", "local_only": True, "persisted": False}
    assert store.calls == [("screen.png", b"x" * 64, "private")]


def test_local_screen_ocr_rejects_bad_uploads_and_external_provider():
    store = _LocalOcrStore()
    router = conversation_voice_router(
        {"device_registry": _Registry(), "direct_home_enabled": True, "knowledge_store": store}, _Executor()
    )
    endpoint = _endpoint(router, "/iphone/api/voice/screen-ocr", "POST")
    for request in (
        _screen_request(content_type="application/json"),
        _screen_request(filename="../../screen.png"),
        _screen_request(data=b"x" * (5 * 1024 * 1024 + 1)),
        _screen_request(data=b"short"),
    ):
        with pytest.raises(HTTPException):
            _call(endpoint, request)
    assert store.calls == []

    store.ocr_provider.external = True
    with pytest.raises(HTTPException) as remote_provider:
        _call(endpoint, _screen_request())
    assert remote_provider.value.status_code == 503
    assert store.calls == []


def test_local_screen_ocr_is_locked_out_without_direct_home():
    router = conversation_voice_router({"device_registry": _Registry(), "direct_home_enabled": False}, _Executor())
    status = _call(_endpoint(router, "/iphone/api/voice/screen-status", "GET"))
    assert status == {"available": False, "mode": "unavailable", "max_bytes": 0}
    with pytest.raises(HTTPException) as production_lockout:
        _call(_endpoint(router, "/iphone/api/voice/screen-ocr", "POST"), _screen_request())
    assert production_lockout.value.status_code == 404


def test_local_screen_ocr_uses_real_image_sanitization_without_persisting(tmp_path):
    from PIL import Image
    from knowledge.store import KnowledgeStore

    provider = _LocalOcrProvider()
    store = KnowledgeStore(
        tmp_path / "knowledge.sqlite3", tmp_path / "objects", ocr_provider=provider
    )
    router = conversation_voice_router(
        {"device_registry": _Registry(), "direct_home_enabled": True, "knowledge_store": store}, _Executor()
    )
    endpoint = _endpoint(router, "/iphone/api/voice/screen-ocr", "POST")
    output = io.BytesIO()
    Image.new("RGB", (24, 16), (242, 240, 235)).save(output, format="PNG")

    result = _call(endpoint, _screen_request(output.getvalue()))

    assert result == {"text": "Private local screen text", "local_only": True, "persisted": False}
    assert len(provider.calls) == 1
    sanitized, filename, access_class = provider.calls[0]
    assert sanitized.startswith(b"\x89PNG\r\n\x1a\n")
    assert filename == "screen.png"
    assert access_class == "private"
    assert store.list() == []
