from __future__ import annotations

from activities.projection import ActivitiesProjection


class SecurityHistoryProjection:
    """Bounded, redacted owner view over existing protected-action audit rows."""

    CATEGORIES = (
        "approval",
        "tool",
        "recovery",
        "verification",
        "reauth",
        "privacy",
        "security",
        "device",
        "owner-product",
        "policy",
    )
    PER_CATEGORY_SCAN = 200

    def __init__(self, audit_store):
        self.audit_store = audit_store

    def list(self, *, limit: int = 100) -> list[dict]:
        bounded = max(1, min(int(limit), 200))
        rows = []
        for category in self.CATEGORIES:
            rows.extend(
                self.audit_store.audit_entries(
                    category=category,
                    limit=self.PER_CATEGORY_SCAN,
                )
            )
        rows.sort(
            key=lambda row: (str(row.get("created_at") or ""), str(row.get("id") or "")),
            reverse=True,
        )
        return [ActivitiesProjection.project_entry(row) for row in rows[:bounded]]
