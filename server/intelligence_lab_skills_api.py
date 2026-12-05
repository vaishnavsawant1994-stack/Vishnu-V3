"""Owner-authorized local Intelligence Lab declarative skill workspace."""
from __future__ import annotations

import time
from typing import Any

from fastapi import APIRouter, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, StrictBool

from intelligence_lab.bridge import CoreBridgeUnavailable
from intelligence_lab.config import CapabilityLevel
from intelligence_lab.skills import SkillBlueprint, SkillPackage, SkillStep
from agent.executor import ConfirmationRequired, ReauthenticationRequired
from security.request_context import current_trusted_request


class SynthesizeRequest(BaseModel):
    goal: str = Field(min_length=1, max_length=8000)
    allowed_actions: list[str] = Field(min_length=1, max_length=32)


class ManualSkillStepRequest(BaseModel):
    action: str = Field(min_length=1, max_length=200)
    parameters: dict[str, Any] = Field(default_factory=dict, max_length=64)
    rationale: str = Field(min_length=1, max_length=2000)
    risk: str = Field(default="unknown", max_length=80)


class ManualDraftRequest(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = Field(min_length=1, max_length=2000)
    input_schema: dict[str, str] = Field(default_factory=dict, max_length=32)
    steps: list[ManualSkillStepRequest] = Field(min_length=1, max_length=32)
    allowed_actions: list[str] = Field(min_length=1, max_length=32)


class QualifyRequest(BaseModel):
    blueprint_id: str = Field(min_length=1, max_length=200)
    allowed_actions: list[str] = Field(min_length=1, max_length=32)
    test_cases: list[dict[str, Any]] = Field(min_length=1, max_length=20)


class RunSimulationRequest(BaseModel):
    inputs: dict[str, Any] = Field(default_factory=dict)


class RunGovernedSkillRequest(RunSimulationRequest):
    confirm_execution: StrictBool = False


def intelligence_lab_skills_router(runtime: dict) -> APIRouter:
    router = APIRouter(prefix="/iphone/api/owner/intelligence-lab/skills", tags=["intelligence-lab"])

    def has_internal_chat_provider(lab) -> bool:
        """Return read-only readiness for the Lab's governed JSON chat call."""
        if getattr(lab, "model_json_callback", None) is None:
            return False
        bridge = getattr(lab, "bridge", None)
        core_runtime = getattr(bridge, "core_runtime", None)
        models = core_runtime.get("models") if isinstance(core_runtime, dict) else None
        models = models or runtime.get("models")
        status_reader = getattr(models, "status", None)
        if not callable(status_reader):
            return False
        try:
            status = status_reader(probe=False)
        except Exception:
            return False
        if not isinstance(status, dict):
            return False
        rows = status.get("providers")
        if not isinstance(rows, list):
            return False
        policy = status.get("p9") if isinstance(status.get("p9"), dict) else {}
        blocked = set(map(str, policy.get("blocked_providers") or ()))
        allowed = set(map(str, policy.get("allowed_providers") or ()))
        local_only = str(policy.get("privacy_mode") or "").strip().lower() == "local_only"
        return any(
            isinstance(provider, dict)
            and bool(provider.get("configured"))
            and "chat" in (provider.get("capabilities") or ())
            and str(provider.get("id") or "") not in blocked
            and (not allowed or str(provider.get("id") or "") in allowed)
            and (not local_only or bool(provider.get("private")))
            for provider in rows
        )

    def owner_and_lab():
        context = current_trusted_request()
        devices = runtime["device_registry"]
        if context is None or not devices.is_active(context.device_id):
            raise HTTPException(401, "Trusted owner session required")
        if context.auth_type == "native" and (context.scopes is None or "device:admin" not in context.scopes):
            raise HTTPException(403, "This session is not authorized to use Intelligence Lab")
        if not devices.authorize(context.device_id, "device:admin"):
            raise HTTPException(403, "This device is not permitted to use Intelligence Lab")
        lab = runtime.get("intelligence_lab")
        if lab is None:
            raise HTTPException(404, "Intelligence Lab is disabled for this runtime")
        return lab

    def available_actions() -> set[str]:
        names = set()
        for tool in runtime["tools"].all():
            name = tool if isinstance(tool, str) else getattr(tool, "name", None)
            if name:
                names.add(str(name))
        return names

    def checked_actions(requested: list[str]) -> list[str]:
        allowed = available_actions()
        actions = list(dict.fromkeys(str(action).strip() for action in requested if str(action).strip()))
        if not actions or not set(actions) <= allowed:
            raise HTTPException(422, "Choose actions from the currently registered Vishnu tool list")
        return actions

    @router.get("")
    def list_skills():
        lab = owner_and_lab()
        context = current_trusted_request()
        stamp = getattr(context, "reauthenticated_at", None) if context is not None else None
        try:
            freshly_reauthenticated = stamp is not None and 0 <= time.time() - float(stamp) <= 300
        except (TypeError, ValueError):
            freshly_reauthenticated = False
        bridge = getattr(lab, "bridge", None)
        executor = bridge.core_runtime.get("agent_executor") if bridge and bridge.core_runtime else None
        core_ready = bool(
            bridge and bridge.attached and callable(getattr(executor, "chat", None))
        )
        governed_level = lab.settings.level >= CapabilityLevel.GOVERNED_EXECUTION
        owner_access = runtime.get("owner_access")
        password_reauth_available = bool(
            owner_access is not None and callable(getattr(owner_access, "password_configured", None))
            and owner_access.password_configured()
        )
        passkey_reauth_available = bool(
            owner_access is not None and callable(getattr(owner_access, "passkeys", None))
            and owner_access.passkeys()
        )
        return {
            "level": lab.settings.level.name,
            "actions": sorted(available_actions()),
            "blueprints": [row["payload"] for row in lab.memory.recent("skill_blueprint", 100)],
            "packages": [row["payload"] for row in lab.memory.recent("skill_package", 100)],
            "can_synthesize": has_internal_chat_provider(lab),
            "execution": "core_governed" if governed_level and core_ready else "simulation_only",
            "can_execute": bool(governed_level and core_ready and freshly_reauthenticated),
            "reauthentication": {
                "password": password_reauth_available,
                "passkey": passkey_reauth_available,
            },
        }

    @router.post("/synthesize")
    def synthesize(request: SynthesizeRequest):
        lab = owner_and_lab()
        if not has_internal_chat_provider(lab):
            raise HTTPException(503, "No configured provider is currently allowed for internal skill synthesis")
        try:
            blueprint = lab.synthesize_skill(request.goal, allowed_actions=checked_actions(request.allowed_actions))
        except (ValueError, PermissionError) as exc:
            raise HTTPException(422, str(exc)) from exc
        except RuntimeError as exc:
            raise HTTPException(503, str(exc)) from exc
        return {"blueprint": blueprint.public_dict()}

    @router.post("/draft")
    def create_manual_draft(request: ManualDraftRequest):
        lab = owner_and_lab()
        try:
            blueprint = SkillBlueprint(
                name=request.name.strip(), description=request.description.strip(),
                input_schema=dict(request.input_schema),
                steps=tuple(SkillStep(
                    action=item.action.strip(),
                    parameters=dict(item.parameters),
                    rationale=item.rationale.strip(),
                    risk=item.risk.strip().lower(),
                ) for item in request.steps),
            )
            actions = checked_actions(request.allowed_actions)
            lab.skill_lab.validate(blueprint, allowed_actions=actions)
        except (ValueError, PermissionError, TypeError) as exc:
            raise HTTPException(422, str(exc)) from exc
        lab.memory.put(blueprint.id, "skill_blueprint", blueprint.public_dict())
        lab.memory.audit("skill_lab", "manual_blueprint_created", {
            "id": blueprint.id, "name": blueprint.name,
            "steps": len(blueprint.steps), "raw_code_present": False,
        })
        return {"blueprint": blueprint.public_dict(), "raw_code_present": False}

    @router.post("/draft/{blueprint_id}/revise")
    def revise_draft(blueprint_id: str, request: ManualDraftRequest):
        """Save an edited draft as a new revision; never mutate qualified evidence."""
        lab = owner_and_lab()
        source = lab.memory.get(blueprint_id)
        if source is None or source.get("kind") != "skill_blueprint":
            raise HTTPException(404, "Skill draft not found")
        try:
            previous = lab.skill_lab._parse_blueprint(source["payload"])
            blueprint = SkillBlueprint(
                name=request.name.strip(), description=request.description.strip(),
                input_schema=dict(request.input_schema),
                steps=tuple(SkillStep(
                    action=item.action.strip(),
                    parameters=dict(item.parameters),
                    rationale=item.rationale.strip(),
                    risk=item.risk.strip().lower(),
                ) for item in request.steps),
                version=previous.version + 1,
            )
            actions = checked_actions(request.allowed_actions)
            lab.skill_lab.validate(blueprint, allowed_actions=actions)
        except (ValueError, PermissionError, TypeError, KeyError) as exc:
            raise HTTPException(422, str(exc)) from exc
        payload = {**blueprint.public_dict(), "revision_of": blueprint_id}
        lab.memory.put(blueprint.id, "skill_blueprint", payload)
        lab.memory.audit("skill_lab", "draft_revision_created", {
            "id": blueprint.id, "revision_of": blueprint_id,
            "version": blueprint.version, "steps": len(blueprint.steps),
            "raw_code_present": False,
        })
        return {"blueprint": payload, "raw_code_present": False}

    @router.delete("/draft/{blueprint_id}")
    def delete_draft(blueprint_id: str, confirm: bool = False):
        lab = owner_and_lab()
        if not confirm:
            raise HTTPException(409, "Deleting a saved skill draft requires confirm=true")
        row = lab.memory.get(blueprint_id)
        if row is None or row.get("kind") != "skill_blueprint":
            raise HTTPException(404, "Skill draft not found")
        if not lab.memory.delete(blueprint_id, expected_kind="skill_blueprint"):
            raise HTTPException(404, "Skill draft not found")
        lab.memory.audit("skill_lab", "manual_blueprint_deleted", {"id": blueprint_id})
        return {"ok": True, "blueprint_id": blueprint_id}

    @router.post("/qualify")
    def qualify(request: QualifyRequest):
        lab = owner_and_lab()
        row = lab.memory.get(request.blueprint_id)
        if row is None or row.get("kind") != "skill_blueprint":
            raise HTTPException(404, "Skill blueprint not found")
        try:
            blueprint = lab.skill_lab._parse_blueprint(row["payload"])
            blueprint = SkillBlueprint(
                name=blueprint.name, description=blueprint.description,
                input_schema=blueprint.input_schema, steps=blueprint.steps,
                version=blueprint.version, id=request.blueprint_id,
            )
            package = lab.qualify_skill(
                blueprint,
                allowed_actions=checked_actions(request.allowed_actions),
                test_cases=request.test_cases,
            )
        except (ValueError, PermissionError, AssertionError) as exc:
            raise HTTPException(422, str(exc)) from exc
        return {"package": package.public_dict(), "executed": False}

    @router.delete("/{package_id}")
    def revoke_package(package_id: str, confirm: bool = False):
        lab = owner_and_lab()
        if not confirm:
            raise HTTPException(409, "Revoking a qualified skill package requires confirm=true")
        row = lab.memory.get(package_id)
        if row is None or row.get("kind") != "skill_package":
            raise HTTPException(404, "Qualified skill package not found")
        payload = row.get("payload")
        if not isinstance(payload, dict) or payload.get("id") != package_id:
            raise HTTPException(422, "Skill package record is malformed")
        if payload.get("status") == "revoked":
            return {"ok": True, "package_id": package_id, "status": "revoked", "already_revoked": True}
        if payload.get("status") != "verified":
            raise HTTPException(409, "Only a currently verified skill package can be revoked")
        revoked = dict(payload)
        revoked["status"] = "revoked"
        revoked["revoked_at"] = time.time()
        lab.memory.put(package_id, "skill_package", revoked)
        lab.memory.audit("skill_lab", "package_revoked", {
            "package_id": package_id,
            "package_hash": str(payload.get("package_hash") or "")[:128],
        })
        return {"ok": True, "package_id": package_id, "status": "revoked", "already_revoked": False}

    @router.post("/{package_id}/simulate")
    def run_simulation(package_id: str, request: RunSimulationRequest):
        lab = owner_and_lab()
        row = lab.memory.get(package_id)
        if row is None or row.get("kind") != "skill_package":
            raise HTTPException(404, "Qualified skill package not found")
        payload = row["payload"]
        if payload.get("id") != package_id or not isinstance(payload.get("blueprint"), dict):
            raise HTTPException(422, "Skill package record is malformed")
        if payload.get("status") != "verified":
            raise HTTPException(409, "This skill package is revoked or is no longer verified")
        try:
            parsed = lab.skill_lab._parse_blueprint(payload["blueprint"])
            blueprint = SkillBlueprint(
                name=parsed.name, description=parsed.description,
                input_schema=parsed.input_schema, steps=parsed.steps,
                version=parsed.version, id=str(payload["blueprint"].get("id") or parsed.id),
            )
            skill_package = SkillPackage(
                blueprint=blueprint,
                evidence=tuple(str(item) for item in payload.get("evidence", ())),
                package_hash=str(payload.get("package_hash", "")),
                status=str(payload.get("status", "")),
                raw_code_present=bool(payload.get("raw_code_present", False)),
                id=package_id,
            )
            result = lab.run_skill(skill_package, inputs=request.inputs, execute=False)
        except PermissionError as exc:
            raise HTTPException(403, str(exc)) from exc
        except (ValueError, TypeError) as exc:
            raise HTTPException(422, str(exc)) from exc
        if result.get("executed") is not False:
            raise HTTPException(500, "Simulation boundary was not preserved")
        return result

    @router.post("/{package_id}/run")
    def run_governed(package_id: str, request: RunGovernedSkillRequest):
        lab = owner_and_lab()
        context = current_trusted_request()
        if not request.confirm_execution:
            raise HTTPException(422, "Explicit confirmation is required before requesting a Core-governed skill run")
        if lab.settings.level < CapabilityLevel.GOVERNED_EXECUTION:
            raise HTTPException(403, "Raise the Lab level through the owner-controlled configuration before governed execution")
        stamp = getattr(context, "reauthenticated_at", None) if context is not None else None
        try:
            fresh = stamp is not None and 0 <= time.time() - float(stamp) <= 300
        except (TypeError, ValueError):
            fresh = False
        if not fresh:
            raise HTTPException(401, "Recent owner reauthentication required")
        executor = lab.bridge.core_runtime.get("agent_executor") if lab.bridge.core_runtime else None
        if not lab.bridge.attached or not callable(getattr(executor, "chat", None)):
            raise HTTPException(503, "Stable Vishnu Core executor is unavailable")
        row = lab.memory.get(package_id)
        if row is None or row.get("kind") != "skill_package":
            raise HTTPException(404, "Qualified skill package not found")
        payload = row["payload"]
        if payload.get("id") != package_id or not isinstance(payload.get("blueprint"), dict):
            raise HTTPException(422, "Skill package record is malformed")
        if payload.get("status") != "verified":
            raise HTTPException(409, "This skill package is revoked or is no longer verified")
        try:
            parsed = lab.skill_lab._parse_blueprint(payload["blueprint"])
            blueprint = SkillBlueprint(
                name=parsed.name, description=parsed.description,
                input_schema=parsed.input_schema, steps=parsed.steps,
                version=parsed.version, id=str(payload["blueprint"].get("id") or parsed.id),
            )
            skill_package = SkillPackage(
                blueprint=blueprint,
                evidence=tuple(str(item) for item in payload.get("evidence", ())),
                package_hash=str(payload.get("package_hash", "")),
                status=str(payload.get("status", "")),
                raw_code_present=bool(payload.get("raw_code_present", False)),
                id=package_id,
            )
            checked_actions([step.action for step in blueprint.steps])
            lab.skill_lab.validate(blueprint, allowed_actions=[step.action for step in blueprint.steps])
            result = lab.run_skill(
                skill_package, inputs=request.inputs, execute=True,
                device_id=context.device_id, session_id=context.session_id,
                reauthenticated_at=stamp,
            )
        except ConfirmationRequired as exc:
            # Core has already created and persisted its canonical, device- and
            # session-bound approval. Return only its safe identifiers; never
            # echo the proposed parameters from the exception.
            return JSONResponse(status_code=202, content={
                "executed": False,
                "status": "approval_required",
                "approval_id": exc.approval_id,
                "execution_id": exc.execution_id,
                "tool": exc.tool_name,
                "expires_at": exc.expires_at,
            })
        except ReauthenticationRequired as exc:
            raise HTTPException(
                401,
                "Vishnu Core requires owner reauthentication. Check Activities and Approvals for any earlier steps.",
            ) from exc
        except CoreBridgeUnavailable as exc:
            raise HTTPException(503, str(exc)) from exc
        except PermissionError as exc:
            raise HTTPException(403, str(exc)) from exc
        except (ValueError, TypeError) as exc:
            raise HTTPException(422, str(exc)) from exc
        except Exception as exc:
            # A multi-step skill may have completed earlier governed actions
            # before Core fails on a later one. Do not imply the entire skill
            # succeeded or echo an arbitrary tool/provider exception to the UI.
            raise HTTPException(
                502,
                "Core-governed skill run failed or stopped. Check Activities and Approvals for earlier outcomes before retrying.",
            ) from exc
        # Core/tool response bodies may contain private data or arbitrary model
        # output. The Lab UI only needs a bounded completion receipt; detailed
        # outcomes remain in the canonical Activities/Approvals surfaces.
        if not isinstance(result, dict) or result.get("executed") is not True:
            raise HTTPException(502, "Vishnu Core did not return a valid governed-run receipt")
        steps = result.get("steps")
        if (not isinstance(steps, list) or len(steps) != len(blueprint.steps)
                or any(not isinstance(step, dict) or step.get("executed") is not True for step in steps)):
            raise HTTPException(502, "Vishnu Core returned an incomplete governed-run receipt")
        return {
            "package_id": package_id,
            "executed": True,
            "status": "core_returned",
            "steps_returned": len(steps),
        }

    return router
