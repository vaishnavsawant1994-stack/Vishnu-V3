from types import SimpleNamespace
import time

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from security.request_context import TrustedRequestContext, reset_trusted_request, set_trusted_request
from security.vault import SecretVault
from sensorium.privacy_zones import PrivacyZoneStore
from sensorium.sensor_permissions import SensorPermissionStore
from sensorium.world_model import TemporalWorldModel
from server.sensorium_console_api import (
    PrivacyZoneEvaluationRequest,
    PrivacyZoneRequest,
    SensorPolicyRequest,
    SensorSessionRequest,
    sensorium_console_router,
)


class Registry:
    def __init__(self, *, active=True, allowed=True):
        self.active = active
        self.allowed = allowed

    def is_active(self, device_id):
        return self.active and device_id == "owner-device"

    def authorize(self, device_id, scope):
        return self.allowed and device_id == "owner-device"


def endpoint(router, path, method):
    return next(route.endpoint for route in router.routes if route.path == path and method in route.methods)


def context(*, stamp=None, scopes=None):
    return TrustedRequestContext("owner-device", "owner-session", stamp, scopes=scopes)


def setup(tmp_path, *, registry=None):
    runtime = {
        "device_registry": registry or Registry(),
        "sensor_permissions": SensorPermissionStore(tmp_path / "sensor-permissions.sqlite3"),
        "sensorium_privacy_zones": PrivacyZoneStore(
            tmp_path / "privacy-zones.sqlite3",
            vault=SecretVault(tmp_path / "vault.json", password="test-only-vault-password"),
        ),
        "sensorium_world": TemporalWorldModel(tmp_path / "world.sqlite3"),
    }
    return runtime, sensorium_console_router(runtime)


def call(function, *args, trusted=None, **kwargs):
    token = set_trusted_request(trusted) if trusted else None
    try:
        return function(*args, **kwargs)
    finally:
        if token is not None:
            reset_trusted_request(token)


def test_overview_requires_trusted_active_device_and_omits_sensor_payloads(tmp_path):
    _, router = setup(tmp_path)
    get = endpoint(router, "/sensorium/console/overview", "GET")
    with pytest.raises(HTTPException) as missing:
        get()
    assert missing.value.status_code == 401

    result = call(get, trusted=context())
    assert result["device_id"] == "owner-device"
    assert len(result["permissions"]) == len(SensorPermissionStore.DEFAULTS)
    assert all("sample" not in row and "payload" not in row for row in result["permissions"])
    assert result["privacy_zones"] == []
    assert result["sensor_capture_exposed"] is False
    assert result["execution_authority"] is False

    inactive_runtime, inactive_router = setup(tmp_path / "inactive", registry=Registry(active=False))
    del inactive_runtime
    with pytest.raises(HTTPException) as inactive:
        call(endpoint(inactive_router, "/sensorium/console/overview", "GET"), trusted=context())
    assert inactive.value.status_code == 401


def test_policy_controls_only_allow_ask_or_never_and_require_sensor_scope(tmp_path):
    _, router = setup(tmp_path)
    set_policy = endpoint(router, "/sensorium/console/policies", "POST")
    changed = call(set_policy, SensorPolicyRequest(sensor="camera", mode="never"), trusted=context())
    assert changed["permission"]["mode"] == "never"
    with pytest.raises(ValidationError):
        SensorPolicyRequest(sensor="camera", mode="allow")

    restricted_runtime, restricted_router = setup(tmp_path / "restricted", registry=Registry(allowed=False))
    with pytest.raises(HTTPException) as scope:
        call(endpoint(restricted_router, "/sensorium/console/policies", "POST"),
             SensorPolicyRequest(sensor="camera", mode="ask"), trusted=context())
    assert scope.value.status_code == 403
    del restricted_runtime


def test_temporary_sensor_grant_requires_explicit_consent_fresh_session_and_existing_scope(tmp_path):
    _, router = setup(tmp_path)
    grant = endpoint(router, "/sensorium/console/sessions", "POST")
    set_policy = endpoint(router, "/sensorium/console/policies", "POST")
    body = SensorSessionRequest(sensor="camera", explicit_consent=True, ttl_seconds=60)
    with pytest.raises(HTTPException) as stale:
        call(grant, body, trusted=context(stamp=time.time() - 301))
    assert stale.value.status_code == 401
    with pytest.raises(HTTPException) as no_consent:
        call(grant, SensorSessionRequest(sensor="camera"), trusted=context(stamp=time.time()))
    assert no_consent.value.status_code == 400

    result = call(grant, body, trusted=context(stamp=time.time()))
    assert result["permission"]["mode"] == "session"
    assert 30 <= result["permission"]["expires_at"] - time.time() <= 60
    assert result["execution_authority"] is False

    call(set_policy, SensorPolicyRequest(sensor="camera", mode="never"), trusted=context())
    with pytest.raises(HTTPException) as blocked:
        call(grant, body, trusted=context(stamp=time.time()))
    assert blocked.value.status_code == 403


def test_privacy_zones_are_encrypted_and_deletion_requires_recent_verification(tmp_path):
    runtime, router = setup(tmp_path)
    put = endpoint(router, "/sensorium/console/privacy-zones", "POST")
    zone = call(put, PrivacyZoneRequest(
        label="Quiet room", context_tags=["meeting"], deny_sensors=["microphone"],
        require_local_processing=True, forbid_media_retention=True,
    ), trusted=context())["zone"]
    assert zone["rule"]["deny_sensors"] == ["microphone"]
    assert b"Quiet room" in (tmp_path / "privacy-zones.sqlite3").read_bytes()
    assert b"microphone" not in (tmp_path / "privacy-zones.sqlite3").read_bytes()
    assert b"meeting" not in (tmp_path / "vault.json").read_bytes()

    result = call(endpoint(router, "/sensorium/console/privacy-zones/evaluate", "POST"),
                  PrivacyZoneEvaluationRequest(context_tags=["meeting"]), trusted=context())
    assert result["matched_zone_ids"] == [zone["zone_id"]]
    assert result["deny_sensors"] == ["microphone"]

    with pytest.raises(HTTPException) as invalid_coordinates:
        call(put, PrivacyZoneRequest(label="Incomplete location", latitude=10), trusted=context())
    assert invalid_coordinates.value.status_code == 422

    delete = endpoint(router, "/sensorium/console/privacy-zones/{zone_id}", "DELETE")
    with pytest.raises(HTTPException) as stale:
        call(delete, zone["zone_id"], trusted=context(stamp=time.time() - 301))
    assert stale.value.status_code == 401
    deleted = call(delete, zone["zone_id"], trusted=context(stamp=time.time()))
    assert deleted == {"deleted": True, "zone_id": zone["zone_id"]}
    assert runtime["sensorium_privacy_zones"].list() == []
