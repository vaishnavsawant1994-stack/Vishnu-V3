import json
import os

os.environ.setdefault('QT_QPA_PLATFORM', 'offscreen')

from PyQt6.QtWidgets import QApplication, QMessageBox, QInputDialog
from PyQt6.QtCore import Qt

from knowledge.store import KnowledgeStore
from ui.canonical_main_window import CanonicalMainWindow
from ui.knowledge_panel import KnowledgeCollectionsDialog, KnowledgePanel, KnowledgeSourceDialog
from ui.main_window import MainWindow


def test_desktop_knowledge_source_detail_search_and_reversible_trash(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    store = KnowledgeStore(tmp_path / 'knowledge.sqlite3', tmp_path / 'objects')
    document = store.ingest(
        filename='quarterly-guide.md',
        data=b'# Quarterly guide\n\nUse the roadmap review to align milestones and owner decisions.\n',
        title='Quarterly guide',
        media_type='text/markdown',
        metadata={'knowledge_kind': 'note', 'tags': ['roadmap']},
    )
    panel = KnowledgePanel({'knowledge_store': store})
    assert panel.table.rowCount() == 1
    assert panel.table.item(0, 0).text() == 'Quarterly guide'

    dialog = KnowledgeSourceDialog(store, document['id'])
    assert dialog.heading.text() == 'Quarterly guide'
    assert 'indexed' in dialog.overview.toPlainText()
    assert 'roadmap review' in dialog.extracted.toPlainText()
    dialog.within_source_query.setText('milestones')
    dialog.search_source()
    assert 'milestones' in dialog.search_results.toPlainText()

    monkeypatch.setattr(QMessageBox, 'question', lambda *_args, **_kwargs: QMessageBox.StandardButton.Yes)
    dialog.toggle_trash()
    assert store.detail(document['id']) is None
    dialog.trash_button.click()
    assert store.detail(document['id']) is not None
    panel.trash_filter.setCurrentIndex(panel.trash_filter.findData(True))
    assert panel.table.rowCount() == 0

    assert isinstance(MainWindow._build_page(type('Owner', (), {'runtime': {'knowledge_store': store}})(), 'Knowledge'), KnowledgePanel)
    assert 'Knowledge' in CanonicalMainWindow.NAV
    dialog.close()
    panel.close()
    app.processEvents()


def test_desktop_knowledge_source_analysis_uses_models_and_respects_source_policy(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    store = KnowledgeStore(tmp_path / 'knowledge-analysis.sqlite3', tmp_path / 'objects-analysis')

    class Models:
        def __init__(self): self.calls = []
        def chat(self, prompt, **kwargs):
            self.calls.append((prompt, kwargs))
            return 'A generated source summary.'

    models = Models()
    source = store.ingest(
        filename='architecture.txt', title='Architecture',
        data=b'Vishnu architecture uses governed workspaces and bounded permissions.',
        metadata={'available_to_vishnu':True},
    )
    related = store.ingest(
        filename='review.txt', title='Architecture review',
        data=b'Vishnu architecture and governed workspaces provide bounded permissions.',
        metadata={'available_to_vishnu':True},
    )
    dialog = KnowledgeSourceDialog(store, source['id'], models=models)
    assert dialog.summary_button.isEnabled()
    dialog.summary_button.click()
    worker = dialog._analysis_worker
    assert worker is not None and worker.wait(3000)
    app.processEvents()
    assert 'A generated source summary.' in dialog.summary.toPlainText()
    assert 'not independently verified' in dialog.summary.toPlainText()
    assert 'Vishnu architecture' in models.calls[0][0]
    assert models.calls[0][1]['sensitivity'] == 'internal'

    dialog.find_related()
    assert 'Architecture review' in dialog.related.toPlainText()
    assert related['id'] != source['id']
    monkeypatch.setattr(QMessageBox, 'question', lambda *_args, **_kwargs: QMessageBox.StandardButton.Yes)
    dialog.reingest_button.click()
    assert dialog.document_id != source['id']
    assert store.detail(dialog.document_id)['version'] == source['version'] + 1

    private = store.ingest(
        filename='private.txt', data=b'Private architecture detail.', access_class='private',
        metadata={'available_to_vishnu':True,'sensitivity':'secret'},
    )
    private_dialog = KnowledgeSourceDialog(store, private['id'], models=models)
    private_dialog.points_button.click()
    private_worker = private_dialog._analysis_worker
    assert private_worker is not None and private_worker.wait(3000)
    app.processEvents()
    assert models.calls[-1][1]['sensitivity'] == 'sensitive'

    disabled = store.ingest(
        filename='disabled.txt', data=b'Disabled source.', metadata={'available_to_vishnu':False},
    )
    disabled_dialog = KnowledgeSourceDialog(store, disabled['id'], models=models)
    assert not disabled_dialog.summary_button.isEnabled()
    assert not disabled_dialog.points_button.isEnabled()
    dialog.close(); private_dialog.close(); disabled_dialog.close()
    app.processEvents()


def test_desktop_knowledge_availability_control_covers_documents_and_saved_link_lockout(tmp_path):
    app = QApplication.instance() or QApplication([])
    store = KnowledgeStore(tmp_path / 'knowledge-availability.sqlite3', tmp_path / 'objects-availability')
    source = store.ingest(
        filename='availability.txt', title='Availability source',
        data=b'The orchid telescope reference is available to indexed search.',
        metadata={'knowledge_kind': 'source', 'available_to_vishnu': True},
    )
    dialog = KnowledgeSourceDialog(store, source['id'])

    assert not dialog.link_availability_button.isHidden()
    assert dialog.link_availability_button.text() == 'Exclude from Vishnu'
    dialog.link_availability_button.click()
    assert store.detail(source['id'])['metadata']['available_to_vishnu'] is False
    assert store.search('orchid telescope') == []
    assert dialog.link_availability_button.text() == 'Include in Vishnu'
    dialog.link_availability_button.click()
    assert store.detail(source['id'])['metadata']['available_to_vishnu'] is True
    assert store.search('orchid telescope')

    saved_link = store.ingest(
        filename='saved-link.txt', title='Unfetched link', data=b'Saved, not fetched.',
        metadata={'knowledge_kind': 'link', 'link_status': 'saved_only', 'available_to_vishnu': False},
    )
    link_dialog = KnowledgeSourceDialog(store, saved_link['id'])
    assert not link_dialog.link_availability_button.isEnabled()
    assert store.detail(saved_link['id'])['metadata']['available_to_vishnu'] is False

    dialog.close(); link_dialog.close()
    app.processEvents()


def test_desktop_knowledge_library_full_text_search_shows_citations_and_opens_source(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    store = KnowledgeStore(tmp_path / 'knowledge-full-text.sqlite3', tmp_path / 'objects-full-text')
    source = store.ingest(
        filename='field-notes.txt', title='Orchid field notes',
        data=b'The cobalt compass marks the northern trail.', media_type='text/plain',
        metadata={'knowledge_kind': 'source', 'available_to_vishnu': True},
        preindexed_segments=[{'text': 'The cobalt compass marks the northern trail.', 'page': 2}],
    )
    hidden = store.ingest(
        filename='hidden-notes.txt', title='Hidden field notes',
        data=b'The cobalt compass secret is excluded.', media_type='text/plain',
        metadata={'knowledge_kind': 'source', 'available_to_vishnu': False},
    )
    panel = KnowledgePanel({'knowledge_store': store})
    panel.query.setText('cobalt compass')
    assert panel.full_text_search_button.isEnabled()
    panel.full_text_search_button.click()

    assert panel.full_text_hits.count() == 1
    hit = panel.full_text_hits.item(0)
    assert hit.data(Qt.ItemDataRole.UserRole) == source['id']
    assert 'Orchid field notes · Page 2 · Version 1' in hit.text()
    assert 'cobalt compass marks the northern trail' in hit.text()
    assert hidden['id'] not in {panel.full_text_hits.item(index).data(Qt.ItemDataRole.UserRole) for index in range(panel.full_text_hits.count())}

    opened = []
    monkeypatch.setattr(KnowledgeSourceDialog, 'exec', lambda dialog: opened.append(dialog.document_id) or 0)
    panel.full_text_hits.setCurrentRow(0)
    panel.open_full_text_result_button.click()
    assert opened == [source['id']]

    panel.trash_filter.setCurrentIndex(panel.trash_filter.findData(True))
    assert not panel.full_text_search_button.isEnabled()
    assert panel.full_text_hits.count() == 0
    panel.close()
    app.processEvents()



def test_desktop_knowledge_collections_filter_assign_edit_and_delete_preserves_sources(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    store = KnowledgeStore(tmp_path / 'knowledge-collections.sqlite3', tmp_path / 'objects-collections')
    first = store.ingest(filename='alpha.txt', data=b'Alpha source text.', title='Alpha source', metadata={'knowledge_kind': 'source'})
    second = store.ingest(filename='beta.txt', data=b'Beta source text.', title='Beta source', metadata={'knowledge_kind': 'source'})
    collection = store.create_collection('Research', 'Evidence and notes')
    store.update(first['id'], metadata={'knowledge_kind': 'source', 'collection_id': collection['id']})

    panel = KnowledgePanel({'knowledge_store': store})
    assert panel.collection_filter.itemText(0) == 'All collections'
    panel.collection_filter.setCurrentIndex(panel.collection_filter.findData(collection['id']))
    assert panel.table.rowCount() == 1
    assert panel.table.item(0, 0).text() == 'Alpha source'

    detail = KnowledgeSourceDialog(store, second['id'])
    detail.collection_selector.setCurrentIndex(detail.collection_selector.findData(collection['id']))
    detail.save_collection_button.click()
    assert store.detail(second['id'])['metadata']['collection_id'] == collection['id']
    detail.collection_selector.setCurrentIndex(detail.collection_selector.findData(''))
    detail.save_collection_button.click()
    assert 'collection_id' not in store.detail(second['id'])['metadata']

    manager = KnowledgeCollectionsDialog(store)
    monkeypatch.setattr(QInputDialog, 'getText', lambda *_args, **_kwargs: ('Personal', True))
    monkeypatch.setattr(QInputDialog, 'getMultiLineText', lambda *_args, **_kwargs: ('Private notes', True))
    manager.create_button.click()
    personal = next(item for item in store.collections() if item['title'] == 'Personal')
    store.update(second['id'], metadata={'knowledge_kind': 'source', 'collection_id': personal['id']})
    row = next(index for index in range(manager.items.count()) if manager.items.item(index).data(256) == personal['id'])
    manager.items.setCurrentRow(row)
    monkeypatch.setattr(QInputDialog, 'getText', lambda *_args, **_kwargs: ('Personal research', True))
    monkeypatch.setattr(QInputDialog, 'getMultiLineText', lambda *_args, **_kwargs: ('Updated description', True))
    manager.edit_button.click()
    assert store.collection(personal['id'])['title'] == 'Personal research'
    monkeypatch.setattr(QMessageBox, 'question', lambda *_args, **_kwargs: QMessageBox.StandardButton.Yes)
    manager.delete_button.click()
    assert store.collection(personal['id']) is None
    assert store.detail(second['id']) is not None
    assert 'collection_id' not in store.detail(second['id'])['metadata']

    detail.close()
    manager.close()
    panel.close()
    app.processEvents()



def test_knowledge_collection_counts_and_removal_cover_more_than_500_and_all_versions(tmp_path):
    store = KnowledgeStore(tmp_path / 'knowledge-large-collection.sqlite3', tmp_path / 'objects-large-collection')
    collection = store.create_collection('Large collection')
    first_id = None
    for index in range(501):
        item = store.ingest(
            filename=f'source-{index}.txt', data=f'Unique source content {index}.'.encode(),
            title=f'Source {index}', source=f'owner-upload:{index}',
            metadata={'knowledge_kind': 'source', 'collection_id': collection['id']},
        )
        if index == 0:
            first_id = item['id']
    assert store.collection(collection['id'])['item_count'] == 501

    store.ingest(
        filename='source-0.txt', data=b'Updated source zero.', title='Source 0 updated',
        source='owner-upload:0', replace_document_id=first_id,
        metadata={'knowledge_kind': 'source', 'collection_id': collection['id']},
    )
    assert store.trash_lineage(first_id)
    assert store.collection(collection['id'])['item_count'] == 500

    assert store.delete_collection(collection['id']) is True
    assert store.collection(collection['id']) is None
    with store._con() as con:
        rows = con.execute('SELECT metadata_json FROM knowledge_documents').fetchall()
    assert len(rows) == 502
    assert all('collection_id' not in json.loads(row['metadata_json'] or '{}') for row in rows)


def test_desktop_new_knowledge_note_can_be_filed_in_collection(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    store = KnowledgeStore(tmp_path / 'knowledge-note-collection.sqlite3', tmp_path / 'objects-note-collection')
    collection = store.create_collection('Reading list')
    panel = KnowledgePanel({'knowledge_store': store})
    monkeypatch.setattr(QInputDialog, 'getText', lambda *_args, **_kwargs: ('Article notes', True))
    monkeypatch.setattr(QInputDialog, 'getMultiLineText', lambda *_args, **_kwargs: ('Key points from the article.', True))
    monkeypatch.setattr(QInputDialog, 'getItem', lambda *_args, **_kwargs: ('Reading list', True))

    panel.create_note()

    notes = store.notes(query='Article notes')
    assert len(notes) == 1
    assert notes[0]['metadata']['collection_id'] == collection['id']
    assert notes[0]['content'] == 'Key points from the article.'
    panel.close()
    app.processEvents()

def test_desktop_web_link_creation_refresh_version_and_explicit_availability(tmp_path, monkeypatch):
    import ui.knowledge_panel as knowledge_panel

    app = QApplication.instance() or QApplication([])
    store = KnowledgeStore(tmp_path / 'knowledge-link.sqlite3', tmp_path / 'objects-link')
    collection = store.create_collection('Web reading')
    panel = KnowledgePanel({'knowledge_store': store})
    monkeypatch.setattr(QInputDialog, 'getText', lambda *_args, **_kwargs: ('https://example.com/research?topic=trust', True))
    monkeypatch.setattr(QInputDialog, 'getItem', lambda *_args, **_kwargs: ('Web reading', True))
    monkeypatch.setattr(QMessageBox, 'warning', lambda *_args, **_kwargs: None)
    panel.add_link()
    link = next(item for item in store.list(limit=50) if item['metadata'].get('knowledge_kind') == 'link')
    assert link['metadata']['link_url'] == 'https://example.com/research?topic=trust'
    assert link['metadata']['collection_id'] == collection['id']
    assert link['metadata']['available_to_vishnu'] is False
    assert link['metadata']['link_status'] == 'saved_only'

    def fake_refresh(knowledge, document_id):
        item = knowledge.detail(document_id)
        metadata = dict(item['metadata'])
        metadata.update({'link_status': 'fetched', 'content_is_untrusted': True})
        return knowledge.ingest(filename=item['filename'], data=b'Fetched article text.', title=item['title'], media_type='text/plain', source=item['source'], access_class=item['access_class'], metadata=metadata, replace_document_id=document_id)

    monkeypatch.setattr(knowledge_panel, 'refresh_knowledge_link', fake_refresh)
    detail = KnowledgeSourceDialog(store, link['id'])
    assert not detail.link_availability_button.isEnabled()
    detail.refresh_link_button.click()
    assert detail.document_id != link['id']
    assert store.detail(link['id'])['current'] is False
    assert detail.document['metadata']['available_to_vishnu'] is False
    assert detail.link_availability_button.isEnabled()
    detail.link_availability_button.click()
    assert store.detail(detail.document_id)['metadata']['available_to_vishnu'] is True
    detail.link_availability_button.click()
    assert store.detail(detail.document_id)['metadata']['available_to_vishnu'] is False

    detail.close()
    panel.close()
    app.processEvents()


def test_desktop_reingest_preserves_existing_data_plane_policy(tmp_path, monkeypatch):
    from data_plane.hardened import HardenedDataPlane
    from devices.registry import DeviceRegistry

    app = QApplication.instance() or QApplication([])
    registry = DeviceRegistry(tmp_path / 'devices.sqlite3')
    device, _token = registry.enroll('Trusted desktop', 'windows')
    data_plane = HardenedDataPlane(tmp_path / 'data-plane.sqlite3', device_registry=registry)
    store = KnowledgeStore(tmp_path / 'knowledge.sqlite3', tmp_path / 'objects')
    document = store.ingest(
        filename='policy-source.md', data=b'Keep this source governed.', title='Policy source',
        media_type='text/markdown', access_class='owner',
        metadata={'knowledge_kind': 'source'},
    )
    original = data_plane.register_item(
        f"knowledge:{document['id']}", entity_type='knowledge_document',
        primary_device_id=device['id'], policy='progress_only', remote_access_allowed=True,
        copy_allowed=False, metadata={'status': 'active'},
    )
    dialog = KnowledgeSourceDialog(store, document['id'], runtime={'data_plane': data_plane})
    monkeypatch.setattr(QMessageBox, 'question', lambda *_args, **_kwargs: QMessageBox.StandardButton.Yes)

    dialog.reingest_source()

    new_id = dialog.document_id
    assert new_id != document['id']
    updated = data_plane.item(f'knowledge:{new_id}')
    assert updated['primary_device_id'] == original['primary_device_id']
    assert updated['storage_policy'] == original['storage_policy'] == 'progress_only'
    assert updated['remote_access_allowed'] is True
    assert updated['copy_allowed'] is False
    assert data_plane.item(f"knowledge:{document['id']}")['version'] == original['version']
    assert store.detail(document['id'])['current'] is False
    assert store.detail(new_id)['current'] is True

    dialog.close()
    app.processEvents()


def test_desktop_reingest_does_not_change_governed_source_for_revoked_device(tmp_path, monkeypatch):
    from data_plane.hardened import HardenedDataPlane
    from devices.registry import DeviceRegistry

    app = QApplication.instance() or QApplication([])
    registry = DeviceRegistry(tmp_path / 'devices.sqlite3')
    device, _token = registry.enroll('Trusted desktop', 'windows')
    data_plane = HardenedDataPlane(tmp_path / 'data-plane.sqlite3', device_registry=registry)
    store = KnowledgeStore(tmp_path / 'knowledge.sqlite3', tmp_path / 'objects')
    document = store.ingest(
        filename='revoked-source.md', data=b'Keep original current.', title='Revoked source',
        media_type='text/markdown', access_class='owner',
        metadata={'knowledge_kind': 'source'},
    )
    data_plane.register_item(
        f"knowledge:{document['id']}", entity_type='knowledge_document',
        primary_device_id=device['id'], policy='device_only', remote_access_allowed=False,
        metadata={'status': 'active'},
    )
    assert registry.revoke(device['id']) is True
    dialog = KnowledgeSourceDialog(store, document['id'], runtime={'data_plane': data_plane})
    monkeypatch.setattr(QMessageBox, 'question', lambda *_args, **_kwargs: QMessageBox.StandardButton.Yes)

    dialog.reingest_source()

    assert dialog.document_id == document['id']
    assert store.detail(document['id'])['current'] is True
    assert data_plane.item(f"knowledge:{document['id']}")['storage_policy'] == 'device_only'
    assert 'trusted active device' in dialog.collection_status.text().lower()

    dialog.close()
    app.processEvents()


def test_desktop_note_edit_preserves_existing_data_plane_policy(tmp_path, monkeypatch):
    from data_plane.hardened import HardenedDataPlane
    from devices.registry import DeviceRegistry

    app = QApplication.instance() or QApplication([])
    registry = DeviceRegistry(tmp_path / 'devices.sqlite3')
    device, _token = registry.enroll('Trusted desktop', 'windows')
    data_plane = HardenedDataPlane(tmp_path / 'data-plane.sqlite3', device_registry=registry)
    store = KnowledgeStore(tmp_path / 'knowledge.sqlite3', tmp_path / 'objects')
    note = store.create_note(title='Original note', content='Original content.')
    original = data_plane.register_item(
        f"knowledge:{note['id']}", entity_type='knowledge_document',
        primary_device_id=device['id'], policy='progress_only', remote_access_allowed=True,
        copy_allowed=False, metadata={'status': 'active'},
    )
    dialog = KnowledgeSourceDialog(store, note['id'], runtime={'data_plane': data_plane})
    monkeypatch.setattr(QInputDialog, 'getText', lambda *_args, **_kwargs: ('Updated note', True))
    monkeypatch.setattr(QInputDialog, 'getMultiLineText', lambda *_args, **_kwargs: ('Updated content.', True))

    dialog.edit_note()

    assert dialog.document_id != note['id']
    updated = data_plane.item(f'knowledge:{dialog.document_id}')
    assert updated['primary_device_id'] == original['primary_device_id']
    assert updated['storage_policy'] == original['storage_policy'] == 'progress_only'
    assert store.detail(dialog.document_id)['content'] == 'Updated content.'

    dialog.close()
    app.processEvents()


def test_desktop_reingest_fails_closed_without_registry_for_governed_item(tmp_path, monkeypatch):
    from data_plane.hardened import HardenedDataPlane

    app = QApplication.instance() or QApplication([])
    data_plane = HardenedDataPlane(tmp_path / 'data-plane.sqlite3')
    store = KnowledgeStore(tmp_path / 'knowledge.sqlite3', tmp_path / 'objects')
    document = store.ingest(
        filename='unverifiable-source.md', data=b'Original remains current.', title='Unverifiable',
        media_type='text/markdown', access_class='owner',
        metadata={'knowledge_kind': 'source'},
    )
    data_plane.register_item(
        f"knowledge:{document['id']}", entity_type='knowledge_document',
        primary_device_id='unverified-device', policy='progress_only',
        metadata={'status': 'active'},
    )
    dialog = KnowledgeSourceDialog(store, document['id'], runtime={'data_plane': data_plane})
    monkeypatch.setattr(QMessageBox, 'question', lambda *_args, **_kwargs: QMessageBox.StandardButton.Yes)

    dialog.reingest_source()

    assert dialog.document_id == document['id']
    assert store.detail(document['id'])['current'] is True
    assert 'trusted active device' in dialog.collection_status.text().lower()

    dialog.close()
    app.processEvents()
