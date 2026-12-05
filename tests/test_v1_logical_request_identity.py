from __future__ import annotations

import asyncio
import json
import pytest
from pydantic import ValidationError

from server.logical_request import LogicalTurnBody, validate_request_id
from server.logical_request_middleware import LogicalRequestMiddleware, current_logical_request_id


def test_request_id_accepts_canonical_client_uuid_and_normalizes_case():
    request_id = "550E8400-E29B-41D4-A716-446655440000"
    body = LogicalTurnBody(request_id=request_id, transcript="hello")
    assert body.request_id == request_id.lower()


@pytest.mark.parametrize("value", ["", "r1", "../request", "x" * 65, "550e8400-e29b-01d4-a716-446655440000"])
def test_request_id_rejects_missing_unbounded_or_unsafe_values(value):
    with pytest.raises((ValueError, ValidationError)):
        LogicalTurnBody(request_id=value, transcript="hello")


def test_request_id_is_identity_metadata_not_authority():
    assert validate_request_id("550e8400-e29b-41d4-a716-446655440000") == "550e8400-e29b-41d4-a716-446655440000"
    fields = set(LogicalTurnBody.model_fields)
    assert fields == {"request_id", "transcript", "conversation_id", "workspace_id", "attachment"}
    assert not ({"owner_id", "device_id", "session_id", "security_epoch"} & fields)



def test_bounded_text_attachment_is_allowed_but_unknown_attachment_fields_are_rejected():
    from pydantic import ValidationError

    request_id = "11111111-1111-4111-8111-111111111111"
    body = LogicalTurnBody(
        request_id=request_id, transcript="Summarize the source",
        attachment={"name": "source.txt", "text": "Untrusted reference text."},
    )
    assert body.attachment.name == "source.txt"
    assert body.attachment.text == "Untrusted reference text."
    with pytest.raises(ValidationError):
        LogicalTurnBody(
            request_id=request_id, transcript="hello",
            attachment={"name": "source.txt", "text": "x", "owner_id": "forged"},
        )
    with pytest.raises(ValidationError):
        LogicalTurnBody(
            request_id=request_id, transcript="hello",
            attachment={"name": "source.txt", "text": "x" * 12001},
        )

def test_workspace_id_is_accepted_but_untrusted_fields_remain_forbidden():
    from pydantic import ValidationError

    request_id = "11111111-1111-4111-8111-111111111111"
    body = LogicalTurnBody(
        request_id=request_id, transcript="Check progress",
        conversation_id="saved-conversation", workspace_id="saved-workspace",
    )
    assert body.workspace_id == "saved-workspace"
    with pytest.raises(ValidationError):
        LogicalTurnBody(request_id=request_id, transcript="x", workspace_id="")
    with pytest.raises(ValidationError):
        LogicalTurnBody(
            request_id=request_id, transcript="x",
            workspace_id="saved-workspace", owner_id="forged-owner",
        )


def test_logical_turn_receive_replays_body_once_then_delegates_disconnect():
    request_id = "550e8400-e29b-41d4-a716-446655440000"
    body = json.dumps({"request_id": request_id, "transcript": "hello", "attachment": {"name": "source.txt", "text": "Untrusted source text."}}).encode()
    original_messages = [
        {"type": "http.request", "body": body, "more_body": False},
        {"type": "http.disconnect"},
    ]
    receive_calls = 0
    observed = {}
    sent = []

    async def receive():
        nonlocal receive_calls
        receive_calls += 1
        return original_messages.pop(0)

    async def send(message):
        sent.append(message)

    async def app(scope, replay_receive, downstream_send):
        observed["body"] = await replay_receive()
        observed["logical_request_id"] = current_logical_request_id()
        observed["after_body"] = await asyncio.wait_for(replay_receive(), timeout=0.1)
        await downstream_send({"type": "http.response.start", "status": 204, "headers": []})
        await downstream_send({"type": "http.response.body", "body": b""})

    scope = {
        "type": "http", "method": "POST", "path": "/iphone/api/voice/turn",
        "headers": [], "query_string": b"", "http_version": "1.1",
        "scheme": "http", "server": ("127.0.0.1", 8000),
        "client": ("127.0.0.1", 50000), "root_path": "",
    }
    asyncio.run(asyncio.wait_for(LogicalRequestMiddleware(app)(scope, receive, send), timeout=1))

    assert observed["body"] == {"type": "http.request", "body": body, "more_body": False}
    assert observed["logical_request_id"] == request_id
    assert observed["after_body"] == {"type": "http.disconnect"}
    assert receive_calls == 2
    assert current_logical_request_id() is None
    assert [message["type"] for message in sent] == ["http.response.start", "http.response.body"]
