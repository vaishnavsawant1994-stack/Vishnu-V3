import json
import os
import pytest

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")

from PyQt6.QtCore import QUrl
from PyQt6.QtWidgets import QApplication, QDialog, QMessageBox, QInputDialog, QPushButton, QGroupBox

from projects.store import ProjectStore
from devices.continuity import ContinuityService
from knowledge.store import KnowledgeStore
from products.store import ProductStore
from ui.canonical_main_window import CanonicalMainWindow
from ui.main_window import MainWindow
from ui.workspaces_panel import WorkspaceEditor, WorkspacesPanel
from ui.workspace_studio import WorkspaceStudioDialog
from workspaces.store import WorkspaceStore


def test_desktop_workspaces_lists_owner_data_and_persists_management_actions(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    store = WorkspaceStore(tmp_path / "workspaces.sqlite3")
    projects = ProjectStore(tmp_path / "projects.sqlite3")
    project = projects.create(name="Continuity migration", goal="Plan the migration")
    workspace = store.create("owner", name="Engineering", description="Long-running work", workspace_type="development")
    store.link_project("owner", workspace["id"], project["id"])
    panel = WorkspacesPanel({"workspace_store": store, "base_project_store": projects})

    panel._open_workspace_link(QUrl(f"workspace:{workspace['id']}"))
    assert panel.selected_id == workspace["id"]
    assert panel.detail_title.text() == "Engineering"
    assert "Continuity migration" in panel.detail.toPlainText()

    panel.toggle_pin()
    assert store.get("owner", workspace["id"])["is_pinned"] is True
    assert panel.pin_button.text() == "Unpin"

    monkeypatch.setattr(QMessageBox, "question", lambda *_args, **_kwargs: QMessageBox.StandardButton.Yes)
    panel.toggle_archive()
    assert store.get("owner", workspace["id"])["status"] == "archived"
    panel.status.setCurrentIndex(panel.status.findData("archived"))
    panel._open_workspace_link(QUrl(f"workspace:{workspace['id']}"))
    assert panel.archive_button.text() == "Restore"
    panel.toggle_archive()
    assert store.get("owner", workspace["id"])["status"] == "active"

    panel.close()
    app.processEvents()


def test_desktop_workspace_create_uses_canonical_store_and_page_is_routed(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    store = WorkspaceStore(tmp_path / "workspaces.sqlite3")
    panel = WorkspacesPanel({"workspace_store": store})
    monkeypatch.setattr(WorkspaceEditor, "exec", lambda _self: QDialog.DialogCode.Accepted)
    monkeypatch.setattr(WorkspaceEditor, "values", lambda _self: {
        "name": "Research", "description": "Evidence and reading", "workspace_type": "research"
    })
    panel.create_workspace()
    created = store.list("owner")
    assert len(created) == 1
    assert created[0]["name"] == "Research"
    assert panel.selected_id == created[0]["id"]

    assert "Workspaces" in CanonicalMainWindow.NAV
    opened = []
    page = MainWindow._build_page(
        type("Owner", (), {"runtime": {"workspace_store": store}, "_show_page": lambda self, name: opened.append(name)})(),
        "Workspaces",
    )
    assert isinstance(page, WorkspacesPanel)
    page.selected_id = created[0]["id"]
    page._open_projects()
    assert opened == ["Projects"]

    panel.close()
    page.close()
    app.processEvents()


def test_main_window_routes_workspace_studio_action_to_canonical_project_dialog():
    opened = []
    shown = []
    project_page = type("ProjectsPage", (), {"open_project": lambda _self, project_id: opened.append(project_id) or True})()
    window = type("Window", (), {
        "pages": {"Projects": project_page, "Agent Workforce": object()},
        "_show_page": lambda _self, name: shown.append(name),
    })()

    assert MainWindow._open_workspace_project(window, "project-canonical") is True
    assert MainWindow._open_workspace_agents(window) is True
    assert shown == ["Projects", "Agent Workforce"]
    assert opened == ["project-canonical"]


def test_desktop_workspace_links_existing_canonical_project(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    store = WorkspaceStore(tmp_path / "workspaces.sqlite3")
    projects = ProjectStore(tmp_path / "projects.sqlite3")
    project = projects.create(name="Knowledge review", goal="Review verified sources")
    workspace = store.create("owner", name="Research")
    panel = WorkspacesPanel({"workspace_store": store, "base_project_store": projects})
    panel._open_workspace_link(QUrl(f"workspace:{workspace['id']}"))
    monkeypatch.setattr(
        QInputDialog,
        "getItem",
        lambda _self, *_args, **_kwargs: (f"Knowledge review · {project['id'][:8]}", True),
    )
    panel.link_project()
    linked = store.linked_projects("owner", workspace["id"])
    assert len(linked) == 1
    assert linked[0]["resource_id"] == project["id"]
    assert "Knowledge review" in panel.detail.toPlainText()
    panel.close()
    app.processEvents()


def test_desktop_workspace_opens_selected_canonical_linked_project(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    store = WorkspaceStore(tmp_path / "workspaces.sqlite3")
    projects = ProjectStore(tmp_path / "projects.sqlite3")
    project = projects.create(name="Workspace destination", goal="Open this canonical project")
    workspace = store.create("owner", name="Build")
    store.link_project("owner", workspace["id"], project["id"])
    opened = []
    panel = WorkspacesPanel(
        {"workspace_store": store, "base_project_store": projects},
        open_project=lambda project_id: opened.append(project_id) or True,
    )
    panel._open_workspace_link(QUrl(f"workspace:{workspace['id']}"))
    monkeypatch.setattr(
        QInputDialog, "getItem",
        lambda _self, _title, _prompt, items, *_args, **_kwargs: (items[0], True),
    )
    panel.open_linked_project_button.click()
    assert opened == [project["id"]]
    panel.close()
    app.processEvents()


def test_desktop_workspace_linked_project_open_failure_is_reported(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    store = WorkspaceStore(tmp_path / "workspaces.sqlite3")
    projects = ProjectStore(tmp_path / "projects.sqlite3")
    project = projects.create(name="Project that closes", goal="Simulate stale UI state")
    workspace = store.create("owner", name="Build")
    store.link_project("owner", workspace["id"], project["id"])
    messages = []
    monkeypatch.setattr(
        QInputDialog, "getItem",
        lambda _self, _title, _prompt, items, *_args, **_kwargs: (items[0], True),
    )
    monkeypatch.setattr(QMessageBox, "information", lambda *_args: messages.append(_args[1:3]))
    panel = WorkspacesPanel(
        {"workspace_store": store, "base_project_store": projects},
        open_project=lambda _project_id: False,
    )
    panel._open_workspace_link(QUrl(f"workspace:{workspace['id']}"))
    panel.open_linked_project_button.click()
    assert messages == [("Open Linked Project", "That Project is no longer available.")]
    panel.close()
    app.processEvents()


def test_desktop_workspace_with_only_stale_project_links_fails_closed(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    store = WorkspaceStore(tmp_path / "workspaces.sqlite3")
    projects = ProjectStore(tmp_path / "projects.sqlite3")
    workspace = store.create("owner", name="Build")
    store.link_project("owner", workspace["id"], "deleted-project")
    messages = []
    monkeypatch.setattr(QMessageBox, "information", lambda *_args: messages.append(_args[1:3]))
    panel = WorkspacesPanel(
        {"workspace_store": store, "base_project_store": projects},
        open_project=lambda _project_id: pytest.fail("stale Project link must not be opened"),
    )
    panel._open_workspace_link(QUrl(f"workspace:{workspace['id']}"))
    panel.open_linked_project_button.click()
    assert messages == [("Open Linked Project", "This Workspace has no available linked Projects.")]
    panel.close()
    app.processEvents()


def test_desktop_workspace_links_and_unlinks_canonical_knowledge(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    store = WorkspaceStore(tmp_path / "workspaces.sqlite3")
    knowledge = KnowledgeStore(tmp_path / "knowledge.sqlite3", tmp_path / "objects")
    document = knowledge.ingest(
        filename="design-notes.md", data=b"Workspace design reference", title="Design notes",
        media_type="text/markdown", metadata={"knowledge_kind": "note"},
    )
    workspace = store.create("owner", name="Product design")
    panel = WorkspacesPanel({"workspace_store": store, "knowledge_store": knowledge})
    panel._open_workspace_link(QUrl(f"workspace:{workspace['id']}"))

    monkeypatch.setattr(
        QInputDialog, "getItem",
        lambda _self, _title, _prompt, items, *_args, **_kwargs: (items[0], True),
    )
    panel.link_knowledge_button.click()
    linked = store.linked_resources("owner", workspace["id"], "knowledge")
    assert [item["resource_id"] for item in linked] == [document["id"]]
    assert "Linked Knowledge sources: 1" in panel.detail.toPlainText()
    assert "Design notes" in panel.detail.toPlainText()

    panel.unlink_resource_button.click()
    assert store.linked_resources("owner", workspace["id"], "knowledge") == []
    panel.close()
    app.processEvents()


def test_desktop_workspace_studio_saves_reopens_and_deletes_live_reference_layout(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    store = WorkspaceStore(tmp_path / "workspaces.sqlite3")
    projects = ProjectStore(tmp_path / "projects.sqlite3")
    project = projects.create(name="Studio project", goal="Test a saved view")
    projects.add_task(project["id"], title="Review launch plan", status="queued", due_date="2026-12-01")
    projects.add_file(project["id"], title="Launch brief", url="https://example.test/brief", kind="link")
    projects.add_file(project["id"], title="Old brief", url="https://example.test/old-brief", kind="link")
    projects.add_upload(project["id"], title="Workspace mark.png", media_type="image/png", content=b"safe-image-data")
    projects.save_deliverable(project["id"], title="Release notes", content="Approved release notes.")
    old_file = next(item for item in projects.get(project["id"])["files"] if item["title"] == "Old brief")
    projects.set_file_trashed(project["id"], old_file["id"], trashed=True)
    knowledge = KnowledgeStore(tmp_path / "knowledge.sqlite3", tmp_path / "objects")
    document = knowledge.ingest(
        filename="studio-source.md", data=b"Private source text", title="Studio source",
        media_type="text/markdown", metadata={"knowledge_kind": "note"},
    )
    products = ProductStore(tmp_path / "products.sqlite3")
    project_product = products.create_from_project(projects.get(project["id"]))
    products.create(name="Unrelated product", description="Must not appear in this Workspace.")
    workspace = store.create("owner", name="Studio Workspace", description="Saved layouts")
    store.link_project("owner", workspace["id"], project["id"])
    store.link_resource("owner", workspace["id"], "knowledge", document["id"])
    continuity = ContinuityService(tmp_path / "continuity.sqlite3")
    conversation_id = continuity.create_thread(
        "Weekly planning", context={"conversation_kind": "workspace", "workspace_id": workspace["id"], "owner_id": "owner"}
    )
    continuity.append(conversation_id, device_id=None, kind="user_message", payload={"text": "Private conversation body"})
    continuity.create_thread(
        "Other owner thread", context={"conversation_kind": "workspace", "workspace_id": workspace["id"], "owner_id": "another-owner"}
    )
    workforce = type("Workforce", (), {
        "project_team": lambda _self, project_id: [
            {"role": "coding", "state": "idle", "is_manager": False, "current_work_order_id": None}
        ]
    })()
    runtime = {"workspace_store": store, "base_project_store": projects, "knowledge_store": knowledge,
               "products": products,
               "agent_workforce": workforce, "continuity": continuity}
    opened_projects = []
    opened_agents = []
    opened_conversations = []
    opened_products = []

    monkeypatch.setattr(QInputDialog, "getText", lambda *_args, **_kwargs: ("Planning view", True))
    studio = WorkspaceStudioDialog(
        runtime, workspace, open_project=opened_projects.append,
        open_agents=lambda: opened_agents.append("Agent Workforce"),
        open_conversation=opened_conversations.append,
        open_product=opened_products.append,
    )
    studio.new_button.click()
    studio.panel_type.setCurrentIndex(studio.panel_type.findData("linked_projects"))
    studio.add_button.click()
    studio.panel_type.setCurrentIndex(studio.panel_type.findData("knowledge"))
    studio.add_button.click()
    studio.panel_type.setCurrentIndex(studio.panel_type.findData("work_items"))
    studio.add_button.click()
    studio.panel_type.setCurrentIndex(studio.panel_type.findData("project_files"))
    studio.add_button.click()
    studio.panel_type.setCurrentIndex(studio.panel_type.findData("project_images"))
    studio.add_button.click()
    studio.panel_type.setCurrentIndex(studio.panel_type.findData("project_deliverables"))
    studio.add_button.click()
    studio.panel_type.setCurrentIndex(studio.panel_type.findData("product"))
    studio.add_button.click()
    studio.panel_type.setCurrentIndex(studio.panel_type.findData("agents"))
    studio.add_button.click()
    studio.panel_type.setCurrentIndex(studio.panel_type.findData("conversation"))
    studio.add_button.click()
    studio.mode_selector.setCurrentIndex(studio.mode_selector.findData("list"))
    studio.save_button.click()

    saved = store.list_studio_views("owner", workspace["id"])
    assert len(saved) == 1
    assert saved[0]["name"] == "Planning view"
    assert saved[0]["layout"]["mode"] == "list"
    assert saved[0]["layout"]["split_ratio"] == 50
    assert [panel["type"] for panel in saved[0]["layout"]["panels"]] == ["linked_projects", "knowledge", "work_items", "project_files", "project_images", "project_deliverables", "product", "agents", "conversation"]
    assert "Private source text" not in str(saved[0]["layout"])
    assert "Studio project" in studio._panel_text(saved[0]["layout"]["panels"][0])
    assert "Studio source" in studio._panel_text(saved[0]["layout"]["panels"][1])
    assert "Review launch plan · queued · Due 2026-12-01" in studio._panel_text(saved[0]["layout"]["panels"][2])
    assert "Launch brief · link" in studio._panel_text(saved[0]["layout"]["panels"][3])
    assert "Old brief" not in studio._panel_text(saved[0]["layout"]["panels"][3])
    assert "Workspace mark.png · image/png" in studio._panel_text(saved[0]["layout"]["panels"][4])
    assert "Release notes · Deliverable · v1" in studio._panel_text(saved[0]["layout"]["panels"][5])
    assert project_product["name"] in studio._panel_text(saved[0]["layout"]["panels"][6])
    assert "Unrelated product" not in studio._panel_text(saved[0]["layout"]["panels"][6])
    assert "Studio project · coding · idle" in studio._panel_text(saved[0]["layout"]["panels"][7])
    conversation_text = studio._panel_text(saved[0]["layout"]["panels"][8])
    assert "Weekly planning · 1 events" in conversation_text
    assert "Other owner thread" not in conversation_text
    assert "Private conversation body" not in conversation_text
    open_buttons = []
    for index in range(studio.canvas_layout.count()):
        card = studio.canvas_layout.itemAt(index).widget()
        if isinstance(card, QGroupBox) and card.title() in {"Work items", "Project files", "Project images", "Project deliverables"}:
            button = next((item for item in card.findChildren(QPushButton) if item.text() == "Open Studio project"), None)
            assert button is not None
            open_buttons.append(button)
    assert len(open_buttons) == 4
    for button in open_buttons:
        button.click()
    assert opened_projects == [project["id"]] * 4
    for index in range(studio.canvas_layout.count()):
        card = studio.canvas_layout.itemAt(index).widget()
        if isinstance(card, QGroupBox) and card.title() == "Project Agents":
            next(button for button in card.findChildren(QPushButton) if button.text() == "Open Agent Workforce").click()
            break
    assert opened_agents == ["Agent Workforce"]
    for index in range(studio.canvas_layout.count()):
        card = studio.canvas_layout.itemAt(index).widget()
        if isinstance(card, QGroupBox) and card.title() == "Project Products":
            next(button for button in card.findChildren(QPushButton)
                 if button.text() == f"Open Product: {project_product['name']}").click()
            break
    assert opened_products == [project_product["id"]]
    for index in range(studio.canvas_layout.count()):
        card = studio.canvas_layout.itemAt(index).widget()
        if isinstance(card, QGroupBox) and card.title() == "Workspace Conversations":
            next(button for button in card.findChildren(QPushButton)
                 if button.text() == "Open conversation: Weekly planning").click()
            break
    assert opened_conversations == [conversation_id]
    studio.mode_selector.setCurrentIndex(studio.mode_selector.findData("split"))
    studio.split_ratio_selector.setValue(60)
    studio.save_button.click()

    reopened = WorkspaceStudioDialog(runtime, workspace)
    assert reopened.view_selector.currentText() == "Planning view"
    assert reopened.mode == "split"
    assert reopened.split_ratio == 60
    assert len(reopened.panels) == 9
    assert store.delete_studio_view("someone-else", workspace["id"], "Planning view") is False
    monkeypatch.setattr(QMessageBox, "question", lambda *_args, **_kwargs: QMessageBox.StandardButton.Yes)
    reopened.delete_button.click()
    assert store.list_studio_views("owner", workspace["id"]) == []
    assert projects.get(project["id"]) is not None
    assert knowledge.detail(document["id"]) is not None
    studio.close()
    reopened.close()
    app.processEvents()


def test_workspace_studio_store_accepts_workspace_ui_panel_types(tmp_path):
    store = WorkspaceStore(tmp_path / "workspaces.sqlite3")
    workspace = store.create("owner", name="Panel contract")
    for panel_type in ("workspace_overview", "linked_projects", "work_items", "project_files", "project_images", "project_deliverables", "product", "product_artifacts", "knowledge"):
        store.save_studio_view(
            "owner", workspace["id"], name=panel_type,
            layout={"version": 1, "mode": "grid", "split_ratio": 50,
                    "panels": [{"type": panel_type, "resource_type": "workspace",
                                "resource_id": workspace["id"]}]},
        )
    assert {row["name"] for row in store.list_studio_views("owner", workspace["id"])} == {
        "workspace_overview", "linked_projects", "work_items", "project_files", "project_images", "project_deliverables", "product", "product_artifacts", "knowledge",
    }


def test_workspace_studio_product_artifacts_reads_build_state_without_exposing_paths(tmp_path):
    app = QApplication.instance() or QApplication([])
    projects = ProjectStore(tmp_path / "projects.sqlite3")
    project = projects.create(name="Artifact Project", goal="Track a local product build")
    products = ProductStore(tmp_path / "products.sqlite3")
    product = products.create(
        name="Artifact Product", description="Local build", source_project_id=project["id"], targets=["web"],
    )
    build = products.request_build(product["id"], target="web")
    workspace_store = WorkspaceStore(tmp_path / "workspaces.sqlite3")
    workspace = workspace_store.create("owner", name="Artifact Workspace")
    workspace_store.link_project("owner", workspace["id"], project["id"])
    opened_products = []
    studio = WorkspaceStudioDialog(
        {"workspace_store": workspace_store, "base_project_store": projects, "products": products},
        workspace, open_product=opened_products.append,
    )

    panel = {"type": "product_artifacts", "resource_type": "workspace", "resource_id": workspace["id"]}
    text = studio._panel_text(panel)
    assert f"Artifact Project · Artifact Product · Web · v{build['version']} · Build Requested" in text
    assert "artifact_uri" not in text
    assert str(tmp_path) not in text

    # A successful canonical build may carry a private artifact URI. The
    # Workspace panel may show a safe filename, but must never reveal its path.
    with products.con() as con:
        con.execute(
            "UPDATE product_builds SET status=?,artifact_name=?,metadata_json=? WHERE id=?",
            ("succeeded", r"C:\private\release.zip",
             json.dumps({"artifact_ready": True, "artifact_uri": r"C:\private\builds\release.zip"}), build["id"]),
        )
    text = studio._panel_text(panel)
    assert "Artifact ready · release.zip" in text
    assert "C:\\private" not in text
    assert "artifact_uri" not in text

    studio.panels = [panel]
    studio._render()
    card = next(studio.canvas_layout.itemAt(i).widget()
                for i in range(studio.canvas_layout.count())
                if isinstance(studio.canvas_layout.itemAt(i).widget(), QGroupBox))
    assert card.title() == "Product Builds & Artifacts"
    open_button = next(button for button in card.findChildren(QPushButton)
                       if button.text() == "Open Product: Artifact Product")
    open_button.click()
    assert opened_products == [product["id"]]
    studio.close()
    app.processEvents()


def test_desktop_workspace_storage_error_is_visible_and_retryable(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    store = WorkspaceStore(tmp_path / "workspaces.sqlite3")
    store.create("owner", name="Recovery plan")
    panel = WorkspacesPanel({"workspace_store": store})
    original_list = store.list
    monkeypatch.setattr(store, "list", lambda *_args, **_kwargs: (_ for _ in ()).throw(OSError("disk unavailable")))
    panel.refresh()
    assert "could not be loaded (OSError)" in panel.listing.toPlainText()
    assert not panel.edit_button.isEnabled()
    monkeypatch.setattr(store, "list", original_list)
    panel.refresh_button.click()
    assert "Recovery plan" in panel.listing.toPlainText()
    panel.close()
    app.processEvents()


def test_desktop_workspace_detail_storage_error_disables_actions_and_refresh_recovers(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    store = WorkspaceStore(tmp_path / "workspaces.sqlite3")
    workspace = store.create("owner", name="Recovery detail")
    panel = WorkspacesPanel({"workspace_store": store})
    panel.selected_id = workspace["id"]
    original_linked_projects = store.linked_projects
    monkeypatch.setattr(
        store, "linked_projects",
        lambda *_args, **_kwargs: (_ for _ in ()).throw(OSError("disk unavailable")),
    )

    panel.refresh()

    assert panel.detail_title.text() == "Workspace details unavailable"
    assert "could not be loaded (OSError)" in panel.detail.toPlainText()
    assert not panel.edit_button.isEnabled()

    monkeypatch.setattr(store, "linked_projects", original_linked_projects)
    panel.refresh_button.click()
    assert panel.detail_title.text() == "Recovery detail"
    assert panel.edit_button.isEnabled()
    panel.close()
    app.processEvents()


def test_desktop_workspace_open_storage_error_is_visible_and_does_not_escape_qt_slot(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    store = WorkspaceStore(tmp_path / "workspaces.sqlite3")
    workspace = store.create("owner", name="Open recovery")
    panel = WorkspacesPanel({"workspace_store": store})
    warnings = []
    monkeypatch.setattr(QMessageBox, "warning", lambda *args: warnings.append(args[1:3]))
    monkeypatch.setattr(
        store, "touch_opened",
        lambda *_args, **_kwargs: (_ for _ in ()).throw(OSError("disk unavailable")),
    )

    panel._open_workspace_link(QUrl(f"workspace:{workspace['id']}"))

    assert warnings == [("Open Workspace", "Workspace could not be opened (OSError). Check local storage and retry.")]
    assert not panel.edit_button.isEnabled()
    panel.close()
    app.processEvents()


def test_desktop_workspace_pin_storage_error_is_reported_and_retryable(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    store = WorkspaceStore(tmp_path / "workspaces.sqlite3")
    workspace = store.create("owner", name="Pin recovery")
    panel = WorkspacesPanel({"workspace_store": store})
    panel._open_workspace_link(QUrl(f"workspace:{workspace['id']}"))
    warnings = []
    monkeypatch.setattr(QMessageBox, "warning", lambda *args: warnings.append(args[1:3]))
    monkeypatch.setattr(
        store, "update",
        lambda *_args, **_kwargs: (_ for _ in ()).throw(OSError("disk unavailable")),
    )

    panel.pin_button.click()

    assert warnings == [("Pin Workspace", "Pin Workspace could not be completed (OSError). Check local storage and retry.")]
    assert panel.detail_title.text() == "Pin recovery"
    assert panel.pin_button.isEnabled()
    assert store.get("owner", workspace["id"])["is_pinned"] is False
    panel.close()
    app.processEvents()


def test_desktop_workspace_link_lookup_storage_error_is_reported_without_escaping_slot(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    store = WorkspaceStore(tmp_path / "workspaces.sqlite3")
    projects = ProjectStore(tmp_path / "projects.sqlite3")
    projects.create(name="Link candidate", goal="Existing Project")
    workspace = store.create("owner", name="Link recovery")
    panel = WorkspacesPanel({"workspace_store": store, "base_project_store": projects})
    panel._open_workspace_link(QUrl(f"workspace:{workspace['id']}"))
    warnings = []
    monkeypatch.setattr(QMessageBox, "warning", lambda *args: warnings.append(args[1:3]))
    monkeypatch.setattr(
        store, "get",
        lambda *_args, **_kwargs: (_ for _ in ()).throw(OSError("disk unavailable")),
    )

    panel.link_project_button.click()

    assert warnings == [("Link Project", "Link Project could not be completed (OSError). Check local storage and retry.")]
    assert not panel.link_project_button.isEnabled()
    assert store.linked_projects("owner", workspace["id"]) == []
    panel.close()
    app.processEvents()


def test_desktop_workspace_unlink_lookup_storage_error_is_reported_without_escaping_slot(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    store = WorkspaceStore(tmp_path / "workspaces.sqlite3")
    projects = ProjectStore(tmp_path / "projects.sqlite3")
    project = projects.create(name="Unlink candidate", goal="Existing Project")
    workspace = store.create("owner", name="Unlink recovery")
    store.link_project("owner", workspace["id"], project["id"])
    panel = WorkspacesPanel({"workspace_store": store, "base_project_store": projects})
    panel._open_workspace_link(QUrl(f"workspace:{workspace['id']}"))
    warnings = []
    monkeypatch.setattr(QMessageBox, "warning", lambda *args: warnings.append(args[1:3]))
    original_linked_projects = store.linked_projects
    monkeypatch.setattr(
        store, "linked_projects",
        lambda *_args, **_kwargs: (_ for _ in ()).throw(OSError("disk unavailable")),
    )

    panel.unlink_resource_button.click()

    assert warnings == [("Unlink Resource", "Unlink Resource could not be completed (OSError). Check local storage and retry.")]
    assert not panel.unlink_resource_button.isEnabled()
    monkeypatch.setattr(store, "linked_projects", original_linked_projects)
    assert store.linked_projects("owner", workspace["id"])[0]["resource_id"] == project["id"]
    panel.close()
    app.processEvents()
