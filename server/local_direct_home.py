"""Fail-closed checks for the opt-in local Direct Home development mode."""

from __future__ import annotations

import ipaddress


_PROXY_HEADER_NAMES = frozenset({
    "forwarded", "via", "x-real-ip", "x-client-ip", "x-original-host",
    "x-original-url", "x-rewrite-url", "cf-connecting-ip", "true-client-ip",
    "fastly-client-ip", "x-cluster-client-ip", "x-remote-ip", "x-remote-addr",
})


def _has_proxy_headers(request) -> bool:
    """Reject proxy metadata even when it uses a provider-specific header."""
    return any(
        name.casefold().startswith("x-forwarded-") or name.casefold() in _PROXY_HEADER_NAMES
        for name in request.headers.keys()
    )


def is_loopback_host(value: str) -> bool:
    text = str(value or "").strip().casefold()
    if text == "localhost":
        return True
    try:
        return ipaddress.ip_address(text).is_loopback
    except ValueError:
        return False


def direct_home_allowed(request, *, enabled: bool, bind_host: str, allow_insecure: bool) -> bool:
    """Return true only for explicitly enabled, unproxied loopback requests."""
    if not enabled or not allow_insecure or not is_loopback_host(bind_host):
        return False
    # Forwarded headers must never turn a public/proxied request into a local one.
    if _has_proxy_headers(request):
        return False
    client = request.client.host if request.client else ""
    return is_loopback_host(client)


def direct_home_configuration_allowed(*, enabled: bool, bind_host: str,
                                      allow_insecure: bool,
                                      hosted_runtime: bool,
                                      cloud_runtime_enabled: bool = False) -> bool:
    """Allow synthetic local trust only in an explicitly opted-in local runtime."""
    return bool(enabled and not hosted_runtime and not cloud_runtime_enabled and allow_insecure
                and is_loopback_host(bind_host))


def revoke_stale_direct_home_devices(device_registry, session_store) -> tuple[str, ...]:
    """Revoke only synthetic Direct Home trust left by a previous app run."""
    revoked = []
    for device in device_registry.list():
        if device.get("platform") != "local-direct-home-dev":
            continue
        device_id = str(device["id"])
        session_store.revoke_device(device_id)
        device_registry.revoke(device_id)
        revoked.append(device_id)
    return tuple(revoked)


def local_bootstrap_allowed(request, *, allow_insecure: bool, bind_host: str,
                           hosted_runtime: bool, cloud_runtime_enabled: bool) -> bool:
    """Allow secretless first-run only on an unproxied local development server."""
    if (not allow_insecure or hosted_runtime or cloud_runtime_enabled
            or not is_loopback_host(bind_host)):
        return False
    # A local proxy can make public requests appear to originate from loopback.
    if _has_proxy_headers(request):
        return False
    client = request.client.host if request.client else ""
    return is_loopback_host(client)
