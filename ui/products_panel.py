from __future__ import annotations

import json

from PyQt6.QtCore import Qt, QUrl
from PyQt6.QtGui import QDesktopServices
from PyQt6.QtWidgets import (
    QCheckBox,
    QComboBox,
    QDialog,
    QDialogButtonBox,
    QFormLayout,
    QFrame,
    QGridLayout,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QInputDialog,
    QMessageBox,
    QPushButton,
    QScrollArea,
    QTabWidget,
    QTableWidget,
    QTableWidgetItem,
    QTextBrowser,
    QVBoxLayout,
    QWidget,
)

from core.config import settings
from products.models import AIMode, PlatformTarget, ProductType
from products.artifact_builders import ArtifactBuilderError, LOCAL_BUILD_TARGETS, ProductArtifactBuilder
from products.build_lifecycle import ProductBuildLifecycle
from products.service import ProductService
from products.store import ProductStore


_TYPE_LABELS = {
    "ai_employee": "AI Employee",
    "agent": "Agent",
    "agent_team": "Agent Team",
    "automation": "Automation",
    "workflow": "Workflow",
    "tool": "Tool",
    "knowledge_assistant": "Knowledge Assistant",
    "integration": "Integration",
    "business_system": "Business System",
    "custom": "Custom Product",
}
_AI_LABELS = {
    "disabled": "AI: Disabled",
    "client_api": "AI: Client API",
    "managed": "AI: Our Managed AI",
    "local": "AI: Local / Private",
    "hybrid": "AI: Hybrid",
}


class CreateProductDialog(QDialog):
    def __init__(self, parent=None):
        super().__init__(parent)
        self.setWindowTitle("Create Product")
        self.setMinimumWidth(520)
        layout = QVBoxLayout(self)
        intro = QLabel("Create a reusable product without exposing the rest of Vishnu.")
        intro.setWordWrap(True)
        intro.setObjectName("muted")
        layout.addWidget(intro)

        form = QFormLayout()
        self.name = QLineEdit()
        self.name.setPlaceholderText("ACME Sales Employee")
        form.addRow("Product name", self.name)
        self.client = QLineEdit()
        self.client.setPlaceholderText("Optional client or Internal Use")
        form.addRow("Client", self.client)
        self.kind = QComboBox()
        for item in ProductType:
            self.kind.addItem(_TYPE_LABELS[item.value], item.value)
        form.addRow("Product type", self.kind)
        self.ai_mode = QComboBox()
        for item in AIMode:
            self.ai_mode.addItem(_AI_LABELS[item.value].removeprefix("AI: "), item.value)
        form.addRow("AI mode", self.ai_mode)
        self.description = QLineEdit()
        self.description.setPlaceholderText("What this product does")
        form.addRow("Description", self.description)
        layout.addLayout(form)

        target_label = QLabel("Delivery targets")
        target_label.setStyleSheet("font-weight:600;margin-top:8px")
        layout.addWidget(target_label)
        target_row = QGridLayout()
        self.targets = {}
        defaults = {"web", "android", "windows"}
        for index, item in enumerate(PlatformTarget):
            check = QCheckBox(item.value.replace("_", " ").title())
            check.setChecked(item.value in defaults)
            self.targets[item.value] = check
            target_row.addWidget(check, index // 4, index % 4)
        layout.addLayout(target_row)

        buttons = QDialogButtonBox(QDialogButtonBox.StandardButton.Cancel | QDialogButtonBox.StandardButton.Ok)
        buttons.button(QDialogButtonBox.StandardButton.Ok).setText("Create Product")
        buttons.accepted.connect(self._accept)
        buttons.rejected.connect(self.reject)
        layout.addWidget(buttons)

    def _accept(self):
        if not self.name.text().strip():
            QMessageBox.warning(self, "Create Product", "Product name is required.")
            return
        self.accept()

    def payload(self):
        return {
            "name": self.name.text().strip(),
            "client_name": self.client.text().strip(),
            "description": self.description.text().strip(),
            "product_type": self.kind.currentData(),
            "ai_mode": self.ai_mode.currentData(),
            "targets": [target for target, check in self.targets.items() if check.isChecked()],
        }


class ProductDetailDialog(QDialog):
    def __init__(self, store: ProductStore, product_id: str, parent=None):
        super().__init__(parent)
        self.store = store
        self.product_id = product_id
        self.service = ProductService(store)
        self.setWindowTitle("Product")
        self.resize(940, 760)
        layout = QVBoxLayout(self)
        self.title = QLabel()
        self.title.setStyleSheet("font-size:26px;font-weight:650")
        layout.addWidget(self.title)
        self.summary = QLabel()
        self.summary.setObjectName("muted")
        layout.addWidget(self.summary)
        self.tabs = QTabWidget()
        layout.addWidget(self.tabs, 1)

        self.overview = QTextBrowser()
        self.manifest = QTextBrowser()
        self.components = QTableWidget(0, 4)
        self.components.setHorizontalHeaderLabels(['Component', 'Type', 'Reference', 'Config'])
        self.components.setSelectionBehavior(QTableWidget.SelectionBehavior.SelectRows)
        self.components.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self.targets_page = QWidget()
        targets_layout = QVBoxLayout(self.targets_page)
        self.target_checks = {}
        target_form = QFormLayout()
        for target in PlatformTarget:
            check = QCheckBox(target.value.replace('_', ' ').title())
            self.target_checks[target.value] = check
            target_form.addRow(check)
        targets_layout.addLayout(target_form)
        save_targets = QPushButton('Save delivery targets')
        save_targets.clicked.connect(self.save_targets)
        targets_layout.addWidget(save_targets)
        targets_layout.addStretch(1)

        build_page = QWidget()
        build_layout = QVBoxLayout(build_page)
        build_note = QLabel('Build requests are validated and persisted. Web, PWA, API, and worker targets can produce a locally verified artifact from a frozen version. Native targets use their governed platform runners. A build does not qualify, sign, or deploy a product.')
        build_note.setObjectName('muted')
        build_note.setWordWrap(True)
        build_layout.addWidget(build_note)
        build_controls = QHBoxLayout()
        self.build_target = QComboBox()
        build_controls.addWidget(self.build_target, 1)
        self.request_build_button = QPushButton('Record build request')
        self.request_build_button.clicked.connect(self.request_build)
        build_controls.addWidget(self.request_build_button)
        build_layout.addLayout(build_controls)
        self.builds = QTableWidget(0, 5)
        self.builds.setHorizontalHeaderLabels(['Version', 'Target', 'Status', 'Artifact', 'Created'])
        self.builds.setSelectionBehavior(QTableWidget.SelectionBehavior.SelectRows)
        self.builds.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self.builds.itemSelectionChanged.connect(self._update_open_artifact_button)
        build_layout.addWidget(self.builds, 1)
        self.open_artifact_button = QPushButton('Open selected verified artifact')
        self.open_artifact_button.setEnabled(False)
        self.open_artifact_button.setToolTip('Opens only a locally verified artifact from the selected completed build.')
        self.open_artifact_button.clicked.connect(self.open_selected_artifact)
        build_layout.addWidget(self.open_artifact_button)

        versions_page = QWidget()
        versions_layout = QVBoxLayout(versions_page)
        versions_intro = QLabel('Freeze the current manifest as an immutable Product version. This does not sign or release it.')
        versions_intro.setObjectName('muted')
        versions_intro.setWordWrap(True)
        versions_layout.addWidget(versions_intro)
        freeze = QPushButton('Freeze current version')
        freeze.clicked.connect(self.freeze_version)
        versions_layout.addWidget(freeze)
        self.versions = QTableWidget(0, 3)
        self.versions.setHorizontalHeaderLabels(['Version', 'Notes', 'Created'])
        self.versions.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        versions_layout.addWidget(self.versions, 1)

        for label, widget in [('Overview', self.overview), ('Manifest', self.manifest),
                              ('Components', self.components), ('Delivery Targets', self.targets_page),
                              ('Build Requests', build_page), ('Versions', versions_page)]:
            self.tabs.addTab(widget, label)
        actions = QHBoxLayout()
        edit = QPushButton('Edit product details')
        edit.clicked.connect(self.edit_product)
        actions.addWidget(edit)
        add_component = QPushButton('Add component')
        add_component.clicked.connect(self.add_component)
        actions.addWidget(add_component)
        remove_component = QPushButton('Remove selected component')
        remove_component.clicked.connect(self.remove_component)
        actions.addWidget(remove_component)
        actions.addStretch(1)
        close = QPushButton('Close')
        close.clicked.connect(self.accept)
        actions.addWidget(close)
        layout.addLayout(actions)
        self.refresh()

    def refresh(self):
        product = self.store.get(self.product_id)
        if not product:
            self.title.setText('Product not found')
            return
        self.product = product
        self.setWindowTitle(product['name'])
        self.title.setText(product['name'])
        self.summary.setText(
            f"{_TYPE_LABELS.get(product['product_type'], product['product_type'])} · "
            f"{product['status'].replace('_', ' ').title()} · Version {product['version']}"
        )
        manifest = self.store.manifest(self.product_id)
        self.manifest.setPlainText(json.dumps(manifest, ensure_ascii=False, indent=2, sort_keys=True))
        self.overview.setPlainText(json.dumps({
            'client': product.get('client_name') or 'Internal Use',
            'description': product.get('description') or '',
            'AI mode': _AI_LABELS.get(product['ai_mode'], product['ai_mode']),
            'component_count': product.get('component_count', 0),
            'enabled_targets': [item['target'] for item in product.get('targets') or [] if item.get('enabled')],
            'source_project_id': product.get('source_project_id'),
            'created_at': product.get('created_at'),
            'updated_at': product.get('updated_at'),
        }, ensure_ascii=False, indent=2))
        components = self.store.components(self.product_id)
        self.components.setRowCount(len(components))
        for row, item in enumerate(components):
            values = (item.get('name'), item.get('component_type'), item.get('component_ref'), json.dumps(item.get('config') or {}, sort_keys=True))
            for column, value in enumerate(values):
                cell = QTableWidgetItem(str(value or '—'))
                if column == 0:
                    cell.setData(1000, item.get('id'))
                self.components.setItem(row, column, cell)
        enabled = {item['target'] for item in product.get('targets') or [] if item.get('enabled')}
        for target, check in self.target_checks.items():
            check.setChecked(target in enabled)
        self.build_target.clear()
        for target in sorted(enabled):
            self.build_target.addItem(target.replace('_', ' ').title(), target)
        self.request_build_button.setEnabled(bool(enabled))
        builds = self.store.builds(self.product_id)
        self.builds.setRowCount(len(builds))
        for row, item in enumerate(builds):
            values = (item.get('version'), item.get('target'), item.get('status'), item.get('artifact_name') or 'Not produced', item.get('created_at'))
            for column, value in enumerate(values):
                cell = QTableWidgetItem(str(value or '—'))
                if column == 0:
                    cell.setData(1000, item.get('id'))
                self.builds.setItem(row, column, cell)
        self._update_open_artifact_button()
        versions = self.store.versions(self.product_id)
        self.versions.setRowCount(len(versions))
        for row, item in enumerate(versions):
            values = (item.get('version'), item.get('notes') or '', item.get('created_at'))
            for column, value in enumerate(values):
                self.versions.setItem(row, column, QTableWidgetItem(str(value or '—')))

    def edit_product(self):
        product = self.store.get(self.product_id)
        if not product:
            return
        name, ok = QInputDialog.getText(self, 'Edit Product', 'Product name', text=product['name'])
        if not ok or not name.strip():
            return
        description, ok = QInputDialog.getMultiLineText(self, 'Edit Product', 'Description', product.get('description') or '')
        if not ok:
            return
        client, ok = QInputDialog.getText(self, 'Edit Product', 'Client name', text=product.get('client_name') or '')
        if not ok:
            return
        try:
            self.store.update(self.product_id, {'name': name, 'description': description, 'client_name': client})
            self.refresh()
        except ValueError as exc:
            QMessageBox.warning(self, 'Edit Product', str(exc))

    def add_component(self):
        name, ok = QInputDialog.getText(self, 'Add Product Component', 'Component name')
        if not ok or not name.strip():
            return
        component_type, ok = QInputDialog.getText(self, 'Add Product Component', 'Component type')
        if not ok or not component_type.strip():
            return
        reference, ok = QInputDialog.getText(self, 'Add Product Component', 'Reference (optional)')
        if not ok:
            return
        try:
            self.store.add_component(self.product_id, component_type=component_type.strip(), name=name.strip(), component_ref=reference.strip() or None)
            self.refresh()
            self.tabs.setCurrentWidget(self.components)
        except ValueError as exc:
            QMessageBox.warning(self, 'Add Product Component', str(exc))

    def remove_component(self):
        row = self.components.currentRow()
        cell = self.components.item(row, 0) if row >= 0 else None
        component_id = cell.data(1000) if cell else None
        if not component_id:
            QMessageBox.information(self, 'Product Components', 'Select a component first.')
            return
        if QMessageBox.question(self, 'Remove component', 'Remove this component from the Product manifest?', QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No) != QMessageBox.StandardButton.Yes:
            return
        self.store.remove_component(self.product_id, str(component_id))
        self.refresh()

    def save_targets(self):
        targets = [{'target': target, 'enabled': check.isChecked()} for target, check in self.target_checks.items()]
        try:
            self.store.set_targets(self.product_id, targets)
            self.refresh()
        except ValueError as exc:
            QMessageBox.warning(self, 'Delivery Targets', str(exc))

    def request_build(self):
        target = self.build_target.currentData()
        if not target:
            return
        try:
            request = self.service.request_build(self.product_id, str(target))
            if str(target) in LOCAL_BUILD_TARGETS:
                builder = ProductArtifactBuilder(
                    self.store,
                    ProductBuildLifecycle(self.store.path),
                    self.store.path.parent / 'product-artifacts',
                )
                result = builder.execute(self.product_id, str(request['id']))
                artifact_path, _verified = builder.resolve_artifact(self.product_id, str(request['id']))
                self.refresh()
                QMessageBox.information(
                    self, 'Local artifact built',
                    f"Build {result.get('build_number', '—')} completed for {target}. The artifact checksum was verified.\n\n{artifact_path}\n\nThis does not qualify, sign, or deploy the product.",
                )
            else:
                self.refresh()
                QMessageBox.information(
                    self, 'Build request recorded',
                    f"Request {request['id']} is saved as '{request['status']}' for the governed {target} platform runner. No artifact was produced by this action.",
                )
        except ArtifactBuilderError as exc:
            self.refresh()
            QMessageBox.warning(self, 'Local build unavailable', str(exc))
        except (ValueError, KeyError) as exc:
            self.refresh()
            QMessageBox.warning(self, 'Build request', str(exc))

    def _update_open_artifact_button(self):
        row = self.builds.currentRow()
        item = self.builds.item(row, 0) if row >= 0 else None
        build_id = item.data(1000) if item else None
        build = next((value for value in self.store.builds(self.product_id) if value.get('id') == build_id), None) if build_id else None
        if not (build and build.get('status') == 'succeeded' and build.get('target') in LOCAL_BUILD_TARGETS):
            self.open_artifact_button.setEnabled(False)
            return
        try:
            ProductArtifactBuilder(
                self.store,
                ProductBuildLifecycle(self.store.path),
                self.store.path.parent / 'product-artifacts',
            ).resolve_artifact(self.product_id, str(build_id))
        except (ArtifactBuilderError, KeyError, OSError):
            self.open_artifact_button.setEnabled(False)
        else:
            self.open_artifact_button.setEnabled(True)

    def open_selected_artifact(self):
        row = self.builds.currentRow()
        item = self.builds.item(row, 0) if row >= 0 else None
        build_id = item.data(1000) if item else None
        if not build_id:
            self._update_open_artifact_button()
            return
        try:
            builder = ProductArtifactBuilder(
                self.store,
                ProductBuildLifecycle(self.store.path),
                self.store.path.parent / 'product-artifacts',
            )
            artifact_path, _verified = builder.resolve_artifact(self.product_id, str(build_id))
            if not QDesktopServices.openUrl(QUrl.fromLocalFile(str(artifact_path))):
                QMessageBox.warning(self, 'Open verified artifact', 'Windows could not open this artifact with an installed application.')
        except (ArtifactBuilderError, KeyError, OSError) as exc:
            self.open_artifact_button.setEnabled(False)
            QMessageBox.warning(self, 'Open verified artifact', f'The selected artifact could not be verified or opened: {exc}')

    def freeze_version(self):
        notes, ok = QInputDialog.getMultiLineText(self, 'Freeze Product Version', 'Version notes')
        if not ok:
            return
        try:
            self.store.create_version(self.product_id, notes=notes)
            self.refresh()
            self.tabs.setCurrentWidget(self.versions)
        except ValueError as exc:
            QMessageBox.warning(self, 'Freeze Product Version', str(exc))

    @staticmethod
    def _fact(name, value):
        frame = QFrame()
        frame.setObjectName("card")
        layout = QVBoxLayout(frame)
        label = QLabel(name)
        label.setObjectName("muted")
        layout.addWidget(label)
        strong = QLabel(str(value))
        strong.setStyleSheet("font-size:16px;font-weight:620")
        strong.setWordWrap(True)
        layout.addWidget(strong)
        return frame


class ProductsPanel(QWidget):
    """Owner-only Our Products catalogue backed by ProductStore."""

    def __init__(self, runtime=None, parent=None):
        super().__init__(parent)
        self.runtime = runtime or {}
        self.store = self.runtime.get("products") or ProductStore(settings.data_dir / "products.sqlite3")
        self.runtime.setdefault("products", self.store)
        self._metric_values = {}
        self._build_ui()
        self.refresh()

    def _build_ui(self):
        root = QVBoxLayout(self)
        root.setContentsMargins(12, 16, 12, 12)
        root.setSpacing(12)

        head = QHBoxLayout()
        titles = QVBoxLayout()
        title = QLabel("Our Products")
        title.setStyleSheet("font-size:30px;font-weight:700")
        titles.addWidget(title)
        subtitle = QLabel("Build, package, deploy and manage AI employees, agents, automations and client systems.")
        subtitle.setObjectName("muted")
        subtitle.setWordWrap(True)
        titles.addWidget(subtitle)
        head.addLayout(titles, 1)
        self.convert_button = QPushButton("Import / Convert from Project")
        self.convert_button.setObjectName("navAction")
        self.convert_button.clicked.connect(self._convert_project)
        head.addWidget(self.convert_button)
        create = QPushButton("＋  Create Product")
        create.setObjectName("navAction")
        create.clicked.connect(self._create_product)
        head.addWidget(create)
        root.addLayout(head)

        self.metrics = QGridLayout()
        for column, (key, label) in enumerate((
            ("total", "Total Products"),
            ("development", "In Development"),
            ("ready", "Ready to Deploy"),
            ("live", "Live / Deployed"),
            ("clients", "Clients"),
            ("needs_attention", "Needs Attention"),
        )):
            self.metrics.addWidget(self._metric(key, label), 0, column)
        root.addLayout(self.metrics)

        filters = QHBoxLayout()
        self.type_filter = QComboBox()
        self.type_filter.addItem("All products", "all")
        for item in ProductType:
            self.type_filter.addItem(_TYPE_LABELS[item.value], item.value)
        self.type_filter.currentIndexChanged.connect(self.refresh)
        filters.addWidget(self.type_filter)
        self.search = QLineEdit()
        self.search.setPlaceholderText("Search products, clients, agents, workflows…")
        self.search.textChanged.connect(self.refresh)
        filters.addWidget(self.search, 1)
        self.sort = QComboBox()
        self.sort.addItem("Sort: Recent", "recent")
        self.sort.addItem("Sort: Name", "name")
        self.sort.addItem("Sort: Created", "created")
        self.sort.currentIndexChanged.connect(self.refresh)
        filters.addWidget(self.sort)
        root.addLayout(filters)

        self.scroll = QScrollArea()
        self.scroll.setWidgetResizable(True)
        self.scroll.setFrameShape(QFrame.Shape.NoFrame)
        self.cards_host = QWidget()
        self.cards = QGridLayout(self.cards_host)
        self.cards.setContentsMargins(0, 0, 0, 0)
        self.cards.setSpacing(10)
        self.scroll.setWidget(self.cards_host)
        root.addWidget(self.scroll, 1)

        activity_title = QLabel("Recent Product Activity")
        activity_title.setStyleSheet("font-size:15px;font-weight:650")
        root.addWidget(activity_title)
        self.activity = QLabel("")
        self.activity.setObjectName("muted")
        self.activity.setWordWrap(True)
        root.addWidget(self.activity)

    def _metric(self, key, label):
        frame = QFrame()
        frame.setObjectName("card")
        layout = QVBoxLayout(frame)
        value = QLabel("0")
        value.setStyleSheet("font-size:24px;font-weight:700")
        caption = QLabel(label)
        caption.setObjectName("muted")
        layout.addWidget(value)
        layout.addWidget(caption)
        self._metric_values[key] = value
        return frame

    def _clear_cards(self):
        while self.cards.count():
            item = self.cards.takeAt(0)
            widget = item.widget()
            if widget is not None:
                widget.deleteLater()

    def refresh(self, *_):
        summary = self.store.summary()
        for key, label in self._metric_values.items():
            label.setText(str(summary.get(key, 0)))

        rows = self.store.list(
            self.search.text() if hasattr(self, "search") else "",
            product_type=self.type_filter.currentData() if hasattr(self, "type_filter") else "all",
            sort=self.sort.currentData() if hasattr(self, "sort") else "recent",
        )
        self._clear_cards()
        if not rows:
            empty = QFrame()
            empty.setObjectName("card")
            box = QVBoxLayout(empty)
            title = QLabel("No products yet")
            title.setStyleSheet("font-size:20px;font-weight:650")
            box.addWidget(title)
            text = QLabel("Create a product from scratch or convert an existing canonical Vishnu Project into a reusable product.")
            text.setObjectName("muted")
            text.setWordWrap(True)
            box.addWidget(text)
            self.cards.addWidget(empty, 0, 0, 1, 2)
        else:
            for index, product in enumerate(rows):
                self.cards.addWidget(self._product_card(product), index // 3, index % 3)

        activity = self.store.activity(limit=5)
        if activity:
            self.activity.setText("  •  ".join(
                f"{item.get('product_name') or 'Product'} — {item['message']}" for item in activity
            ))
        else:
            self.activity.setText("No product activity yet.")

    def _product_card(self, product):
        frame = QFrame()
        frame.setObjectName("card")
        frame.setMinimumHeight(250)
        layout = QVBoxLayout(frame)
        layout.setSpacing(7)

        row = QHBoxLayout()
        name = QLabel(product["name"])
        name.setStyleSheet("font-size:16px;font-weight:700")
        name.setWordWrap(True)
        row.addWidget(name, 1)
        status = QLabel(product["status"].replace("_", " ").title())
        status.setStyleSheet("padding:4px 8px;border:1px solid #294653;border-radius:9px")
        row.addWidget(status)
        layout.addLayout(row)

        kind = QLabel(_TYPE_LABELS.get(product["product_type"], product["product_type"]))
        kind.setObjectName("muted")
        layout.addWidget(kind)

        description = QLabel(product.get("description") or "No description yet.")
        description.setWordWrap(True)
        layout.addWidget(description)

        client = product.get("client_name") or "Internal Use"
        info = QLabel(f"Client  ·  {client}\nVersion  ·  {product['version']}\nComponents  ·  {product.get('component_count', 0)}")
        info.setObjectName("muted")
        layout.addWidget(info)

        target_names = [t["target"] for t in product.get("targets", []) if t.get("enabled")]
        targets = QLabel("Platforms  ·  " + ("  ·  ".join(target_names) if target_names else "Not selected"))
        targets.setWordWrap(True)
        layout.addWidget(targets)

        ai = QLabel(_AI_LABELS.get(product["ai_mode"], product["ai_mode"]))
        ai.setStyleSheet("padding:5px 8px;background:#0b1720;border-radius:8px;color:#a8d8ef")
        layout.addWidget(ai)
        layout.addStretch(1)

        actions = QHBoxLayout()
        open_button = QPushButton("Open")
        open_button.setObjectName("navAction")
        open_button.clicked.connect(lambda _checked=False, product_id=product["id"]: self._open_product(product_id))
        actions.addWidget(open_button)
        manifest_button = QPushButton("Manifest")
        manifest_button.clicked.connect(lambda _checked=False, product_id=product["id"]: self._show_manifest(product_id))
        actions.addWidget(manifest_button)
        layout.addLayout(actions)
        return frame

    def _create_product(self):
        dialog = CreateProductDialog(self)
        if dialog.exec() != QDialog.DialogCode.Accepted:
            return
        try:
            product = self.store.create(**dialog.payload())
            self.refresh()
            self._open_product(product["id"])
        except ValueError as exc:
            QMessageBox.warning(self, "Create Product", str(exc))

    def _open_product(self, product_id):
        ProductDetailDialog(self.store, product_id, self).exec()
        self.refresh()

    def _show_manifest(self, product_id):
        product = self.store.get(product_id)
        if product:
            ProductDetailDialog(self.store, product_id, self).exec()

    def _convert_project(self):
        project_store = self.runtime.get("base_project_store") or self.runtime.get("project_store")
        if project_store is None:
            QMessageBox.information(
                self,
                "Convert Project to Product",
                "Project conversion is unavailable because the canonical Project store is not attached.",
            )
            return
        try:
            projects = project_store.list()
            eligible = [
                item for item in projects
                if not self.store.find_by_source_project(str(item.get('id') or ''))
            ]
        except Exception as exc:
            QMessageBox.warning(self, "Convert Project to Product", f"Could not load canonical Projects ({type(exc).__name__}).")
            return
        if not eligible:
            self.convert_button.setToolTip('Every saved Project is already linked to a Product.')
            QMessageBox.information(self, "Convert Project to Product", "No unconverted Projects are available.")
            return
        self.convert_button.setToolTip('Create a Product linked to an existing canonical Project.')
        labels = [f"{item.get('name') or 'Project'} · {str(item.get('id') or '')[:8]}" for item in eligible]
        label, accepted = QInputDialog.getItem(
            self, "Convert Project to Product", "Select a saved Project", labels, 0, False
        )
        if not accepted:
            return
        selected = eligible[labels.index(label)]
        client, accepted = QInputDialog.getText(
            self, "Convert Project to Product", "Client name (optional)"
        )
        if not accepted:
            return
        try:
            project = project_store.get(str(selected['id']))
            if not project:
                raise ValueError('The selected Project is no longer available')
            product = self.store.create_from_project(project, product_type='custom', client_name=client.strip())
            self.refresh()
            self._open_product(product['id'])
        except (KeyError, ValueError) as exc:
            QMessageBox.warning(self, "Convert Project to Product", str(exc))
        except Exception as exc:
            QMessageBox.warning(self, "Convert Project to Product", f"Could not create the Product ({type(exc).__name__}).")
