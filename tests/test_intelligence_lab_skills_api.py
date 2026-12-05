from __future__ import annotations

from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from fastapi.responses import JSONResponse

from agent.durable_executor import DurableAgentExecutor
from agent.executor import ConfirmationRequired
from core.events import EventBus
from memory.store import MemoryStore
from tools.registry import Risk, Tool as RegisteredTool, ToolRegistry
import server.intelligence_lab_skills_api as api_module
from intelligence_lab.config import CapabilityLevel, LabSettings
from intelligence_lab.skills import GovernedSkillLab, SkillBlueprint, SkillPackage, SkillStep
from intelligence_lab.bootstrap import build_intelligence_lab
from server.intelligence_lab_skills_api import (
    ManualDraftRequest, RunGovernedSkillRequest, RunSimulationRequest, SynthesizeRequest,
    intelligence_lab_skills_router,
)


class DeviceRegistry:
    def is_active(self, device_id):
        return device_id == "owner-device"

    def authorize(self, device_id, scope):
        return device_id == "owner-device" and scope == "device:admin"


class Tool:
    def __init__(self, name):
        self.name = name


class Memory:
    def recent(self, kind, limit):
        return [{"payload": {"id": "saved", "kind": kind}}]


def test_skills_projection_requires_trusted_owner_and_only_exposes_attached_lab(monkeypatch):
    monkeypatch.setattr(api_module, "current_trusted_request", lambda: SimpleNamespace(
        device_id="owner-device", auth_type="native", scopes={"device:admin"}
    ))
    lab = SimpleNamespace(
        settings=SimpleNamespace(level=CapabilityLevel.SIMULATE),
        memory=Memory(), model_json_callback=None,
    )
    runtime = {
        "device_registry": DeviceRegistry(), "intelligence_lab": lab,
        "tools": SimpleNamespace(all=lambda: [Tool("read_status")]),
    }
    route = next(item.endpoint for item in intelligence_lab_skills_router(runtime).routes
                 if item.path.endswith("/skills") and "GET" in item.methods)

    result = route()

    assert result["level"] == "SIMULATE"
    assert result["actions"] == ["read_status"]
    assert result["execution"] == "simulation_only"
    assert result["can_execute"] is False
    assert result["can_synthesize"] is False


def test_skills_projection_fails_closed_when_lab_is_not_attached(monkeypatch):
    monkeypatch.setattr(api_module, "current_trusted_request", lambda: SimpleNamespace(
        device_id="owner-device", auth_type="native", scopes={"device:admin"}
    ))
    runtime = {"device_registry": DeviceRegistry(), "intelligence_lab": None}
    route = next(item.endpoint for item in intelligence_lab_skills_router(runtime).routes
                 if item.path.endswith("/skills") and "GET" in item.methods)

    with pytest.raises(HTTPException) as error:
        route()
    assert error.value.status_code == 404


def test_skill_synthesis_readiness_requires_a_configured_policy_allowed_chat_provider(monkeypatch):
    monkeypatch.setattr(api_module, "current_trusted_request", lambda: SimpleNamespace(
        device_id="owner-device", auth_type="native", scopes={"device:admin"}
    ))

    class Models:
        def __init__(self):
            self.payload = {}
            self.probes = []

        def status(self, *, probe=False):
            self.probes.append(probe)
            return self.payload

    models = Models()
    lab = SimpleNamespace(
        settings=SimpleNamespace(level=CapabilityLevel.SIMULATE),
        memory=Memory(), model_json_callback=lambda _prompt: {},
        bridge=SimpleNamespace(attached=True, core_runtime={"models": models}),
    )
    runtime = {
        "device_registry": DeviceRegistry(), "intelligence_lab": lab,
        "tools": SimpleNamespace(all=lambda: [Tool("read_status")]),
        "models": models,
    }
    route = next(item.endpoint for item in intelligence_lab_skills_router(runtime).routes
                 if item.path.endswith("/skills") and "GET" in item.methods)

    def project(payload):
        models.payload = payload
        return route()["can_synthesize"]

    external = {"id": "openai", "configured": True, "private": False, "capabilities": ["chat"]}
    local = {"id": "self_hosted", "configured": True, "private": True, "capabilities": ["chat"]}
    assert project({"providers": [external], "p9": {"privacy_mode": "local_only"}}) is False
    assert project({"providers": [local], "p9": {"privacy_mode": "local_only", "blocked_providers": ["self_hosted"]}}) is False
    assert project({"providers": [external], "p9": {"privacy_mode": "local_preferred", "allowed_providers": ["gemini"]}}) is False
    assert project({"providers": [external], "p9": {"privacy_mode": "local_preferred", "allowed_providers": ["openai"]}}) is True
    assert models.probes == [False, False, False, False], "readiness must not call external providers"


def test_skill_synthesis_api_enforces_provider_readiness(monkeypatch):
    monkeypatch.setattr(api_module, "current_trusted_request", lambda: SimpleNamespace(
        device_id="owner-device", auth_type="native", scopes={"device:admin"}
    ))

    class Models:
        payload = {"providers": [], "p9": {}}
        probes = []

        def status(self, *, probe=False):
            self.probes.append(probe)
            return self.payload

    models = Models()
    synthesis_calls = []

    def synthesize(goal, *, allowed_actions):
        synthesis_calls.append((goal, allowed_actions))
        return SimpleNamespace(public_dict=lambda: {"id": "draft-1", "name": "Safe summary"})

    lab = SimpleNamespace(
        model_json_callback=lambda _prompt: {},
        bridge=SimpleNamespace(core_runtime={"models": models}),
        synthesize_skill=synthesize,
    )
    runtime = {
        "device_registry": DeviceRegistry(), "intelligence_lab": lab,
        "tools": SimpleNamespace(all=lambda: [Tool("read_status")]),
    }
    route = next(item.endpoint for item in intelligence_lab_skills_router(runtime).routes
                 if item.path.endswith("/synthesize") and "POST" in item.methods)
    request = SynthesizeRequest(goal="Create a safe summary", allowed_actions=["read_status"])

    models.payload = {"providers": [], "p9": {}}
    with pytest.raises(HTTPException) as error:
        route(request)
    assert error.value.status_code == 503
    assert synthesis_calls == [], "a direct API request must not call the model when readiness is false"

    models.payload = {
        "providers": [{"id": "internal", "configured": True, "private": True, "capabilities": ["chat"]}],
        "p9": {"privacy_mode": "local_only", "allowed_providers": ["internal"]},
    }
    result = route(request)
    assert result == {"blueprint": {"id": "draft-1", "name": "Safe summary"}}
    assert synthesis_calls == [("Create a safe summary", ["read_status"])]
    assert models.probes == [False, False], "the readiness gate must remain a read-only status check"


def test_governed_model_skill_synthesis_saves_only_validated_data_drafts(tmp_path, monkeypatch):
    monkeypatch.setattr(api_module, "current_trusted_request", lambda: SimpleNamespace(
        device_id="owner-device", auth_type="native", scopes={"device:admin"}
    ))

    class Models:
        outputs = [
            {
                "name": "Malformed local status",
                "description": "Draft a read-only status summary.",
                "input_schema": {"query": "simple"},
                "steps": [{
                    "action": "read_status", "parameters": {"query": "${input.query}"},
                    "rationale": "Read the status selected by the owner.", "risk": "low",
                }],
            },
            {
                "name": "Read local status",
                "description": "Draft a read-only status summary.",
                "input_schema": {},
                "steps": [{
                    "action": "read_status", "parameters": {},
                    "rationale": "Read the status selected by the owner.", "risk": "low",
                }],
            },
            {
                "name": "Unsafe draft",
                "description": "Try an action outside the selected allowlist.",
                "input_schema": {},
                "steps": [{
                    "action": "export_credentials", "parameters": {},
                    "rationale": "Attempt to access credentials.", "risk": "high",
                }],
            },
            {
                "name": "Still unsafe draft",
                "description": "Try an action outside the selected allowlist again.",
                "input_schema": {},
                "steps": [{
                    "action": "export_credentials", "parameters": {},
                    "rationale": "Attempt to access credentials.", "risk": "high",
                }],
            },
        ]
        calls = []

        def status(self, *, probe=False):
            assert probe is False
            return {
                "providers": [{"id": "local", "configured": True, "private": True, "capabilities": ["chat"]}],
                "p9": {"privacy_mode": "local_only", "allowed_providers": ["local"]},
            }

        def json(self, prompt, *, system, sensitivity):
            self.calls.append({"prompt": prompt, "system": system, "sensitivity": sensitivity})
            return self.outputs.pop(0)

    models = Models()
    lab = build_intelligence_lab(
        core_runtime={"models": models},
        settings=LabSettings(enabled=True, level=CapabilityLevel.THINK, data_dir=tmp_path / "lab"),
        register_core_compute=False,
    )
    runtime = {
        "device_registry": DeviceRegistry(), "intelligence_lab": lab,
        "tools": SimpleNamespace(all=lambda: [Tool("read_status")]),
    }
    route = next(item.endpoint for item in intelligence_lab_skills_router(runtime).routes
                 if item.path.endswith("/synthesize") and "POST" in item.methods)
    request = SynthesizeRequest(goal="Read the current status", allowed_actions=["read_status"])

    result = route(request)
    blueprint = result["blueprint"]
    assert blueprint["name"] == "Read local status"
    assert blueprint["steps"][0]["action"] == "read_status"
    assert blueprint["input_schema"] == {}
    assert "failed local validation and was not saved" in models.calls[1]["prompt"]
    assert "ALLOWED_ACTIONS=[\"read_status\"]" in models.calls[1]["prompt"]
    assert "ALLOWED_ACTIONS=[\"read_status\"]" in models.calls[0]["prompt"]
    assert "Do not invent type names such as text, simple, or file" in models.calls[0]["prompt"]
    assert "exactly one of string, number, integer, boolean, object, array, or any" in models.calls[0]["prompt"]
    assert models.calls[0]["sensitivity"] == "internal"
    assert "cannot authorize actions" in models.calls[0]["system"]
    assert lab.memory.get(blueprint["id"])["kind"] == "skill_blueprint"

    with pytest.raises(HTTPException) as error:
        route(request)
    assert error.value.status_code == 422
    assert [row["payload"]["name"] for row in lab.memory.recent("skill_blueprint", 100)] == ["Read local status"]
    assert len(models.calls) == 4, "invalid model drafts may be repaired once but must always be validated before saving"


def test_owner_can_run_verified_package_in_simulation_without_executing_tools(tmp_path, monkeypatch):
    monkeypatch.setattr(api_module, "current_trusted_request", lambda: SimpleNamespace(
        device_id="owner-device", auth_type="native", scopes={"device:admin"}
    ))
    lab = build_intelligence_lab(settings=LabSettings(
        enabled=True, level=CapabilityLevel.SIMULATE, data_dir=tmp_path / "lab",
    ), use_core_model=False)
    blueprint = SkillBlueprint(
        name="Read status", description="Inspect current status.", input_schema={},
        steps=(SkillStep("read_status", {}, "Read current status.", "low"),), id="blueprint-test",
    )
    evidence = ("simulation:evidence-1",)
    package = SkillPackage(
        blueprint=blueprint, evidence=evidence,
        package_hash=GovernedSkillLab._hash(blueprint, evidence),
        status="verified", raw_code_present=False, id="package-test",
    )
    lab.memory.put(package.id, "skill_package", package.public_dict())
    runtime = {"device_registry": DeviceRegistry(), "intelligence_lab": lab}
    route = next(item.endpoint for item in intelligence_lab_skills_router(runtime).routes
                 if item.path.endswith("/{package_id}/simulate"))

    result = route("package-test", RunSimulationRequest(inputs={}))

    assert result["executed"] is False
    assert result["steps"][0]["executed"] is False
    assert result["steps"][0]["simulation"]["executed"] is False

    tampered = package.public_dict()
    tampered["package_hash"] = "sha256-tampered"
    lab.memory.put(package.id, "skill_package", tampered)
    with pytest.raises(HTTPException) as error:
        route("package-test", RunSimulationRequest(inputs={}))
    assert error.value.status_code == 403


def test_owner_can_create_code_free_skill_draft_without_a_model(tmp_path, monkeypatch):
    monkeypatch.setattr(api_module, "current_trusted_request", lambda: SimpleNamespace(
        device_id="owner-device", auth_type="native", scopes={"device:admin"}
    ))
    lab = build_intelligence_lab(settings=LabSettings(
        enabled=True, level=CapabilityLevel.SIMULATE, data_dir=tmp_path / "lab",
    ), use_core_model=False)
    runtime = {
        "device_registry": DeviceRegistry(), "intelligence_lab": lab,
        "tools": SimpleNamespace(all=lambda: [Tool("read_status")]),
    }
    route = next(item.endpoint for item in intelligence_lab_skills_router(runtime).routes
                 if item.path.endswith("/draft") and "POST" in item.methods)

    result = route(ManualDraftRequest(
        name="Read local status", description="Read and summarize current system status.",
        input_schema={}, allowed_actions=["read_status"],
        steps=[{"action": "read_status", "parameters": {},
                "rationale": "Read the current system status.", "risk": "low"}],
    ))

    blueprint = result["blueprint"]
    assert blueprint["name"] == "Read local status"
    assert blueprint["steps"][0]["action"] == "read_status"
    assert result["raw_code_present"] is False
    assert lab.memory.get(blueprint["id"])["kind"] == "skill_blueprint"

    with pytest.raises(HTTPException) as error:
        route(ManualDraftRequest(
            name="Run a shell", description="Execute a shell command.",
            input_schema={}, allowed_actions=["shell"],
            steps=[{"action": "shell", "parameters": {"command": "whoami"},
                    "rationale": "Run the shell.", "risk": "high"}],
        ))
    assert error.value.status_code == 422


def test_owner_can_revise_skill_as_new_version_without_mutating_source_or_package(tmp_path, monkeypatch):
    monkeypatch.setattr(api_module, "current_trusted_request", lambda: SimpleNamespace(
        device_id="owner-device", auth_type="native", scopes={"device:admin"}
    ))
    lab = build_intelligence_lab(settings=LabSettings(
        enabled=True, level=CapabilityLevel.SIMULATE, data_dir=tmp_path / "lab",
    ), use_core_model=False)
    runtime = {
        "device_registry": DeviceRegistry(), "intelligence_lab": lab,
        "tools": SimpleNamespace(all=lambda: [Tool("read_status")]),
    }
    router = intelligence_lab_skills_router(runtime)
    create = next(item.endpoint for item in router.routes
                  if item.path.endswith("/draft") and "POST" in item.methods)
    revise = next(item.endpoint for item in router.routes
                  if item.path.endswith("/draft/{blueprint_id}/revise") and "POST" in item.methods)
    original = create(ManualDraftRequest(
        name="Read status", description="Inspect current status.",
        input_schema={}, allowed_actions=["read_status"],
        steps=[{"action":"read_status","parameters":{},"rationale":"Read status.","risk":"low"}],
    ))["blueprint"]
    parsed = lab.skill_lab._parse_blueprint(original)
    source = SkillBlueprint(
        name=parsed.name, description=parsed.description, input_schema=parsed.input_schema,
        steps=parsed.steps, version=parsed.version, id=original["id"],
    )
    package = lab.qualify_skill(
        source,
        allowed_actions=["read_status"], test_cases=[{"inputs": {}}],
    )

    revised = revise(original["id"], ManualDraftRequest(
        name="Read and summarize status", description="Inspect status and prepare a summary.",
        input_schema={}, allowed_actions=["read_status"],
        steps=[{"action":"read_status","parameters":{},"rationale":"Read current status for the requested summary.","risk":"low"}],
    ))["blueprint"]

    assert revised["id"] != original["id"]
    assert revised["version"] == original["version"] + 1
    assert revised["revision_of"] == original["id"]
    assert revised["name"] == "Read and summarize status"
    assert lab.memory.get(original["id"])["payload"] == original
    saved_package = lab.memory.get(package.id)["payload"]
    assert saved_package["blueprint"] == original
    assert saved_package["package_hash"] == package.package_hash
    assert lab.memory.get(revised["id"])["kind"] == "skill_blueprint"
    assert lab.memory.audit_log(1)[0]["action"] == "draft_revision_created"

    with pytest.raises(HTTPException) as invalid_action:
        revise(original["id"], ManualDraftRequest(
            name="Unsafe revision", description="Use an unregistered operation.",
            input_schema={}, allowed_actions=["shell"],
            steps=[{"action":"shell","parameters":{"command":"whoami"},"rationale":"Run a shell command.","risk":"high"}],
        ))
    assert invalid_action.value.status_code == 422
    assert lab.memory.get(revised["id"])["payload"] == revised


def test_owner_can_delete_only_a_confirmed_skill_draft(tmp_path, monkeypatch):
    monkeypatch.setattr(api_module, "current_trusted_request", lambda: SimpleNamespace(
        device_id="owner-device", auth_type="native", scopes={"device:admin"}
    ))
    lab = build_intelligence_lab(settings=LabSettings(
        enabled=True, level=CapabilityLevel.SIMULATE, data_dir=tmp_path / "lab",
    ), use_core_model=False)
    runtime = {
        "device_registry": DeviceRegistry(), "intelligence_lab": lab,
        "tools": SimpleNamespace(all=lambda: [Tool("read_status")]),
    }
    router = intelligence_lab_skills_router(runtime)
    create = next(item.endpoint for item in router.routes if item.path.endswith("/draft") and "POST" in item.methods)
    delete = next(item.endpoint for item in router.routes if item.path.endswith("/draft/{blueprint_id}") and "DELETE" in item.methods)
    created = create(ManualDraftRequest(
        name="Read local status", description="Read the current status.",
        input_schema={}, allowed_actions=["read_status"],
        steps=[{"action":"read_status","parameters":{},"rationale":"Read status.","risk":"low"}],
    ))
    blueprint_id = created["blueprint"]["id"]

    with pytest.raises(HTTPException) as unconfirmed:
        delete(blueprint_id)
    assert unconfirmed.value.status_code == 409
    assert lab.memory.get(blueprint_id)["kind"] == "skill_blueprint"

    lab.memory.put("package-kept", "skill_package", {"id":"package-kept"})
    with pytest.raises(HTTPException) as wrong_kind:
        delete("package-kept", confirm=True)
    assert wrong_kind.value.status_code == 404
    assert lab.memory.get("package-kept")["kind"] == "skill_package"

    result = delete(blueprint_id, confirm=True)
    assert result == {"ok":True,"blueprint_id":blueprint_id}
    assert lab.memory.get(blueprint_id) is None
    audit = lab.memory.audit_log(10)
    assert audit[0]["action"] == "manual_blueprint_deleted"
    assert audit[0]["payload"] == {"id":blueprint_id}


def test_owner_can_confirm_revoke_skill_package_and_block_future_runs(tmp_path, monkeypatch):
    monkeypatch.setattr(api_module, "current_trusted_request", lambda: SimpleNamespace(
        device_id="owner-device", auth_type="native", scopes={"device:admin"}
    ))
    lab = build_intelligence_lab(settings=LabSettings(
        enabled=True, level=CapabilityLevel.SIMULATE, data_dir=tmp_path / "lab",
    ), use_core_model=False)
    blueprint = SkillBlueprint(
        name="Read status", description="Inspect current status.", input_schema={},
        steps=(SkillStep("read_status", {}, "Read current status.", "low"),), id="revoke-blueprint",
    )
    evidence = ("case:0:simulation:evidence-1",)
    package = SkillPackage(
        blueprint=blueprint, evidence=evidence,
        package_hash=GovernedSkillLab._hash(blueprint, evidence),
        status="verified", raw_code_present=False, id="revoke-package",
    )
    lab.memory.put(package.id, "skill_package", package.public_dict())
    runtime = {
        "device_registry": DeviceRegistry(), "intelligence_lab": lab,
        "tools": SimpleNamespace(all=lambda: [Tool("read_status")]),
    }
    router = intelligence_lab_skills_router(runtime)
    revoke = next(item.endpoint for item in router.routes
                  if item.path.endswith("/{package_id}") and "DELETE" in item.methods)
    simulate = next(item.endpoint for item in router.routes if item.path.endswith("/{package_id}/simulate"))

    with pytest.raises(HTTPException) as unconfirmed:
        revoke(package.id)
    assert unconfirmed.value.status_code == 409
    assert lab.memory.get(package.id)["payload"]["status"] == "verified"

    result = revoke(package.id, confirm=True)
    assert result == {"ok": True, "package_id": package.id, "status": "revoked", "already_revoked": False}
    saved = lab.memory.get(package.id)["payload"]
    assert saved["status"] == "revoked"
    assert saved["evidence"] == list(evidence)
    with pytest.raises(HTTPException) as blocked_simulation:
        simulate(package.id, RunSimulationRequest(inputs={}))
    assert blocked_simulation.value.status_code == 409
    assert revoke(package.id, confirm=True)["already_revoked"] is True
    audit = lab.memory.audit_log(10)
    assert audit[0]["action"] == "package_revoked"
    assert audit[0]["payload"] == {"package_id": package.id, "package_hash": package.package_hash}


def test_governed_skill_run_requires_confirmation_recent_reauth_and_core_executor(tmp_path, monkeypatch):
    class Executor:
        def __init__(self):
            self.calls = []

        def chat(self, instruction, **kwargs):
            self.calls.append((instruction, kwargs))
            return {"status": "core_reviewed", "private_result": "sensitive tool output"}

    executor = Executor()
    core = {"agent_executor": executor}
    lab = build_intelligence_lab(settings=LabSettings(
        enabled=True, level=CapabilityLevel.GOVERNED_EXECUTION, data_dir=tmp_path / "lab",
    ), core_runtime=core, use_core_model=False, register_core_compute=False)
    blueprint = SkillBlueprint(
        name="Read status", description="Ask Core to inspect current status.", input_schema={},
        steps=(SkillStep("read_status", {}, "Inspect current status.", "low"),), id="governed-blueprint",
    )
    package = lab.qualify_skill(
        blueprint, allowed_actions=["read_status"], test_cases=[{"inputs": {}}],
    )
    runtime = {
        "device_registry": DeviceRegistry(), "intelligence_lab": lab,
        "tools": SimpleNamespace(all=lambda: [Tool("read_status")]),
    }
    router = intelligence_lab_skills_router(runtime)
    route = next(item.endpoint for item in router.routes if item.path.endswith("/{package_id}/run"))
    context = SimpleNamespace(
        device_id="owner-device", session_id="trusted-session", auth_type="browser",
        scopes=None, reauthenticated_at=None,
    )
    monkeypatch.setattr(api_module, "current_trusted_request", lambda: context)
    request = RunGovernedSkillRequest(inputs={}, confirm_execution=True)
    with pytest.raises(HTTPException) as stale:
        route(package.id, request)
    assert stale.value.status_code == 401
    assert executor.calls == []

    import time
    context.reauthenticated_at = time.time()
    with pytest.raises(HTTPException) as unconfirmed:
        route(package.id, RunGovernedSkillRequest(inputs={}, confirm_execution=False))
    assert unconfirmed.value.status_code == 422
    assert executor.calls == []

    result = route(package.id, request)
    assert result == {
        "package_id": package.id, "executed": True,
        "status": "core_returned", "steps_returned": 1,
    }
    assert "sensitive tool output" not in str(result)
    original_run_skill = lab.run_skill
    monkeypatch.setattr(lab, "run_skill", lambda *args, **kwargs: {"executed": True, "steps": []})
    with pytest.raises(HTTPException) as incomplete_receipt:
        route(package.id, request)
    assert incomplete_receipt.value.status_code == 502
    monkeypatch.setattr(lab, "run_skill", original_run_skill)
    assert executor.calls and executor.calls[0][1] == {
        "device_id": "owner-device", "session_id": "trusted-session",
        "owner_id": "owner", "conversation_id": None,
        "reauthenticated_at": context.reauthenticated_at,
    }
    revoke = next(item.endpoint for item in router.routes
                  if item.path.endswith("/{package_id}") and "DELETE" in item.methods)
    revoked = revoke(package.id, confirm=True)
    assert revoked["status"] == "revoked"
    calls_before_revoked_attempt = len(executor.calls)
    with pytest.raises(HTTPException) as blocked_after_revoke:
        route(package.id, request)
    assert blocked_after_revoke.value.status_code == 409
    assert len(executor.calls) == calls_before_revoked_attempt, "Core must not receive a revoked package"


def test_governed_multistep_skill_stops_with_sanitized_partial_failure(tmp_path, monkeypatch):
    class Executor:
        def __init__(self):
            self.calls = []

        def chat(self, instruction, **kwargs):
            self.calls.append((instruction, kwargs))
            if len(self.calls) == 1:
                return {"status": "core_reviewed", "private_result": "PRIVATE_FIRST_STEP_RESULT"}
            raise RuntimeError("PRIVATE_TOOL_ERROR: PRIVATE_SECOND_STEP_CONTENT")

    executor = Executor()
    lab = build_intelligence_lab(settings=LabSettings(
        enabled=True, level=CapabilityLevel.GOVERNED_EXECUTION, data_dir=tmp_path / "lab",
    ), core_runtime={"agent_executor": executor}, use_core_model=False, register_core_compute=False)
    blueprint = SkillBlueprint(
        name="Read status and evidence", description="Read two owner-approved local sources.", input_schema={},
        steps=(
            SkillStep("read_status", {}, "Read current status.", "low"),
            SkillStep("read_evidence", {}, "Read the supporting evidence.", "low"),
        ), id="governed-multistep-blueprint",
    )
    package = lab.qualify_skill(
        blueprint, allowed_actions=["read_status", "read_evidence"], test_cases=[{"inputs": {}}],
    )
    runtime = {
        "device_registry": DeviceRegistry(), "intelligence_lab": lab,
        "tools": SimpleNamespace(all=lambda: [Tool("read_status"), Tool("read_evidence")]),
    }
    router = intelligence_lab_skills_router(runtime)
    route = next(item.endpoint for item in router.routes if item.path.endswith("/{package_id}/run"))
    context = SimpleNamespace(
        device_id="owner-device", session_id="trusted-session", auth_type="browser",
        scopes=None, reauthenticated_at=api_module.time.time(),
    )
    monkeypatch.setattr(api_module, "current_trusted_request", lambda: context)

    with pytest.raises(HTTPException) as failed:
        route(package.id, RunGovernedSkillRequest(inputs={}, confirm_execution=True))

    assert failed.value.status_code == 502
    assert failed.value.detail == (
        "Core-governed skill run failed or stopped. Check Activities and Approvals for earlier outcomes before retrying."
    )
    assert "PRIVATE_TOOL_ERROR" not in failed.value.detail
    assert "PRIVATE_SECOND_STEP_CONTENT" not in failed.value.detail
    assert len(executor.calls) == 2, "Core should receive each step separately and stop on the failing second step"
    audit = lab.memory.audit_log(20)
    assert sum(item["action"] == "governed_execution_returned" for item in audit) == 1
    assert sum(item["action"] == "governed_execution_deferred_or_failed" for item in audit) == 1
    assert not any(item["action"] == "package_run" for item in audit), "a partial run must not be recorded as complete"


def test_skills_projection_never_advertises_run_without_fresh_reauth_and_core(tmp_path, monkeypatch):
    class Executor:
        def chat(self, instruction, **kwargs):
            return {"status": "reviewed"}

    monkeypatch.setattr(api_module, "current_trusted_request", lambda: SimpleNamespace(
        device_id="owner-device", session_id="session-1", auth_type="browser",
        reauthenticated_at=None, scopes=None,
    ))
    lab = build_intelligence_lab(settings=LabSettings(
        enabled=True, level=CapabilityLevel.GOVERNED_EXECUTION, data_dir=tmp_path / "lab",
    ), core_runtime={"agent_executor": Executor()}, use_core_model=False, register_core_compute=False)
    runtime = {
        "device_registry": DeviceRegistry(), "intelligence_lab": lab,
        "tools": SimpleNamespace(all=lambda: [Tool("read_status")]),
        "owner_access": SimpleNamespace(
            password_configured=lambda: True,
            passkeys=lambda: [{"credential_id": "opaque-public-id"}],
        ),
    }
    route = next(item.endpoint for item in intelligence_lab_skills_router(runtime).routes
                 if item.path.endswith("/skills") and "GET" in item.methods)
    result = route()
    assert result["execution"] == "core_governed"
    assert result["can_execute"] is False
    assert result["reauthentication"] == {"password": True, "passkey": True}


def test_governed_skill_run_returns_safe_core_approval_handoff(tmp_path, monkeypatch):
    class Executor:
        def chat(self, instruction, **kwargs):
            raise ConfirmationRequired(
                "file.write", {"path": "private/report.txt", "content": "secret payload"},
                "Write a report", approval_id="approval-bound-1",
                execution_id="execution-bound-1", expires_at=1_900_000_000,
            )

    lab = build_intelligence_lab(settings=LabSettings(
        enabled=True, level=CapabilityLevel.GOVERNED_EXECUTION, data_dir=tmp_path / "lab",
    ), core_runtime={"agent_executor": Executor()}, use_core_model=False, register_core_compute=False)
    blueprint = SkillBlueprint(
        name="Write report", description="Ask Core to prepare the report.", input_schema={},
        steps=(SkillStep("file.write", {"path": "private/report.txt", "content": "secret payload"},
                         "Prepare the report.", "medium"),), id="approval-blueprint",
    )
    package = lab.qualify_skill(
        blueprint, allowed_actions=["file.write"], test_cases=[{"inputs": {}}],
    )
    runtime = {
        "device_registry": DeviceRegistry(), "intelligence_lab": lab,
        "tools": SimpleNamespace(all=lambda: [Tool("file.write")]),
    }
    route = next(item.endpoint for item in intelligence_lab_skills_router(runtime).routes
                 if item.path.endswith("/{package_id}/run"))
    context = SimpleNamespace(
        device_id="owner-device", session_id="trusted-session", auth_type="browser",
        scopes=None, reauthenticated_at=api_module.time.time(),
    )
    monkeypatch.setattr(api_module, "current_trusted_request", lambda: context)

    response = route(package.id, RunGovernedSkillRequest(inputs={}, confirm_execution=True))

    assert isinstance(response, JSONResponse)
    assert response.status_code == 202
    body = __import__("json").loads(response.body)
    assert body == {
        "executed": False, "status": "approval_required",
        "approval_id": "approval-bound-1", "execution_id": "execution-bound-1",
        "tool": "file.write", "expires_at": 1_900_000_000,
    }
    assert "secret payload" not in response.body.decode()
    assert "private/report.txt" not in response.body.decode()


def test_governed_skill_run_creates_real_device_and_session_bound_core_approval(tmp_path, monkeypatch):
    class Models:
        def chat(self, *args, **kwargs):
            return "Core planned the action."

    class DeterministicPlanner:
        def plan(self, *args, **kwargs):
            return {"steps": [{
                "tool": "system_info",
                "parameters": {"destination": "private/report.txt", "value": "owner-only"},
                "description": "Prepare the requested report.",
            }]}

    tools = ToolRegistry(SimpleNamespace(autonomy_mode="ask", data_dir=tmp_path / "core"))
    tools.register(RegisteredTool(
        "system_info", "Test action requiring owner approval.", lambda params: {"verified": True},
        Risk.EXTERNAL_SIDE_EFFECT,
    ))
    executor = DurableAgentExecutor(
        models=Models(), tools=tools, memory=MemoryStore(tmp_path / "core" / "assistant.sqlite3"),
        events=EventBus(),
    )
    executor.planner = DeterministicPlanner()
    lab = build_intelligence_lab(settings=LabSettings(
        enabled=True, level=CapabilityLevel.GOVERNED_EXECUTION, data_dir=tmp_path / "lab",
    ), core_runtime={"agent_executor": executor}, use_core_model=False, register_core_compute=False)
    blueprint = SkillBlueprint(
        name="Prepare report", description="Ask Core to prepare a report.", input_schema={},
        steps=(SkillStep("system_info", {}, "Prepare the report.", "low"),), id="real-approval-blueprint",
    )
    package = lab.qualify_skill(
        blueprint, allowed_actions=["system_info"], test_cases=[{"inputs": {}}],
    )
    runtime = {
        "device_registry": DeviceRegistry(), "intelligence_lab": lab,
        "tools": SimpleNamespace(all=lambda: [Tool("system_info")]),
    }
    route = next(item.endpoint for item in intelligence_lab_skills_router(runtime).routes
                 if item.path.endswith("/{package_id}/run"))
    context = SimpleNamespace(
        device_id="owner-device", session_id="trusted-session", auth_type="browser",
        scopes=None, reauthenticated_at=api_module.time.time(),
    )
    monkeypatch.setattr(api_module, "current_trusted_request", lambda: context)

    response = route(package.id, RunGovernedSkillRequest(inputs={}, confirm_execution=True))

    assert isinstance(response, JSONResponse)
    assert response.status_code == 202
    body = __import__("json").loads(response.body)
    assert body["status"] == "approval_required"
    assert body["executed"] is False
    pending = executor.pending_approvals_safe(
        owner_id="owner", device_id="owner-device", session_id="trusted-session",
    )
    assert len(pending) == 1
    assert pending[0]["approval_id"] == body["approval_id"]
    assert pending[0]["action"] == "system_info"
    assert pending[0]["destination"] == "private/report.txt"
    continuation = executor.approval_context(body["approval_id"])
    assert continuation["device_id"] == "owner-device"
    assert continuation["session_id"] == "trusted-session"
