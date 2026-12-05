from __future__ import annotations

from PyQt6.QtCore import Qt
from PyQt6.QtWidgets import (
    QComboBox,
    QDialog,
    QGridLayout,
    QGroupBox,
    QHBoxLayout,
    QLabel,
    QMessageBox,
    QPushButton,
    QScrollArea,
    QSpinBox,
    QVBoxLayout,
    QWidget,
    QInputDialog,
)


_PANEL_TYPES = {
    "workspace_overview": "Workspace overview",
    "linked_projects": "Linked Projects",
    "work_items": "Work items",
    "project_files": "Project files",
    "project_images": "Project images",
    "project_deliverables": "Project deliverables",
    "product": "Project Products",
    "product_artifacts": "Product Builds & Artifacts",
    "agents": "Project Agents",
    "conversation": "Workspace Conversations",
    "knowledge": "Knowledge sources",
}


class WorkspaceStudioDialog(QDialog):
    """A small desktop Studio that saves layouts and reads canonical Workspace data."""

    def __init__(self, runtime: dict, workspace: dict, parent=None, *, open_project=None,
                 open_agents=None, open_conversation=None, open_product=None):
        super().__init__(parent)
        self.runtime = runtime
        self.workspace = workspace
        self.owner_id = "owner"
        self.store = runtime["workspace_store"]
        self.projects = runtime.get("base_project_store") or runtime.get("project_store")
        self.knowledge = runtime.get("knowledge_store")
        self.products = runtime.get("products") or runtime.get("product_store")
        if self.products is None:
            from core.config import settings
            from products.store import ProductStore
            self.products = ProductStore(settings.data_dir / "products.sqlite3")
            runtime["products"] = self.products
        self.open_project = open_project
        self.open_agents = open_agents
        self.open_conversation = open_conversation
        self.open_product = open_product
        self.views = []
        self.panels = []
        self.view_name = ""
        self.mode = "grid"
        self.split_ratio = 50
        self.setWindowTitle(f"{workspace['name']} · Workspace Studio")
        self.resize(900, 640)
        self._build()
        self.reload_views()

    def _build(self):
        root = QVBoxLayout(self)
        heading = QLabel(f"{self.workspace['name']} · Studio")
        heading.setStyleSheet("font-size:22px;font-weight:700")
        root.addWidget(heading)
        help_text = QLabel(
            "Arrange live panels for this Workspace. Saved layouts keep references only; they do not copy Project or Knowledge content."
        )
        help_text.setWordWrap(True)
        help_text.setObjectName("muted")
        root.addWidget(help_text)

        views = QHBoxLayout()
        self.view_selector = QComboBox()
        self.view_selector.currentTextChanged.connect(self._load_selected_view)
        views.addWidget(QLabel("Saved view"))
        views.addWidget(self.view_selector, 1)
        self.new_button = QPushButton("New view")
        self.new_button.clicked.connect(self.new_view)
        views.addWidget(self.new_button)
        self.delete_button = QPushButton("Delete view")
        self.delete_button.clicked.connect(self.delete_view)
        views.addWidget(self.delete_button)
        root.addLayout(views)

        controls = QHBoxLayout()
        self.panel_type = QComboBox()
        for key, label in _PANEL_TYPES.items():
            self.panel_type.addItem(label, key)
        controls.addWidget(QLabel("Add panel"))
        controls.addWidget(self.panel_type)
        self.add_button = QPushButton("Add panel")
        self.add_button.clicked.connect(self.add_panel)
        controls.addWidget(self.add_button)
        self.mode_selector = QComboBox()
        for mode in ("grid", "list", "split"):
            self.mode_selector.addItem(mode.title(), mode)
        self.mode_selector.currentIndexChanged.connect(self._mode_changed)
        controls.addWidget(QLabel("Layout"))
        controls.addWidget(self.mode_selector)
        self.split_ratio_label = QLabel("Split %")
        controls.addWidget(self.split_ratio_label)
        self.split_ratio_selector = QSpinBox()
        self.split_ratio_selector.setRange(30, 70)
        self.split_ratio_selector.setValue(self.split_ratio)
        self.split_ratio_selector.valueChanged.connect(self._split_ratio_changed)
        controls.addWidget(self.split_ratio_selector)
        self.save_button = QPushButton("Save view")
        self.save_button.clicked.connect(self.save_view)
        controls.addWidget(self.save_button)
        controls.addStretch(1)
        root.addLayout(controls)

        self.canvas = QWidget()
        self.canvas_layout = QGridLayout(self.canvas)
        self.canvas_layout.setAlignment(Qt.AlignmentFlag.AlignTop)
        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        scroll.setWidget(self.canvas)
        root.addWidget(scroll, 1)
        self.status = QLabel("Saved view changes are local until you select Save view.")
        self.status.setWordWrap(True)
        root.addWidget(self.status)
        close = QPushButton("Close")
        close.clicked.connect(self.accept)
        root.addWidget(close, 0, Qt.AlignmentFlag.AlignRight)

    def reload_views(self, select_name: str | None = None):
        self.views = self.store.list_studio_views(self.owner_id, self.workspace["id"])
        self.view_selector.blockSignals(True)
        self.view_selector.clear()
        self.view_selector.addItems([str(view["name"]) for view in self.views])
        if select_name and self.view_selector.findText(select_name) >= 0:
            self.view_selector.setCurrentText(select_name)
        elif self.views:
            self.view_selector.setCurrentIndex(0)
        self.view_selector.blockSignals(False)
        if self.views:
            self._load_selected_view(self.view_selector.currentText())
        else:
            self.view_name = ""
            self.panels = []
            self.mode = "grid"
            self.split_ratio = 50
            self._sync_controls()
            self._render()

    def _sync_controls(self):
        self.mode_selector.blockSignals(True)
        index = self.mode_selector.findData(self.mode)
        self.mode_selector.setCurrentIndex(max(index, 0))
        self.mode_selector.blockSignals(False)
        self.split_ratio_selector.blockSignals(True)
        self.split_ratio_selector.setValue(self.split_ratio)
        self.split_ratio_selector.blockSignals(False)
        self.split_ratio_label.setVisible(self.mode == "split")
        self.split_ratio_selector.setVisible(self.mode == "split")
        self.delete_button.setEnabled(bool(self.view_name) and any(v["name"] == self.view_name for v in self.views))
        self.save_button.setEnabled(bool(self.view_name))

    def _load_selected_view(self, name: str):
        view = next((row for row in self.views if row["name"] == name), None)
        if view is None:
            return
        layout = view.get("layout") or {}
        self.view_name = str(view["name"])
        self.mode = layout.get("mode", "grid")
        self.split_ratio = int(layout.get("split_ratio", 50))
        self.panels = [dict(panel) for panel in layout.get("panels", [])]
        self._sync_controls()
        self._render()

    def _mode_changed(self, *_):
        self.mode = str(self.mode_selector.currentData() or "grid")
        self._sync_controls()
        self._render()

    def _split_ratio_changed(self, value: int):
        self.split_ratio = int(value)
        self._render()

    def new_view(self):
        name, accepted = QInputDialog.getText(self, "New Studio view", "Name this saved view")
        name = str(name or "").strip()
        if not accepted:
            return
        if not name or len(name) > 80:
            QMessageBox.warning(self, "New Studio view", "Enter a view name between 1 and 80 characters.")
            return
        self.view_name = name
        self.panels = []
        self.mode = "grid"
        self.split_ratio = 50
        self._sync_controls()
        self._render()
        self.status.setText("Add panels, then save this view to the Workspace.")

    def add_panel(self):
        if not self.view_name:
            self.status.setText("Create or select a saved view before adding panels.")
            return
        panel_type = str(self.panel_type.currentData())
        self.panels.append({
            "type": panel_type,
            "resource_type": "workspace",
            "resource_id": str(self.workspace["id"]),
            "title": _PANEL_TYPES[panel_type],
        })
        self._render()

    def remove_panel(self, index: int):
        if 0 <= index < len(self.panels):
            self.panels.pop(index)
            self._render()

    def delete_view(self):
        if not self.view_name:
            return
        answer = QMessageBox.question(
            self, "Delete Studio view", f"Delete the saved view “{self.view_name}”? Workspace resources will remain unchanged.",
            QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No,
        )
        if answer != QMessageBox.StandardButton.Yes:
            return
        if self.store.delete_studio_view(self.owner_id, self.workspace["id"], self.view_name):
            self.status.setText("Saved view deleted. Linked Projects and Knowledge sources remain unchanged.")
        self.reload_views()

    def save_view(self):
        if not self.view_name:
            self.status.setText("Create or select a named view before saving.")
            return
        try:
            self.store.save_studio_view(
                self.owner_id, self.workspace["id"], name=self.view_name,
                layout={"version": 1, "mode": self.mode, "split_ratio": self.split_ratio, "panels": self.panels},
            )
            self.status.setText(f"Saved “{self.view_name}” to this Workspace.")
            self.reload_views(self.view_name)
        except (ValueError, LookupError) as exc:
            self.status.setText(f"Studio view could not be saved: {exc}")
        except Exception as exc:
            self.status.setText(f"Studio view could not be saved ({type(exc).__name__}). Retry after checking local storage.")

    def _panel_text(self, panel: dict) -> str:
        panel_type = panel.get("type")
        if panel_type == "workspace_overview":
            return "\n".join((
                self.workspace.get("description") or "Workspace overview",
                f"Type: {str(self.workspace.get('workspace_type', 'personal')).title()}",
                f"Status: {str(self.workspace.get('status', 'active')).title()}",
            ))
        if panel_type == "linked_projects":
            links = self.store.linked_projects(self.owner_id, self.workspace["id"])
            rows = []
            for link in links:
                project = self.projects.get(link["resource_id"]) if self.projects else None
                rows.append(f"• {(project or {}).get('name') or 'Project'} · {(project or {}).get('status') or 'Saved'}")
            return "\n".join(rows) if rows else "No Projects are linked to this Workspace yet."
        if panel_type == "product":
            rows = [
                f"• {project.get('name') or 'Project'} · {product.get('name') or 'Product'} · "
                f"{product.get('status') or 'development'} · v{product.get('version') or '0.1.0'}"
                for project, product in self._linked_products()
            ]
            return "\n".join(rows) if rows else "No active Products are linked through this Workspace's Projects yet."
        if panel_type == "product_artifacts":
            rows = []
            for project, product, build in self._linked_product_builds():
                status = str(build.get("status") or "unknown").replace("_", " ").title()
                target = str(build.get("target") or "target").replace("_", " ").title()
                version = str(build.get("version") or product.get("version") or "unknown")
                metadata = build.get("metadata") if isinstance(build.get("metadata"), dict) else {}
                if build.get("status") == "succeeded" and metadata.get("artifact_ready"):
                    raw_name = str(build.get("artifact_name") or "Verified artifact")
                    artifact_name = " ".join(raw_name.replace("\\", "/").split("/")[-1].split())[:100]
                    result = f"Artifact ready · {artifact_name or 'Verified artifact'}"
                elif build.get("status") == "succeeded":
                    result = "Build succeeded · artifact not ready"
                else:
                    result = f"Build {status}"
                rows.append(
                    f"• {project.get('name') or 'Project'} · {product.get('name') or 'Product'} · "
                    f"{target} · v{version} · {result}"
                )
            if rows:
                return "\n".join(rows)
            if self._linked_products():
                return "No Product builds are saved for this Workspace yet. Open a linked Product to start a governed build."
            return "No active Products are linked through this Workspace's Projects yet."
        if panel_type in {"work_items", "project_files", "project_images", "project_deliverables"}:
            rows = []
            for link in self.store.linked_projects(self.owner_id, self.workspace["id"]):
                project = self.projects.get(link["resource_id"]) if self.projects else None
                if not project:
                    continue
                if panel_type == "work_items":
                    for task in project.get("tasks") or []:
                        due = f" · Due {task['due_date']}" if task.get("due_date") else ""
                        rows.append(f"• {project.get('name') or 'Project'} · {task.get('title') or 'Work item'} · {task.get('status') or 'planned'}{due}")
                else:
                    for file in project.get("files") or []:
                        if file.get("trashed_at"):
                            continue
                        media_type = str(file.get("media_type") or "").lower()
                        if panel_type == "project_images" and not media_type.startswith("image/"):
                            continue
                        if panel_type == "project_deliverables" and file.get("kind") != "deliverable":
                            continue
                        if panel_type == "project_images":
                            descriptor = media_type or "Image"
                        elif panel_type == "project_deliverables":
                            descriptor = f"Deliverable · v{int(file.get('current_version') or 1)}"
                        else:
                            descriptor = file.get("kind") or file.get("media_type") or "File"
                        rows.append(f"• {project.get('name') or 'Project'} · {file.get('title') or 'Project file'} · {descriptor}")
            if rows:
                return "\n".join(rows)
            noun = {
                "work_items": "Work items",
                "project_files": "Project files",
                "project_images": "Project images",
                "project_deliverables": "Project deliverables",
            }[panel_type]
            return f"No {noun.lower()} exist in the linked Projects yet."
        if panel_type == "agents":
            workforce = self.runtime.get("agent_workforce")
            if workforce is None or not callable(getattr(workforce, "project_team", None)):
                return "Agent Workforce is unavailable in this runtime."
            rows = []
            for link in self.store.linked_projects(self.owner_id, self.workspace["id"]):
                project = self.projects.get(link["resource_id"]) if self.projects else None
                if not project:
                    continue
                for member in workforce.project_team(str(project["id"])):
                    role = str(member.get("role") or "specialist").replace("_", " ")
                    state = str(member.get("state") or "unknown")
                    manager = " · Project Manager anchor" if member.get("is_manager") else ""
                    work = " · Assigned Work" if member.get("current_work_order_id") else ""
                    rows.append(f"• {project.get('name') or 'Project'} · {role} · {state}{manager}{work}")
            return "\n".join(rows) if rows else "No Agent team members are linked through this Workspace's Projects yet."
        if panel_type == "conversation":
            continuity = self.runtime.get("continuity")
            if continuity is None or not callable(getattr(continuity, "list_threads", None)):
                return "Workspace Conversations are unavailable in this runtime."
            rows = self._workspace_threads(continuity)
            return "\n".join(
                f"• {thread.get('title') or 'Workspace conversation'} · {int(thread.get('event_count') or 0)} events · Updated {thread.get('updated_at') or 'time unavailable'}"
                for thread in rows
            ) if rows else "No active conversations are saved for this Workspace yet."
        if panel_type == "knowledge":
            links = self.store.linked_resources(self.owner_id, self.workspace["id"], "knowledge")
            rows = []
            for link in links:
                document = self.knowledge.detail(link["resource_id"], include_history=False) if self.knowledge else None
                rows.append(f"• {(document or {}).get('title') or (document or {}).get('filename') or 'Knowledge source'}")
            return "\n".join(rows) if rows else "No Knowledge sources are linked to this Workspace yet."
        return "Workspace references are read from their canonical stores."

    def _linked_products(self):
        if self.products is None or not callable(getattr(self.products, "find_by_source_project", None)):
            return []
        rows = []
        for link in self.store.linked_projects(self.owner_id, self.workspace["id"]):
            project = self.projects.get(link["resource_id"]) if self.projects else None
            if not project:
                continue
            product = self.products.find_by_source_project(str(project["id"]))
            if product and product.get("status") != "archived":
                rows.append((project, product))
        return rows

    def _linked_product_builds(self):
        if self.products is None or not callable(getattr(self.products, "builds", None)):
            return []
        rows = []
        for project, product in self._linked_products():
            for build in self.products.builds(str(product["id"]), limit=50):
                rows.append((project, product, build))
        return rows

    def _workspace_threads(self, continuity):
        threads = continuity.list_threads(workspace_id=str(self.workspace["id"]), limit=12)
        return [thread for thread in threads
                if (thread.get("context") or {}).get("owner_id") == self.owner_id]

    def _render(self):
        while self.canvas_layout.count():
            item = self.canvas_layout.takeAt(0)
            widget = item.widget()
            if widget:
                widget.deleteLater()
        if not self.panels:
            empty = QLabel("This view has no panels. Choose a panel type and add one.")
            empty.setWordWrap(True)
            self.canvas_layout.addWidget(empty, 0, 0)
            return
        columns = 1 if self.mode == "list" else 2
        if self.mode == "split":
            self.canvas_layout.setColumnStretch(0, self.split_ratio)
            self.canvas_layout.setColumnStretch(1, 100 - self.split_ratio)
        else:
            self.canvas_layout.setColumnStretch(0, 1)
            self.canvas_layout.setColumnStretch(1, 1 if columns == 2 else 0)
        for index, panel in enumerate(self.panels):
            title = str(panel.get("title") or _PANEL_TYPES.get(panel.get("type"), "Workspace panel"))
            card = QGroupBox(title)
            layout = QVBoxLayout(card)
            content = QLabel(self._panel_text(panel))
            content.setWordWrap(True)
            content.setMinimumHeight(70)
            layout.addWidget(content)
            panel_type = str(panel.get("type") or "")
            if panel_type in {"product", "product_artifacts"}:
                for _project, product in self._linked_products():
                    open_button = QPushButton(f"Open Product: {product.get('name') or 'Product'}")
                    open_button.setEnabled(callable(self.open_product))
                    if callable(self.open_product):
                        open_button.clicked.connect(
                            lambda _checked=False, product_id=str(product["id"]): self.open_product(product_id)
                        )
                    layout.addWidget(open_button, 0, Qt.AlignmentFlag.AlignLeft)
            if panel_type in {"work_items", "project_files", "project_images", "project_deliverables"}:
                for link in self.store.linked_projects(self.owner_id, self.workspace["id"]):
                    project = self.projects.get(link["resource_id"]) if self.projects else None
                    if not project:
                        continue
                    if panel_type == "work_items":
                        has_items = bool(project.get("tasks"))
                    else:
                        files = [item for item in project.get("files") or [] if not item.get("trashed_at")]
                        if panel_type == "project_images":
                            has_items = any(str(item.get("media_type") or "").lower().startswith("image/") for item in files)
                        elif panel_type == "project_deliverables":
                            has_items = any(item.get("kind") == "deliverable" for item in files)
                        else:
                            has_items = bool(files)
                    if not has_items:
                        continue
                    open_button = QPushButton(f"Open {project.get('name') or 'Project'}")
                    open_button.setEnabled(callable(self.open_project))
                    if callable(self.open_project):
                        open_button.clicked.connect(
                            lambda _checked=False, project_id=str(project["id"]): self.open_project(project_id)
                        )
                    layout.addWidget(open_button, 0, Qt.AlignmentFlag.AlignLeft)
            elif panel_type == "agents" and self.runtime.get("agent_workforce") is not None:
                open_button = QPushButton("Open Agent Workforce")
                open_button.setEnabled(callable(self.open_agents))
                if callable(self.open_agents):
                    open_button.clicked.connect(self.open_agents)
                layout.addWidget(open_button, 0, Qt.AlignmentFlag.AlignLeft)
            elif panel_type == "conversation":
                continuity = self.runtime.get("continuity")
                if continuity is not None and callable(getattr(continuity, "list_threads", None)):
                    for thread in self._workspace_threads(continuity):
                        open_button = QPushButton(f"Open conversation: {thread.get('title') or 'Workspace conversation'}")
                        open_button.setEnabled(callable(self.open_conversation))
                        if callable(self.open_conversation):
                            open_button.clicked.connect(
                                lambda _checked=False, thread_id=str(thread["id"]): self.open_conversation(thread_id)
                            )
                        layout.addWidget(open_button, 0, Qt.AlignmentFlag.AlignLeft)
            remove = QPushButton("Remove panel")
            remove.clicked.connect(lambda _checked=False, i=index: self.remove_panel(i))
            layout.addWidget(remove, 0, Qt.AlignmentFlag.AlignRight)
            self.canvas_layout.addWidget(card, index // columns, index % columns)
