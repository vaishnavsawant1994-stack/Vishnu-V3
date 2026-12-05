from __future__ import annotations


class WorkEventAudit:
    """Read-only, payload-free adapter for canonical Work event history."""

    category = "work"

    def __init__(self, work_store):
        self.work_store = work_store

    def entries(self, limit=1000):
        if self.work_store is None or not callable(getattr(self.work_store, "list_recent_work_events", None)):
            return []
        return [
            {
                "id": row["id"],
                "category": "work",
                "action": row["event_type"],
                "created_at": row["created_at"],
                "payload": {
                    "work_order_id": row["work_order_id"],
                    "attempt_id": row.get("attempt_id"),
                    "plan_id": row["plan_id"],
                    "project_id": row.get("project_id"),
                    "project_task_id": row.get("project_task_id"),
                    "title": row.get("title", ""),
                },
            }
            for row in self.work_store.list_recent_work_events(limit=limit)
        ]
