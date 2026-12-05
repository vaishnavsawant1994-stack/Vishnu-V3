import pytest

from projects.store import ProjectStore


def test_project_folders_create_rename_move_filter_and_delete(tmp_path):
    store = ProjectStore(tmp_path / 'projects.sqlite3')
    first = store.create(name='Research brief')
    second = store.create(name='Home plan')

    folder = store.create_folder('Research')
    assert folder['project_count'] == 0
    moved = store.move_to_folder(first['id'], folder['id'])
    assert moved['folder_id'] == folder['id']
    assert [item['id'] for item in store.list(folder_id=folder['id'])] == [first['id']]
    assert [item['id'] for item in store.list(folder_id='unfiled')] == [second['id']]
    assert store.list_folders()[0]['project_count'] == 1

    renamed = store.rename_folder(folder['id'], 'Research & Notes')
    assert renamed['name'] == 'Research & Notes'
    assert store.get(first['id'])['folder_id'] == folder['id']
    with pytest.raises(ValueError, match='already exists'):
        store.create_folder('research & notes')

    assert store.delete_folder(folder['id']) is True
    assert store.get(first['id'])['folder_id'] is None
    assert store.list(folder_id=folder['id']) == []
    assert store.delete_folder(folder['id']) is False


def test_project_folder_move_rejects_missing_folder_and_archived_project(tmp_path):
    store = ProjectStore(tmp_path / 'projects.sqlite3')
    project = store.create(name='Archived plan')
    with pytest.raises(ValueError, match='not found'):
        store.move_to_folder(project['id'], 'missing-folder')
    assert store.archive(project['id'])
    assert store.move_to_folder(project['id'], None) is None
