from __future__ import annotations

from copy import deepcopy
from urllib.parse import urlsplit

from .models import AI_MODES, ensure_choice


_PROVIDER_MODES = {"openai", "anthropic", "gemini", "azure_openai", "openrouter", "openai_compatible", "custom"}
_PERMISSION_STATES = {"allow", "ask", "deny"}


def normalize_ai_policy(policy: dict | None) -> dict:
    value = deepcopy(policy or {})
    mode = ensure_choice(value.get("mode", "disabled"), AI_MODES, "AI mode")
    value["mode"] = mode

    if mode == "disabled":
        # No provider may be silently used when a product is explicitly no-AI.
        return {"mode": "disabled"}

    if mode == "client_api":
        provider = str(value.get("provider") or "").strip().lower()
        if not provider:
            raise ValueError("Client API mode requires a provider")
        if provider not in _PROVIDER_MODES:
            raise ValueError(f"Unsupported client AI provider: {provider}")
        secret_ref = str(value.get("secret_ref") or "").strip()
        if not secret_ref.startswith("vault://") or len(secret_ref) <= len("vault://"):
            raise ValueError("Client API mode requires a vault:// secret reference; raw API keys are never product configuration")
        result = {"mode": mode, "secret_ref": secret_ref[:300], "provider": provider}
        if provider:
            result["provider"] = provider
        if value.get("model"):
            result["model"] = str(value["model"])[:200]
        if value.get("endpoint"):
            endpoint = str(value["endpoint"]).strip()
            parsed = urlsplit(endpoint)
            if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
                raise ValueError("Client provider endpoint must be an HTTPS URL without embedded credentials")
            result["endpoint"] = endpoint[:500]
        return result

    if mode == "managed":
        result = {"mode": mode, "route": str(value.get("route") or "default")[:120]}
        if value.get("monthly_budget") is not None:
            budget = float(value["monthly_budget"])
            if budget < 0:
                raise ValueError("monthly_budget cannot be negative")
            result["monthly_budget"] = budget
        return result

    if mode == "local":
        endpoint_ref = str(value.get("endpoint_ref") or "").strip()
        if not endpoint_ref.startswith(("runtime://", "vault://")) or len(endpoint_ref.split("://", 1)[1]) == 0:
            raise ValueError("Local AI mode requires a runtime:// or vault:// endpoint reference")
        return {
            "mode": mode,
            "endpoint_ref": endpoint_ref[:300],
            "model": str(value.get("model") or "auto")[:200],
        }

    # Hybrid policies route capability classes to named routes. Routes may point
    # to client, managed or local providers at runtime; credentials remain vault refs.
    routes = value.get("routes") or []
    if not isinstance(routes, list) or not routes:
        raise ValueError("Hybrid AI mode requires at least one route")
    normalized_routes = []
    seen_route_ids = set()
    for item in routes:
        if not isinstance(item, dict):
            raise ValueError("Hybrid routes must be objects")
        route_id = str(item.get("id") or "").strip()
        route_mode = str(item.get("mode") or "").strip()
        if not route_id or route_mode not in {"client_api", "managed", "local"}:
            raise ValueError("Each hybrid route requires an id and mode client_api/managed/local")
        route_id = route_id[:120]
        if route_id in seen_route_ids:
            raise ValueError(f"Duplicate hybrid route id: {route_id}")
        seen_route_ids.add(route_id)
        secret_ref = str(item.get("secret_ref") or "").strip()
        endpoint_ref = str(item.get("endpoint_ref") or "").strip()
        provider = str(item.get("provider") or "").strip().lower()
        if route_mode == "client_api" and (not secret_ref.startswith("vault://") or len(secret_ref) <= len("vault://")):
            raise ValueError(f"Hybrid client_api route {route_id} requires a vault:// secret reference")
        if route_mode == "local" and (not endpoint_ref.startswith(("runtime://", "vault://")) or len(endpoint_ref.split("://", 1)[1]) == 0):
            raise ValueError(f"Hybrid local route {route_id} requires a runtime:// or vault:// endpoint reference")
        if route_mode == "client_api" and not provider:
            raise ValueError(f"Hybrid client_api route {route_id} requires a provider")
        if provider and provider not in _PROVIDER_MODES:
            raise ValueError(f"Unsupported hybrid AI provider: {provider}")
        capabilities = item.get("capabilities") or []
        if not isinstance(capabilities, list):
            raise ValueError(f"Hybrid route {route_id} capabilities must be a list")
        normalized_routes.append({
            "id": route_id,
            "mode": route_mode,
            "capabilities": [str(v)[:120] for v in capabilities],
            "secret_ref": secret_ref[:300] or None,
            "endpoint_ref": endpoint_ref[:300] or None,
            "provider": provider[:120] or None,
            "model": str(item.get("model") or "")[:200] or None,
        })
    fallback_route = str(value.get("fallback_route") or normalized_routes[0]["id"]).strip()
    if fallback_route not in {item["id"] for item in normalized_routes}:
        raise ValueError("fallback_route must identify one of the configured hybrid routes")
    return {
        "mode": "hybrid",
        "routes": normalized_routes,
        "fallback_route": fallback_route[:120],
    }


def normalize_permissions(permissions: dict | None) -> dict:
    """Normalize a product permission allow-list.

    Missing permissions are denied by the runtime. Every explicit capability is
    one of allow/ask/deny; exported runtimes never infer access from Vishnu's
    owner capabilities.
    """
    value = deepcopy(permissions or {})
    output = {}
    for capability, state in value.items():
        key = str(capability).strip()
        normalized = str(state).strip().lower()
        if not key:
            raise ValueError("Permission capability names cannot be empty")
        if normalized not in _PERMISSION_STATES:
            raise ValueError(f"Unsupported permission state for {key}: {state}")
        output[key] = normalized
    return output


def permission_state(permissions: dict, capability: str) -> str:
    return normalize_permissions(permissions).get(str(capability), "deny")
