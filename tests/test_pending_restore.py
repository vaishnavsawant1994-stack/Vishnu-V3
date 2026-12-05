from pathlib import Path

import pytest

from recovery.backup import BackupService
from recovery.pending_restore import (
    PendingRestoreError,
    apply_pending_restore,
    pending_restore_status,
    queue_verified_restore,
)


class _RootKeyStore:
    def get(self) -> bytes:
        return b'r' * 32

    def get_or_create(self) -> bytes:
        return b'r' * 32


def test_verified_restore_is_queued_and_applied_before_runtime_start(tmp_path: Path) -> None:
    data_dir = tmp_path / 'owner-data'
    data_dir.mkdir()
    marker = data_dir / 'owner-note.txt'
    marker.write_text('saved before restart', encoding='utf-8')
    service = BackupService(data_dir, root_key_store=_RootKeyStore())
    archive = service.create('known-good.paibackup')
    marker.write_text('current runtime value', encoding='utf-8')

    queued = queue_verified_restore(data_dir, archive.name, service=service)
    assert queued['status'] == 'restart_required'
    assert marker.read_text(encoding='utf-8') == 'current runtime value'
    assert pending_restore_status(data_dir)['status'] == 'restart_required'

    with pytest.raises(PendingRestoreError, match='already pending'):
        queue_verified_restore(data_dir, archive.name, service=service)

    result = apply_pending_restore(data_dir, service=service)
    assert result['status'] == 'applied'
    assert result['restored'] >= 1
    assert marker.read_text(encoding='utf-8') == 'saved before restart'
    assert pending_restore_status(data_dir)['status'] == 'applied'
    assert not (data_dir / '.vishnu-restore-pending.json').exists()
    assert not (data_dir / '.vishnu-restore-applying.json').exists()


def test_queued_restore_rejects_changed_backup_without_mutating_data(tmp_path: Path) -> None:
    data_dir = tmp_path / 'owner-data'
    data_dir.mkdir()
    marker = data_dir / 'owner-note.txt'
    marker.write_text('known good', encoding='utf-8')
    service = BackupService(data_dir, root_key_store=_RootKeyStore())
    archive = service.create('tamper-test.paibackup')
    marker.write_text('keep current data', encoding='utf-8')
    queue_verified_restore(data_dir, archive.name, service=service)
    raw = bytearray(archive.read_bytes())
    raw[-1] ^= 0x01
    archive.write_bytes(raw)

    result = apply_pending_restore(data_dir, service=service)
    assert result['status'] == 'failed'
    assert result['message'] == 'Backup integrity verification failed'
    assert marker.read_text(encoding='utf-8') == 'keep current data'
    assert pending_restore_status(data_dir)['status'] == 'failed'


def test_interrupted_restore_marker_fails_closed_before_runtime_start(tmp_path: Path) -> None:
    data_dir = tmp_path / 'owner-data'
    data_dir.mkdir()
    marker = data_dir / 'owner-note.txt'
    marker.write_text('preserve', encoding='utf-8')
    service = BackupService(data_dir, root_key_store=_RootKeyStore())
    archive = service.create('interrupted.paibackup')
    queue_verified_restore(data_dir, archive.name, service=service)
    pending = data_dir / '.vishnu-restore-pending.json'
    applying = data_dir / '.vishnu-restore-applying.json'
    pending.replace(applying)

    with pytest.raises(PendingRestoreError, match='interrupted'):
        apply_pending_restore(data_dir, service=service)
    assert marker.read_text(encoding='utf-8') == 'preserve'
from types import SimpleNamespace

def test_local_launcher_applies_queued_restore_before_starting_uvicorn(tmp_path, monkeypatch):
    from recovery.pending_restore import apply_pending_restore, queue_verified_restore
    from scripts import run_local_web

    data_dir = tmp_path / 'owner-data'
    data_dir.mkdir()
    marker = data_dir / 'launcher-sentinel.txt'
    marker.write_text('saved before restart', encoding='utf-8')
    service = BackupService(data_dir, root_key_store=_RootKeyStore())
    archive = service.create('launcher-restore.paibackup')
    marker.write_text('current value', encoding='utf-8')
    queue_verified_restore(data_dir, archive.name, service=service)
    events = []
    monkeypatch.setattr(run_local_web, 'settings', SimpleNamespace(
        data_dir=data_dir,
        direct_home_dev=True,
        control_server_host='127.0.0.1',
        iphone_pwa_allow_insecure=True,
        hosted_runtime=False,
        cloud_runtime_enabled=False,
        control_server_port=8771,
    ))
    monkeypatch.setattr(run_local_web, 'apply_pending_restore', lambda path: apply_pending_restore(path, service=service))
    monkeypatch.setattr(run_local_web.uvicorn, 'run', lambda *args, **kwargs: events.append('uvicorn'))

    run_local_web.main()

    assert marker.read_text(encoding='utf-8') == 'saved before restart'
    assert events == ['uvicorn']


def test_local_launcher_does_not_apply_pending_restore_without_direct_home(tmp_path, monkeypatch):
    from recovery.pending_restore import apply_pending_restore, queue_verified_restore
    from scripts import run_local_web

    data_dir = tmp_path / 'owner-data'
    data_dir.mkdir()
    marker = data_dir / 'launcher-sentinel.txt'
    marker.write_text('saved before restart', encoding='utf-8')
    service = BackupService(data_dir, root_key_store=_RootKeyStore())
    archive = service.create('launcher-restore.paibackup')
    marker.write_text('current value', encoding='utf-8')
    queue_verified_restore(data_dir, archive.name, service=service)
    events = []
    monkeypatch.setattr(run_local_web, 'settings', SimpleNamespace(
        data_dir=data_dir,
        direct_home_dev=False,
        control_server_host='127.0.0.1',
        iphone_pwa_allow_insecure=True,
        hosted_runtime=False,
        cloud_runtime_enabled=False,
        control_server_port=8771,
    ))
    monkeypatch.setattr(run_local_web, 'apply_pending_restore', lambda path: apply_pending_restore(path, service=service))
    monkeypatch.setattr(run_local_web.uvicorn, 'run', lambda *args, **kwargs: events.append('uvicorn'))

    run_local_web.main()

    assert marker.read_text(encoding='utf-8') == 'current value'
    assert (data_dir / '.vishnu-restore-pending.json').exists()
    assert events == ['uvicorn']
