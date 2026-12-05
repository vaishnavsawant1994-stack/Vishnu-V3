from __future__ import annotations


class WorkflowRunAudit:
    """Read-only summary source for the latest persisted workflow run state."""

    category = "workflow"

    def __init__(self, automation_engine, binding_provider=None):
        self.automation_engine = automation_engine
        self.binding_provider = binding_provider

    def entries(self, limit=1000):
        reader = getattr(self.automation_engine, "recent_workflow_run_summaries", None)
        if not callable(reader):
            return []
        kwargs = {}
        if self.binding_provider is not None:
            binding = self.binding_provider()
            if binding is None:
                return []
            kwargs = {
                "device_id": binding.device_id,
                "session_id": binding.session_id,
                "restrict_binding": True,
            }
        rows = reader(limit=limit, **kwargs)
        return [
            {
                "id": f"workflow-run:{row['id']}",
                "category": "workflow",
                "action": f"workflow.run.{row['status']}",
                "created_at": row["updated_at"],
                "payload": {
                    "run_id": row["id"],
                    "workflow_id": row["workflow_id"],
                    "title": row.get("title") or "Workflow",
                    "run_status": row["status"],
                },
            }
            for row in rows
        ]
