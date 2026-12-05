import os
from pathlib import Path

os.environ.setdefault('QT_QPA_PLATFORM', 'offscreen')

from PyQt6.QtGui import QDesktopServices
from PyQt6.QtWidgets import QApplication, QInputDialog, QMessageBox

from products.store import ProductStore
from products.artifact_builders import ProductArtifactBuilder
from products.build_lifecycle import ProductBuildLifecycle
from projects.store import ProjectStore
from ui.products_panel import ProductDetailDialog, ProductsPanel


def test_import_convert_button_creates_product_from_selected_canonical_project(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    projects = ProjectStore(tmp_path / 'projects.sqlite3')
    project = projects.create(
        name='Client support assistant',
        goal='Answer customer questions with approved knowledge',
        description='A scoped customer support product concept.',
    )
    products = ProductStore(tmp_path / 'products.sqlite3')
    panel = ProductsPanel({'products': products, 'base_project_store': projects})
    monkeypatch.setattr(QInputDialog, 'getItem', lambda _self, *_args, **_kwargs: (f"Client support assistant · {project['id'][:8]}", True))
    monkeypatch.setattr(QInputDialog, 'getText', lambda _self, *_args, **_kwargs: ('Acme', True))
    opened = []
    monkeypatch.setattr(ProductDetailDialog, 'exec', lambda self: opened.append(self.store.get(self.product_id)))

    panel.convert_button.click()
    converted = products.find_by_source_project(project['id'])
    assert converted is not None
    assert converted['name'] == project['name']
    assert converted['description'] == project['description']
    assert converted['client_name'] == 'Acme'
    assert opened and opened[0]['id'] == converted['id']
    assert panel._metric_values['total'].text() == '1'

    # The same Project is filtered from the next conversion attempt.
    eligible_after_conversion = [
        item for item in projects.list()
        if not products.find_by_source_project(item['id'])
    ]
    assert eligible_after_conversion == []
    panel.close()
    app.processEvents()


def test_product_detail_persists_components_targets_versions_and_build_requests(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    store = ProductStore(tmp_path / 'products.sqlite3')
    product = store.create(name='Research helper', targets=['web', 'windows'])
    dialog = ProductDetailDialog(store, product['id'])
    assert not dialog.open_artifact_button.isEnabled()
    monkeypatch.setattr(QInputDialog, 'getText', lambda _self, *_args, **_kwargs: ('Search capability', True))
    dialog.add_component()
    assert len(store.components(product['id'])) == 1
    assert dialog.components.rowCount() == 1
    dialog.components.selectRow(0)
    monkeypatch.setattr(QMessageBox, 'question', lambda *_args, **_kwargs: QMessageBox.StandardButton.Yes)
    dialog.remove_component()
    assert store.components(product['id']) == []

    dialog.target_checks['windows'].setChecked(False)
    dialog.save_targets()
    assert {item['target'] for item in store.targets(product['id']) if item['enabled']} == {'web'}

    monkeypatch.setattr(QInputDialog, 'getMultiLineText', lambda _self, *_args, **_kwargs: ('Initial release snapshot', True))
    dialog.freeze_version()
    assert store.versions(product['id'])[0]['version'] == '0.1.0'
    assert dialog.versions.rowCount() == 1

    monkeypatch.setattr(QMessageBox, 'information', lambda *_args, **_kwargs: QMessageBox.StandardButton.Ok)
    dialog.build_target.setCurrentIndex(dialog.build_target.findData('web'))
    dialog.request_build()
    build = store.builds(product['id'])[0]
    assert build['status'] == 'succeeded'
    assert build['artifact_name'].endswith('-web.zip')
    assert len(build['checksum']) == 64
    artifact = tmp_path / 'product-artifacts' / product['id'] / build['id'] / build['artifact_name']
    assert artifact.is_file()
    resolved, verified = ProductArtifactBuilder(
        store, ProductBuildLifecycle(store.path), tmp_path / 'product-artifacts'
    ).resolve_artifact(product['id'], build['id'])
    assert resolved == artifact
    assert verified['metadata']['artifact_ready'] is True
    dialog.builds.selectRow(0)
    assert dialog.open_artifact_button.isEnabled(), (
        dialog.builds.currentRow(), dialog.builds.item(0, 0).data(1000), store.builds(product['id'])[0]
    )
    opened = []
    monkeypatch.setattr(QDesktopServices, 'openUrl', lambda url: opened.append(url.toLocalFile()) or True)
    dialog.open_artifact_button.click()
    assert [Path(path) for path in opened] == [artifact]

    warnings = []
    monkeypatch.setattr(QMessageBox, 'warning', lambda _self, title, text, *_args, **_kwargs: warnings.append((title, text)))
    artifact.write_bytes(b'tampered after build verification')
    dialog.open_artifact_button.click()
    assert len(opened) == 1, 'tampered artifacts must never be opened'
    assert warnings and 'checksum' in warnings[-1][1].lower()
    assert not dialog.open_artifact_button.isEnabled(), 'a failed verification must disable the open action'
    dialog.close()
    app.processEvents()


def test_product_detail_does_not_offer_artifact_open_for_governed_remote_request(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    store = ProductStore(tmp_path / 'products.sqlite3')
    product = store.create(name='Native runner product', targets=['windows'])
    dialog = ProductDetailDialog(store, product['id'])
    monkeypatch.setattr(QMessageBox, 'information', lambda *_args, **_kwargs: QMessageBox.StandardButton.Ok)

    dialog.request_build()
    build = store.builds(product['id'])[0]
    assert build['status'] == 'requested'
    assert build['artifact_name'] is None
    assert build['metadata']['artifact_ready'] is False
    dialog.builds.selectRow(0)
    assert not dialog.open_artifact_button.isEnabled()
    dialog.close()
    app.processEvents()
