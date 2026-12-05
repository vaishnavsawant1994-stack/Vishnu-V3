from __future__ import annotations

import time
from types import SimpleNamespace

import pytest

from agent.executor import AgentExecutor, ConfirmationRequired
from core.events import EventBus
from desktop.operator_context import OperatorRequestContext, reset_operator_request, set_operator_request
from devices.registry import DeviceRegistry
from memory.store import MemoryStore
from tools.registry import Risk, Tool, ToolRegistry


class Models:
    def chat(self, *args, **kwargs):
        return "done"


class Planner:
    def plan(self, *args, **kwargs):
        return {"steps": [{"tool": "computer_execute", "parameters": {"goal": "inspect the approved test window"}}]}


def setup(tmp_path):
    devices = DeviceRegistry(tmp_path / "devices.sqlite3")
    device, _token = devices.enroll("Owner computer", "web-pwa")
    devices.set_permissions(device["id"], devices.OWNER_SCOPES)
    tools = ToolRegistry(SimpleNamespace(data_dir=tmp_path, autonomy_mode="ask"))
    tools.device_registry = devices
    tools.register(Tool(
        "computer_execute",
        "Run an exact owner-approved computer plan",
        lambda _params: {"verified": True},
        Risk.EXTERNAL_SIDE_EFFECT,
        requires_trusted_context=True,
        requires_reauth=True,
        verification_required=True,
    ))
    executor = AgentExecutor(
        models=Models(),
        tools=tools,
        memory=MemoryStore(tmp_path / "memory.sqlite3"),
        events=EventBus(),
    )
    executor.planner = Planner()
    return devices, device, tools, executor


def context_for(device_id):
    return OperatorRequestContext("owner", device_id, "session-1", 4, "conversation-1")


def test_computer_control_is_not_granted_by_default_and_can_be_enabled_per_device(tmp_path):
    devices, device, tools, _executor = setup(tmp_path)
    assert not tools.computer_control_enabled
    tools.set_computer_control_enabled(True)
    assert "computer:control" in devices.AVAILABLE_OWNER_SCOPES
    assert "computer:control" not in devices.permissions(device["id"])["scopes"]
    assert not devices.authorize(device["id"], "computer:control")

    devices.set_permissions(device["id"], [*devices.OWNER_SCOPES, "computer:control"])
    assert devices.authorize(device["id"], "computer:control")
    restored = DeviceRegistry(tmp_path / "devices.sqlite3")
    assert restored.authorize(device["id"], "computer:control")

    token = set_operator_request(context_for(device["id"]))
    try:
        decision = tools.authorize(tools.get("computer_execute"), parameters={"goal": "test"})
    finally:
        reset_operator_request(token)
    assert not decision.allowed and decision.requires_confirmation

    devices.set_permissions(device["id"], devices.OWNER_SCOPES)
    assert not devices.authorize(device["id"], "computer:control")


def test_computer_control_is_off_by_default_and_persists_per_local_computer(tmp_path):
    _devices, _device, tools, _executor = setup(tmp_path)
    assert tools.computer_control_enabled is False
    tools.set_computer_control_enabled(True)
    reopened = ToolRegistry(SimpleNamespace(data_dir=tmp_path, autonomy_mode="ask"))
    assert reopened.computer_control_enabled is True
    reopened.set_computer_control_enabled(False)
    reopened_again = ToolRegistry(SimpleNamespace(data_dir=tmp_path, autonomy_mode="ask"))
    assert reopened_again.computer_control_enabled is False
    with pytest.raises(ValueError, match="boolean"):
        reopened_again.set_computer_control_enabled(1)


def test_device_without_computer_permission_is_hard_denied_without_creating_approval(tmp_path):
    devices, device, _tools, executor = setup(tmp_path)
    _tools.set_computer_control_enabled(True)
    token = set_operator_request(context_for(device["id"]))
    try:
        with pytest.raises(PermissionError, match="not enabled for this trusted device"):
            executor.chat("Inspect this computer", device_id=device["id"], session_id="session-1", reauthenticated_at=time.time())
    finally:
        reset_operator_request(token)

    assert devices.authorize(device["id"], "computer:control") is False
    assert executor.approvals.list_pending(owner_id="owner", device_id=device["id"]) == []


def test_enabled_computer_action_still_requires_exact_action_approval(tmp_path):
    devices, device, _tools, executor = setup(tmp_path)
    _tools.set_computer_control_enabled(True)
    devices.set_permissions(device["id"], [*devices.OWNER_SCOPES, "computer:control"])
    token = set_operator_request(context_for(device["id"]))
    try:
        with pytest.raises(ConfirmationRequired) as pending:
            executor.chat("Inspect this computer", device_id=device["id"], session_id="session-1", reauthenticated_at=time.time())
    finally:
        reset_operator_request(token)

    assert pending.value.tool_name == "computer_execute"
    rows = executor.approvals.list_pending(owner_id="owner", device_id=device["id"])
    assert len(rows) == 1 and rows[0]["action"] == "computer_execute"


def test_revoked_computer_permission_invalidates_pending_approval(tmp_path):
    devices, device, _tools, executor = setup(tmp_path)
    _tools.set_computer_control_enabled(True)
    devices.set_permissions(device["id"], [*devices.OWNER_SCOPES, "computer:control"])
    token = set_operator_request(context_for(device["id"]))
    try:
        with pytest.raises(ConfirmationRequired) as pending:
            executor.chat("Inspect this computer", device_id=device["id"], session_id="session-1", reauthenticated_at=time.time())

        devices.set_permissions(device["id"], devices.OWNER_SCOPES)
        with pytest.raises(PermissionError, match="not enabled for this trusted device"):
            executor.approve(
                pending.value.approval_id,
                owner_id="owner",
                device_id=device["id"],
                session_id="session-1",
                reauthenticated_at=time.time(),
            )
    finally:
        reset_operator_request(token)
