from __future__ import annotations

from html import escape

from PyQt6.QtWidgets import (
    QComboBox,
    QDialog,
    QDialogButtonBox,
    QFormLayout,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QMessageBox,
    QInputDialog,
    QPushButton,
    QSplitter,
    QTextBrowser,
    QVBoxLayout,
    QWidget,
)

from workspaces.store import WorkspaceStore
from ui.workspace_studio import WorkspaceStudioDialog


_TYPES = ("personal", "business", "development", "research", "creative", "learning", "other")


class WorkspaceEditor(QDialog):
    def __init__(self, workspace: dict | None = None, parent=None):
        super().__init__(parent)
        self.workspace = workspace or {}
        self.setWindowTitle("Edit Workspace" if workspace else "Create Workspace")
        layout = QVBoxLayout(self)
        form = QFormLayout()
        self.name = QLineEdit(str(self.workspace.get("name") or ""))
        self.name.setMaxLength(120)
        self.name.setPlaceholderText("Workspace name")
        self.description = QLineEdit(str(self.workspace.get("description") or ""))
        self.description.setMaxLength(4000)
        self.description.setPlaceholderText("What belongs in this Workspace")
        self.kind = QComboBox()
        for item in _TYPES:
            self.kind.addItem(item.title(), item)
        selected = self.kind.findData(self.workspace.get("workspace_type", "personal"))
        self.kind.setCurrentIndex(max(0, selected))
        form.addRow("Name", self.name)
        form.addRow("Description", self.description)
        form.addRow("Type", self.kind)
        layout.addLayout(form)
        buttons = QDialogButtonBox(QDialogButtonBox.StandardButton.Save | QDialogButtonBox.StandardButton.Cancel)
        buttons.accepted.connect(self.accept)
        buttons.rejected.connect(self.reject)
        layout.addWidget(buttons)

    def values(self) -> dict:
        return {
            "name": self.name.text().strip(),
            "description": self.description.text().strip(),
            "workspace_type": str(self.kind.currentData()),
        }


class WorkspacesPanel(QWidget):
    """Native owner-facing Workspaces manager backed by the canonical store."""

    def __init__(self, runtime=None, *, open_projects=None, open_project=None,
                 open_agents=None, open_conversation=None, open_product=None, parent=None):
        super().__init__(parent)
        self.runtime = runtime or {}
        self.settings = self.runtime.get("settings")
        data_dir = getattr(self.settings, "data_dir", None)
        if self.runtime.get("workspace_store") is None:
            if data_dir is None:
                from core.config import settings
                data_dir = settings.data_dir
            self.runtime["workspace_store"] = WorkspaceStore(data_dir / "workspaces.sqlite3")
        self.store: WorkspaceStore = self.runtime["workspace_store"]
        self.open_projects = open_projects
        self.open_project = open_project
        self.open_agents = open_agents
        self.open_conversation = open_conversation
        self.open_product = open_product
        self.selected_id: str | None = None
        self.status_filter = "active"
        self._build_ui()
        self.refresh()

    def _build_ui(self):
        root = QVBoxLayout(self)
        root.setContentsMargins(12, 16, 12, 12)
        root.setSpacing(12)
        header = QHBoxLayout()
        titles = QVBoxLayout()
        title = QLabel("Workspaces")
        title.setStyleSheet("font-size:28px;font-weight:700")
        titles.addWidget(title)
        subtitle = QLabel("Organize Projects and saved views into owner-scoped spaces. Workspace records reference canonical data; they do not copy it.")
        subtitle.setObjectName("muted")
        subtitle.setWordWrap(True)
        titles.addWidget(subtitle)
        header.addLayout(titles, 1)
        self.create_button = QPushButton("＋  New Workspace")
        self.create_button.setObjectName("navAction")
        self.create_button.clicked.connect(self.create_workspace)
        header.addWidget(self.create_button)
        root.addLayout(header)

        controls = QHBoxLayout()
        self.search = QLineEdit()
        self.search.setPlaceholderText("Search Workspaces")
        self.search.textChanged.connect(self.refresh)
        controls.addWidget(self.search, 1)
        self.status = QComboBox()
        self.status.addItem("Active", "active")
        self.status.addItem("Archived", "archived")
        self.status.addItem("All", "all")
        self.status.currentIndexChanged.connect(self._status_changed)
        controls.addWidget(self.status)
        self.refresh_button = QPushButton("Refresh")
        self.refresh_button.clicked.connect(self.refresh)
        controls.addWidget(self.refresh_button)
        root.addLayout(controls)

        split = QSplitter()
        self.listing = QTextBrowser()
        self.listing.setOpenExternalLinks(False)
        self.listing.setOpenLinks(False)
        self.listing.anchorClicked.connect(self._open_workspace_link)
        self.listing.setPlaceholderText("Your Workspaces will appear here.")
        split.addWidget(self.listing)
        detail = QWidget()
        detail_layout = QVBoxLayout(detail)
        self.detail_title = QLabel("Select a Workspace")
        self.detail_title.setStyleSheet("font-size:20px;font-weight:650")
        detail_layout.addWidget(self.detail_title)
        self.detail = QTextBrowser()
        detail_layout.addWidget(self.detail, 1)
        actions = QHBoxLayout()
        self.edit_button = QPushButton("Edit")
        self.edit_button.clicked.connect(self.edit_workspace)
        self.pin_button = QPushButton("Pin")
        self.pin_button.clicked.connect(self.toggle_pin)
        self.archive_button = QPushButton("Archive")
        self.archive_button.clicked.connect(self.toggle_archive)
        self.projects_button = QPushButton("Open Projects")
        self.projects_button.clicked.connect(self._open_projects)
        self.open_linked_project_button = QPushButton("Open Linked Project")
        self.open_linked_project_button.clicked.connect(self.open_linked_project)
        self.link_project_button = QPushButton("Link Project")
        self.link_project_button.clicked.connect(self.link_project)
        self.link_knowledge_button = QPushButton("Link Knowledge")
        self.link_knowledge_button.clicked.connect(self.link_knowledge)
        self.unlink_resource_button = QPushButton("Unlink Resource")
        self.unlink_resource_button.clicked.connect(self.unlink_resource)
        self.studio_button = QPushButton("Open Studio")
        self.studio_button.clicked.connect(self.open_studio)
        for button in (self.edit_button, self.pin_button, self.archive_button, self.link_project_button,
                       self.link_knowledge_button, self.unlink_resource_button, self.studio_button,
                       self.projects_button, self.open_linked_project_button):
            actions.addWidget(button)
        detail_layout.addLayout(actions)
        split.addWidget(detail)
        split.setStretchFactor(0, 1)
        split.setStretchFactor(1, 2)
        root.addWidget(split, 1)
        self._set_action_state(False)

    def _set_action_state(self, enabled: bool):
        for button in (self.edit_button, self.pin_button, self.archive_button, self.projects_button):
            button.setEnabled(enabled)
        self.link_project_button.setEnabled(enabled and self._project_store() is not None)
        self.link_knowledge_button.setEnabled(enabled and self.runtime.get("knowledge_store") is not None)
        self.unlink_resource_button.setEnabled(enabled)
        self.studio_button.setEnabled(enabled)
        self.open_linked_project_button.setEnabled(enabled and callable(self.open_project))

    def _project_store(self):
        return self.runtime.get("base_project_store") or self.runtime.get("project_store")

    def _status_changed(self, *_):
        self.status_filter = str(self.status.currentData())
        self.refresh()

    def _owner_id(self) -> str:
        return "owner"

    def _action_error(self, title: str, error: Exception) -> None:
        QMessageBox.warning(
            self, title,
            f"{title} could not be completed ({type(error).__name__}). Check local storage and retry.",
        )
        self.refresh()

    def refresh(self, *_):
        try:
            rows = self.store.list(
                self._owner_id(), query=self.search.text(), status=self.status_filter, sort="recent"
            )
        except Exception as exc:
            self.selected_id = None
            self.listing.setPlainText(
                f"Workspaces could not be loaded ({type(exc).__name__}). Check local storage and retry."
            )
            self.detail_title.setText("Workspaces unavailable")
            self.detail.setPlainText("Workspace details are unavailable until local storage can be read.")
            self._set_action_state(False)
            return
        if self.selected_id and not any(row["id"] == self.selected_id for row in rows):
            self.selected_id = None
        lines = ["<h2>Your Workspaces</h2>"]
        if not rows:
            lines.append("<p>No Workspaces match this view. Create one to organize saved Projects and views.</p>")
        for row in rows:
            marker = "★ " if row.get("is_pinned") else ""
            selected = " <b>(Selected)</b>" if row["id"] == self.selected_id else ""
            lines.append(
                f'<p><a href="workspace:{escape(str(row["id"]), quote=True)}">{escape(marker + row["name"])}</a>'
                f' · {escape(row["workspace_type"].title())}{selected}<br>'
                f'{escape(row.get("description") or "No description")}</p>'
            )
        self.listing.setHtml("\n".join(lines))
        self._show_workspace(self.selected_id)

    def _open_workspace_link(self, url):
        workspace_id = url.toString().removeprefix("workspace:")
        try:
            workspace = self.store.get(self._owner_id(), workspace_id)
            if workspace is None:
                self.selected_id = None
                self.refresh()
                return
            self.store.touch_opened(self._owner_id(), workspace_id)
            self.selected_id = workspace_id
            self.refresh()
        except Exception as exc:
            QMessageBox.warning(
                self, "Open Workspace",
                f"Workspace could not be opened ({type(exc).__name__}). Check local storage and retry.",
            )
            self._set_action_state(False)

    def _show_workspace(self, workspace_id: str | None):
        try:
            workspace = self.store.get(self._owner_id(), workspace_id) if workspace_id else None
        except Exception as exc:
            self.detail_title.setText("Workspace details unavailable")
            self.detail.setPlainText(
                f"Workspace details could not be loaded ({type(exc).__name__}). Check local storage and retry."
            )
            self._set_action_state(False)
            return
        if workspace is None:
            self.detail_title.setText("Select a Workspace")
            self.detail.setPlainText("Choose a Workspace to review its saved Projects and details.")
            self._set_action_state(False)
            return
        self.detail_title.setText(workspace["name"])
        try:
            projects = self.store.linked_projects(self._owner_id(), workspace_id)
            knowledge = self.store.linked_resources(self._owner_id(), workspace_id, "knowledge")
            project_store = self._project_store()
            knowledge_store = self.runtime.get("knowledge_store")
            project_names = []
            for item in projects:
                project = project_store.get(item["resource_id"]) if project_store is not None else None
                project_names.append(str(project.get("name") if project else item["resource_id"]))
            lines = [
                f"Type: {workspace['workspace_type'].title()}",
                f"Status: {workspace['status'].title()}",
                f"Pinned: {'Yes' if workspace.get('is_pinned') else 'No'}",
                "",
                workspace.get("description") or "No description.",
                "",
                f"Linked Projects: {len(projects)}",
            ]
            lines.extend(f"• {name}" for name in project_names)
            lines.extend(("", f"Linked Knowledge sources: {len(knowledge)}"))
            for item in knowledge:
                document = knowledge_store.detail(item["resource_id"], include_history=False) if knowledge_store else None
                lines.append(f"• {document.get('title') or document.get('filename') if document else item['resource_id']}")
            lines.extend(("", "Workspaces keep canonical Projects and Knowledge in their own authorities."))
            self.detail.setPlainText("\n".join(lines))
        except Exception as exc:
            self.detail_title.setText("Workspace details unavailable")
            self.detail.setPlainText(
                f"Workspace details could not be loaded ({type(exc).__name__}). Check local storage and retry."
            )
            self._set_action_state(False)
            return
        self.pin_button.setText("Unpin" if workspace.get("is_pinned") else "Pin")
        self.archive_button.setText("Restore" if workspace["status"] == "archived" else "Archive")
        self._set_action_state(True)

    def link_project(self):
        try:
            workspace = self.store.get(self._owner_id(), self.selected_id) if self.selected_id else None
            project_store = self._project_store()
        except Exception as exc:
            self._action_error("Link Project", exc)
            return
        if workspace is None or project_store is None:
            return
        try:
            projects = project_store.list()
            linked = {item["resource_id"] for item in self.store.linked_projects(self._owner_id(), workspace["id"])}
            eligible = [item for item in projects if item.get("status") != "archived" and str(item.get("id")) not in linked]
        except Exception as exc:
            self._action_error("Link Project", exc)
            return
        if not eligible:
            QMessageBox.information(self, "Link Project", "There are no unlinked active Projects to add.")
            return
        labels = [f"{item.get('name') or 'Project'} · {str(item.get('id') or '')[:8]}" for item in eligible]
        choice, accepted = QInputDialog.getItem(self, "Link Project", "Select an existing Project", labels, 0, False)
        if not accepted:
            return
        project = eligible[labels.index(choice)]
        try:
            canonical = project_store.get(str(project["id"]))
            if canonical is None:
                raise ValueError("The selected Project is no longer available")
            self.store.link_project(self._owner_id(), workspace["id"], str(canonical["id"]))
            self.refresh()
        except Exception as exc:
            self._action_error("Link Project", exc)

    def link_knowledge(self):
        try:
            workspace = self.store.get(self._owner_id(), self.selected_id) if self.selected_id else None
            knowledge_store = self.runtime.get("knowledge_store")
        except Exception as exc:
            self._action_error("Link Knowledge", exc)
            return
        if workspace is None or knowledge_store is None:
            return
        try:
            documents = knowledge_store.list(limit=500)
            linked = {item["resource_id"] for item in self.store.linked_resources(
                self._owner_id(), workspace["id"], "knowledge"
            )}
            eligible = [item for item in documents if str(item.get("id")) not in linked]
        except Exception as exc:
            self._action_error("Link Knowledge", exc)
            return
        if not eligible:
            QMessageBox.information(self, "Link Knowledge", "There are no unlinked Knowledge sources to add.")
            return
        labels = [f"{item.get('title') or item.get('filename') or 'Knowledge source'} · {str(item.get('id') or '')[:8]}" for item in eligible]
        choice, accepted = QInputDialog.getItem(self, "Link Knowledge", "Select an existing Knowledge source", labels, 0, False)
        if not accepted:
            return
        document = eligible[labels.index(choice)]
        try:
            canonical = knowledge_store.detail(str(document["id"]), include_history=False)
            if canonical is None or canonical.get("status") == "trashed":
                raise ValueError("The selected Knowledge source is no longer available")
            self.store.link_resource(self._owner_id(), workspace["id"], "knowledge", str(canonical["id"]))
            self.refresh()
        except Exception as exc:
            self._action_error("Link Knowledge", exc)

    def unlink_resource(self):
        try:
            workspace = self.store.get(self._owner_id(), self.selected_id) if self.selected_id else None
        except Exception as exc:
            self._action_error("Unlink Resource", exc)
            return
        if workspace is None:
            return
        linked = []
        try:
            for item in self.store.linked_projects(self._owner_id(), workspace["id"]):
                project_store = self._project_store()
                project = project_store.get(item["resource_id"]) if project_store else None
                linked.append(("project", item["resource_id"], project.get("name") if project else item["resource_id"]))
            knowledge_store = self.runtime.get("knowledge_store")
            for item in self.store.linked_resources(self._owner_id(), workspace["id"], "knowledge"):
                document = knowledge_store.detail(item["resource_id"], include_history=False) if knowledge_store else None
                linked.append(("knowledge", item["resource_id"], document.get("title") or document.get("filename") if document else item["resource_id"]))
        except Exception as exc:
            self._action_error("Unlink Resource", exc)
            return
        if not linked:
            QMessageBox.information(self, "Unlink Resource", "This Workspace has no linked Projects or Knowledge sources.")
            return
        labels = [f"{kind.title()}: {name}" for kind, _resource_id, name in linked]
        choice, accepted = QInputDialog.getItem(self, "Unlink Resource", "Select a link to remove", labels, 0, False)
        if accepted:
            try:
                kind, resource_id, _name = linked[labels.index(choice)]
                self.store.unlink_resource(self._owner_id(), workspace["id"], kind, resource_id)
                self.refresh()
            except Exception as exc:
                self._action_error("Unlink Resource", exc)

    def create_workspace(self):
        dialog = WorkspaceEditor(parent=self)
        if dialog.exec() != QDialog.DialogCode.Accepted:
            return
        try:
            created = self.store.create(self._owner_id(), **dialog.values())
            self.selected_id = created["id"]
            self.status.setCurrentIndex(self.status.findData("active"))
            self.refresh()
        except Exception as exc:
            self._action_error("Create Workspace", exc)

    def edit_workspace(self):
        try:
            workspace = self.store.get(self._owner_id(), self.selected_id) if self.selected_id else None
        except Exception as exc:
            self._action_error("Edit Workspace", exc)
            return
        if not workspace:
            return
        dialog = WorkspaceEditor(workspace, self)
        if dialog.exec() != QDialog.DialogCode.Accepted:
            return
        try:
            self.store.update(self._owner_id(), workspace["id"], dialog.values())
            self.refresh()
        except Exception as exc:
            self._action_error("Edit Workspace", exc)

    def toggle_pin(self):
        try:
            workspace = self.store.get(self._owner_id(), self.selected_id) if self.selected_id else None
            if workspace:
                self.store.update(self._owner_id(), workspace["id"], {"is_pinned": not workspace["is_pinned"]})
                self.refresh()
        except Exception as exc:
            self._action_error("Pin Workspace", exc)

    def toggle_archive(self):
        try:
            workspace = self.store.get(self._owner_id(), self.selected_id) if self.selected_id else None
        except Exception as exc:
            self._action_error("Archive Workspace", exc)
            return
        if not workspace:
            return
        next_status = "active" if workspace["status"] == "archived" else "archived"
        if next_status == "archived" and QMessageBox.question(
            self, "Archive Workspace", "Archive this Workspace? Its linked Projects and data will remain unchanged.",
            QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No,
        ) != QMessageBox.StandardButton.Yes:
            return
        try:
            self.store.update(self._owner_id(), workspace["id"], {"status": next_status})
            self.selected_id = workspace["id"] if next_status == "active" else None
            self.status.setCurrentIndex(self.status.findData("active" if next_status == "active" else self.status_filter))
            self.refresh()
        except Exception as exc:
            self._action_error("Archive Workspace", exc)

    def _open_projects(self):
        if self.selected_id and callable(self.open_projects):
            try:
                self.open_projects()
            except Exception as exc:
                self._action_error("Open Projects", exc)

    def open_linked_project(self):
        """Resolve a Workspace link against canonical Projects before opening it."""
        if not self.selected_id or not callable(self.open_project):
            return
        try:
            linked = self.store.linked_projects(self._owner_id(), self.selected_id)
            project_store = self._project_store()
            projects = []
            for link in linked:
                project = project_store.get(str(link["resource_id"])) if project_store else None
                if project is not None:
                    projects.append(project)
        except Exception as exc:
            self._action_error("Open Linked Project", exc)
            return
        if not projects:
            QMessageBox.information(self, "Open Linked Project", "This Workspace has no available linked Projects.")
            return
        labels = [f"{item.get('name') or 'Project'} · {str(item.get('id') or '')[:8]}" for item in projects]
        choice, accepted = QInputDialog.getItem(self, "Open Linked Project", "Select a linked Project", labels, 0, False)
        if not accepted:
            return
        project_id = str(projects[labels.index(choice)]["id"])
        try:
            if not self.open_project(project_id):
                QMessageBox.information(self, "Open Linked Project", "That Project is no longer available.")
        except Exception as exc:
            self._action_error("Open Linked Project", exc)

    def open_studio(self):
        try:
            workspace = self.store.get(self._owner_id(), self.selected_id) if self.selected_id else None
            if workspace is None:
                return
            dialog = WorkspaceStudioDialog(
                self.runtime, workspace, self,
                open_project=self.open_project, open_agents=self.open_agents,
                open_conversation=self.open_conversation, open_product=self.open_product,
            )
            dialog.exec()
        except Exception as exc:
            self._action_error("Workspace Studio", exc)
