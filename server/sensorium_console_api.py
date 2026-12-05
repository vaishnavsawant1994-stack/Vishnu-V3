"""Browser owner controls for Sensorium policies and privacy context.

This console exposes policy metadata and encrypted privacy-zone rules only. It
does not expose camera, microphone, screen, location, or device-control samples.
"""
from __future__ import annotations

import time
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from security.request_context import current_trusted_request
from sensorium.context_service import SENSOR_SCOPES


class SensorPolicyRequest(BaseModel):
    sensor: str = Field(min_length=2, max_length=40)
    mode: Literal["ask", "never"]
    resource_id: str = Field(default="*", min_length=1, max_length=240)
    reason: str = Field(default="Owner changed Sensorium policy", max_length=500)


class SensorSessionRequest(BaseModel):
    sensor: str = Field(min_length=2, max_length=40)
    resource_id: str = Field(default="*", min_length=1, max_length=240)
    ttl_seconds: int = Field(default=300, ge=30, le=1800)
    explicit_consent: bool = False
    reason: str = Field(default="Owner approved a temporary sensor session", max_length=500)


class PrivacyZoneRequest(BaseModel):
    label: str = Field(min_length=1, max_length=160)
    enabled: bool = True
    deny_sensors: list[str] = Field(default_factory=list, max_length=64)
    context_tags: list[str] = Field(default_factory=list, max_length=64)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    radius_m: float | None = Field(default=None, ge=1, le=100000)
    require_local_processing: bool = False
    require_bystander_redaction: bool = False
    forbid_media_retention: bool = False
    private_screen: bool = False
    meeting_mode: bool = False


class PrivacyZoneEvaluationRequest(BaseModel):
    context_tags: list[str] = Field(default_factory=list, max_length=64)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)


def sensorium_console_router(runtime: dict) -> APIRouter:
    router = APIRouter(prefix="/sensorium/console", tags=["sensorium", "owner-console"])
    registry = runtime.get("device_registry")
    permissions = runtime.get("sensor_permissions")
    zones = runtime.get("sensorium_privacy_zones")
    world = runtime.get("sensorium_world")

    def device(*, scope: str = "device:read", recent: bool = False) -> str:
        context = current_trusted_request()
        if (context is None or context.auth_type != "browser"
                or not context.device_id or not context.session_id):
            raise HTTPException(401, "A trusted owner session is required")
        device_id = str(context.device_id)
        if registry is None or not registry.is_active(device_id):
            raise HTTPException(401, "The trusted device is no longer active")
        if not registry.authorize(device_id, scope):
            raise HTTPException(403, f"This device is not permitted to use {scope}")
        if recent:
            stamp = context.reauthenticated_at
            age = time.time() - float(stamp or 0)
            if not stamp or age < 0 or age > 300:
                raise HTTPException(401, {
                    "code": "reauthentication_required",
                    "message": "Verify this owner session again before granting sensor access or removing a privacy restriction.",
                })
        return device_id

    def component(value, name: str):
        if value is None:
            raise HTTPException(503, f"{name} is unavailable in this runtime")
        return value

    @router.get("/overview")
    def overview():
        device_id = device()
        permission_store = component(permissions, "Sensorium permission settings")
        zone_store = component(zones, "Sensorium privacy zones")
        rows = permission_store.list_device(device_id)
        audit = permission_store.audit(device_id, limit=50)
        return {
            "device_id": device_id,
            "permissions": rows,
            "active_sessions": [row for row in rows if row.get("mode") == "session"],
            "privacy_zones": zone_store.list(),
            "recent_audit": audit,
            "sensor_capture_exposed": False,
            "execution_authority": False,
        }

    @router.post("/policies")
    def set_policy(body: SensorPolicyRequest):
        device_id = device()
        scope = SENSOR_SCOPES.get(body.sensor.strip().lower())
        if scope and not registry.authorize(device_id, scope):
            raise HTTPException(403, f"This device is not permitted to use {scope}")
        try:
            return {"permission": component(permissions, "Sensorium permission settings").set_policy(
                device_id, body.sensor, body.mode, body.resource_id, reason=body.reason,
            )}
        except (PermissionError, ValueError) as exc:
            raise HTTPException(422, str(exc)) from exc

    @router.post("/sessions")
    def grant_session(body: SensorSessionRequest):
        device_id = device(recent=True)
        if not body.explicit_consent:
            raise HTTPException(400, "Explicit owner consent is required for a temporary sensor grant")
        scope = SENSOR_SCOPES.get(body.sensor.strip().lower())
        if scope and not registry.authorize(device_id, scope):
            raise HTTPException(403, f"This device is not permitted to use {scope}")
        try:
            result = component(permissions, "Sensorium permission settings").grant_session(
                device_id, body.sensor, body.resource_id, ttl_seconds=body.ttl_seconds,
                reason=body.reason, requested_by_device_id=device_id,
            )
            return {"permission": result, "execution_authority": False}
        except PermissionError as exc:
            raise HTTPException(403, str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc

    @router.post("/sessions/revoke")
    def revoke_session(body: SensorSessionRequest):
        device_id = device()
        try:
            return {"permission": component(permissions, "Sensorium permission settings").revoke_session(
                device_id, body.sensor, body.resource_id, reason="Owner revoked temporary sensor access",
            )}
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc

    @router.post("/sessions/revoke-all")
    def revoke_all_sessions():
        device_id = device()
        count = component(permissions, "Sensorium permission settings").revoke_all(
            device_id, reason="Owner stopped all temporary sensor access",
        )
        return {"sessions_revoked": count, "hardware_stop_requested": False, "execution_authority": False}

    @router.post("/privacy-zones")
    def save_privacy_zone(body: PrivacyZoneRequest):
        device()
        rule = body.model_dump(exclude={"label", "enabled"})
        try:
            return {"zone": component(zones, "Sensorium privacy zones").put(
                label=body.label, enabled=body.enabled, rule=rule,
            )}
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc

    @router.delete("/privacy-zones/{zone_id}")
    def delete_privacy_zone(zone_id: str):
        device(recent=True)
        try:
            removed = component(zones, "Sensorium privacy zones").delete(zone_id)
            return {"deleted": removed, "zone_id": zone_id}
        except KeyError as exc:
            raise HTTPException(404, str(exc)) from exc

    @router.post("/privacy-zones/evaluate")
    def evaluate_privacy_zones(body: PrivacyZoneEvaluationRequest):
        device()
        return component(zones, "Sensorium privacy zones").evaluate(body.model_dump())

    @router.get("/world")
    def world_snapshot(limit: int = 100):
        device(scope="memory:sensitive")
        return component(world, "Sensorium world state").snapshot(limit=max(1, min(limit, 100)))

    return router
