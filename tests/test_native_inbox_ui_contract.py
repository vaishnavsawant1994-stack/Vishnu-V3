from pathlib import Path
import os
from types import MethodType, SimpleNamespace

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")

from PyQt6.QtWidgets import QApplication, QDialog, QLabel, QMainWindow, QPushButton, QTextBrowser, QVBoxLayout, QWidget

from security.approvals import ApprovalManager
from ui.main_window import MainWindow
from ui.work_detail_panel import WorkDetailPage


ROOT = Path(__file__).resolve().parents[1]
SOURCE = (ROOT / "ui" / "main_window.py").read_text(encoding="utf-8")


def test_native_inbox_projects_canonical_pending_approvals_and_keeps_executor_authority():
    assert '"Inbox"' in SOURCE.split("class MainWindow", 1)[1].split("STATE_COPY", 1)[0]
    assert 'approvals.list_pending(owner_id="owner")' in SOURCE
    assert 'self.executor.approve(approval["approval_id"])' in SOURCE
    assert 'self.executor.reject(approval["approval_id"])' in SOURCE
    assert "Approve once…" in SOURCE
    assert "originally approved parameters" in SOURCE


def test_native_inbox_requires_explicit_confirmation_for_each_decision():
    decision_handler = SOURCE.split("def _decide_inbox_approval", 1)[1].split("def ", 1)[0]
    assert decision_handler.count("QMessageBox.question(") == 2
    assert decision_handler.count("QMessageBox.StandardButton.Yes") >= 2


def test_native_inbox_renders_pending_approval_from_the_canonical_manager():
    app = QApplication.instance() or QApplication([])
    manager = ApprovalManager()
    manager.create(
        "execution-1", "tools.write", {"path": "notes.txt"},
        destination="local notes", data_classification="personal",
    )
    class Owner:
        pass

    owner = Owner()
    owner.executor = SimpleNamespace(approvals=manager)
    owner.runtime = {
        "work_attention_service": SimpleNamespace(summary=lambda **_: {
            "items": [{
                "kind": "blocked", "title": "Work is blocked", "summary": "Project task",
                "reason": "Needs an owner decision", "severity": "attention",
                "project_name": "Home project",
            }],
        })
    }
    owner._refresh_inbox = MethodType(MainWindow._refresh_inbox, owner)
    owner._decide_inbox_approval = MethodType(MainWindow._decide_inbox_approval, owner)
    page = QWidget()
    layout = QVBoxLayout(page)

    MainWindow._inbox_content(owner, layout)

    assert any(button.text() == "Approve once…" for button in page.findChildren(QPushButton))
    labels = [label.text() for label in page.findChildren(QLabel)]
    assert any("tools.write" in label for label in labels)
    assert any("local notes" in label for label in labels)
    assert any("Work is blocked" in label for label in labels)
    assert any("Needs an owner decision" in label for label in labels)
    page.close()
    app.processEvents()


def test_attention_item_opens_read_only_canonical_work_detail(monkeypatch):
    app = QApplication.instance() or QApplication([])
    calls = []

    class WorkDetailService:
        def __init__(self, runtime, store):
            assert runtime["advanced_autonomy"] is autonomy
            assert store is project_store

        def detail(self, project_id, plan_id, task_id):
            calls.append((project_id, plan_id, task_id))
            return {
                "title": "Blocked task",
                "objective": "Inspect the result",
                "execution_status": "BLOCKED",
                "safe_next_action": {"type": "inspect_work"},
                "claims": [{"payload": {"session_id": "private-session-id"}}],
            }

    class Autonomy:
        def work_plan(self, plan_id, *, owner_id):
            assert (plan_id, owner_id) == ("plan-1", "owner")
            return {"work_orders": [{
                "id": "order-1",
                "resource_scope": {"metadata": {"p10_task_id": "task-1"}},
            }]}

    autonomy = Autonomy()
    project_store = object()
    owner = QMainWindow()
    owner.runtime = {"advanced_autonomy": autonomy, "base_project_store": project_store}
    rendered = {}
    monkeypatch.setattr("server.work_order_detail_api.WorkOrderDetailService", WorkDetailService)

    def capture_dialog(dialog):
        rendered["text"] = "\n".join(view.toPlainText() for view in dialog.findChildren(QTextBrowser))
        return 0

    monkeypatch.setattr(QDialog, "exec", capture_dialog)
    MainWindow._open_attention_detail(owner, {
        "project_id": "project-1", "plan_id": "plan-1", "work_order_id": "order-1",
    })

    assert calls == [("project-1", "plan-1", "task-1")]
    assert "BLOCKED" in rendered["text"]
    assert "private-session-id" not in rendered["text"]
    assert "[redacted]" in rendered["text"]
    owner.close()
    app.processEvents()


def test_attention_item_uses_persistent_read_only_work_detail_page(monkeypatch):
    app = QApplication.instance() or QApplication([])
    calls = []

    class WorkDetailService:
        def __init__(self, runtime, store):
            pass

        def detail(self, project_id, plan_id, task_id):
            calls.append((project_id, plan_id, task_id))
            return {
                "title": "Inspect release evidence",
                "objective": "Read the canonical evidence before continuing",
                "execution_status": "WAITING_APPROVAL",
                "canonical_status": "waiting_approval",
                "claims": [{"payload": {"session_id": "private-session-id"}}],
                "read_only": True,
            }

    class Autonomy:
        def work_plan(self, plan_id, *, owner_id):
            return {"work_orders": [{
                "id": "order-2",
                "resource_scope": {"metadata": {"p10_task_id": "task-2"}},
            }]}

    owner = QMainWindow()
    owner.runtime = {"advanced_autonomy": Autonomy(), "base_project_store": object()}
    owner.current_page = "Live Work"
    owner._show_page = MethodType(lambda self, name: setattr(self, "current_page", name), owner)
    owner._open_attention_detail = MethodType(MainWindow._open_attention_detail, owner)
    page = WorkDetailPage(on_back=owner._show_page, parent=owner)
    owner.pages = {"Work Detail": page}
    monkeypatch.setattr("server.work_order_detail_api.WorkOrderDetailService", WorkDetailService)

    MainWindow.open_work_detail(owner, "project-2", "plan-2", "order-2")

    assert calls == [("project-2", "plan-2", "task-2")]
    assert owner.current_page == "Work Detail"
    assert page.heading.text() == "Inspect release evidence"
    assert page.summary.text().startswith("Waiting Approval")
    assert page.tabs.count() == 5
    assert "private-session-id" not in "\n".join(
        page.tabs.widget(index).toPlainText() for index in range(page.tabs.count())
    )
    page.back.click()
    assert owner.current_page == "Live Work"
    owner.close()
    app.processEvents()
