"""Fail-closed checks for the opt-in local Direct Home development mode."""

from __future__ import annotations

import ipaddress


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
    if any(request.headers.get(name) for name in (
        "forwarded", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto",
    )):
        return False
    client = request.client.host if request.client else ""
    return is_loopback_host(client)
