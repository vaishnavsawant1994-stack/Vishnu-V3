import os

os.environ.setdefault('QT_QPA_PLATFORM', 'offscreen')

from PyQt6.QtWidgets import QApplication, QFileDialog, QInputDialog

from knowledge.store import KnowledgeStore
from ui.knowledge_panel import KnowledgePanel


def test_desktop_knowledge_add_source_and_create_note_persist(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    store = KnowledgeStore(tmp_path / 'knowledge.sqlite3', tmp_path / 'objects')
    source_path = tmp_path / 'planning-notes.md'
    source_path.write_text('# Planning notes\n\nThe roadmap has three milestones.', encoding='utf-8')
    monkeypatch.setattr(QFileDialog, 'getOpenFileName', lambda *_args, **_kwargs: (str(source_path), ''))
    panel = KnowledgePanel({'knowledge_store': store})

    panel.add_source_button.click()
    documents = store.list()
    assert len(documents) == 1
    source = store.detail(documents[0]['id'])
    assert source['filename'] == 'planning-notes.md'
    assert source['source'] == 'owner-upload:desktop'
    assert source['access_class'] == 'owner'
    assert any('three milestones' in chunk['content'] for chunk in source['chunks'])
    assert panel.table.rowCount() == 1
    assert 'Added or already present' in panel.status.text()

    monkeypatch.setattr(QInputDialog, 'getText', lambda *_args, **_kwargs: ('Release checklist', True))
    monkeypatch.setattr(QInputDialog, 'getMultiLineText', lambda *_args, **_kwargs: ('Verify each milestone before release.', True))
    panel.new_note_button.click()
    notes = [item for item in store.list() if item.get('metadata', {}).get('knowledge_kind') == 'note']
    assert len(notes) == 1
    note = store.detail(notes[0]['id'])
    assert note['title'] == 'Release checklist'
    assert note['content'] == 'Verify each milestone before release.'
    assert panel.table.rowCount() == 2
    assert 'Created note' in panel.status.text()

    panel.close()
    app.processEvents()
