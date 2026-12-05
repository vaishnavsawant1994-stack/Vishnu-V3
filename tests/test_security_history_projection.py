import os
from types import SimpleNamespace

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")

from PyQt6.QtWidgets import QApplication

from activities.security_history import SecurityHistoryProjection
from ui.control_panel import ControlPanel


class _AuditStore:
    def audit_entries(self, *, category, limit):
        assert limit == SecurityHistoryProjection.PER_CATEGORY_SCAN
        return [
            {
                "id": f"audit-{category}",
                "category": category,
                "action": "completed",
                "created_at": "2026-11-16T12:00:00+00:00",
                "payload": {
                    "execution_id": "exec-1",
                    "password": "never-display-this",
                    "session_id": "never-display-this-either",
                },
            }
        ] if category == "approval" else []


def test_security_history_reuses_audit_projection_and_redacts_sensitive_fields():
    rows = SecurityHistoryProjection(_AuditStore()).list()

    assert len(rows) == 1
    assert rows[0]["label"] == "Approval"
    assert rows[0]["details"] == {
        "execution_id": "exec-1",
        "password": "[redacted]",
        "session_id": "[redacted]",
    }


def test_security_history_bounds_owner_requested_page_size():
    assert len(SecurityHistoryProjection(_AuditStore()).list(limit=0)) <= 1
    assert SecurityHistoryProjection(_AuditStore()).list(limit=10000) == SecurityHistoryProjection(_AuditStore()).list(limit=200)


def test_desktop_owner_control_center_exposes_redacted_security_history():
    app = QApplication.instance() or QApplication([])
    runtime = {
        "memory": _AuditStore(),
        "second_brain": SimpleNamespace(graph=lambda: {"nodes": [], "edges": []}),
        "tools": SimpleNamespace(all=lambda: [], settings=SimpleNamespace(autonomy_mode="ask")),
        "automations": SimpleNamespace(list=lambda: []),
        "device_registry": SimpleNamespace(list=lambda: []),
        "device_gateway": SimpleNamespace(online=lambda: []),
        "integrations": SimpleNamespace(list=lambda: []),
        "preferences": SimpleNamespace(snapshot=lambda: {}),
    }

    panel = ControlPanel(runtime)

    tab_names = [panel.tabs.tabText(index) for index in range(panel.tabs.count())]
    assert "Security History" in tab_names
    rendered = panel.views["Security History"].toPlainText()
    assert "Recent protected actions" in rendered
    assert "never-display-this" not in rendered
    assert "[redacted]" in rendered
    panel.close()
    app.processEvents()
