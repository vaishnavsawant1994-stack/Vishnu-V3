from __future__ import annotations

import json
import os
import re
import secrets
import time
from pathlib import Path
from typing import Any

from recovery.backup import BackupError, BackupService

_PENDING = '.vishnu-restore-pending.json'
_APPLYING = '.vishnu-restore-applying.json'
_RESULT = '.vishnu-restore-result.json'
_LOCK = '.vishnu-restore-queue.lock'
_BACKUP_ID = re.compile(r'^[A-Za-z0-9][A-Za-z0-9._-]{0,159}\.paibackup$')
_MAX_JOB_BYTES = 16 * 1024


class PendingRestoreError(RuntimeError):
    pass


def _atomic_json(path: Path, payload: dict[str, Any]) -> None:
    temp = path.with_name(f'.{path.name}.{secrets.token_hex(8)}.tmp')
    fd = os.open(temp, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as handle:
            json.dump(payload, handle, separators=(',', ':'), ensure_ascii=False)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temp, path)
        try:
            directory_fd = os.open(path.parent, os.O_RDONLY)
            try:
                os.fsync(directory_fd)
            finally:
                os.close(directory_fd)
        except OSError:
            # Some platforms do not support fsync on directory handles.
            pass
    finally:
        temp.unlink(missing_ok=True)


def _read_job(path: Path) -> dict[str, Any]:
    if path.is_symlink() or not path.is_file() or path.stat().st_size > _MAX_JOB_BYTES:
        raise PendingRestoreError('Pending restore job is not a safe regular file')
    try:
        value = json.loads(path.read_text(encoding='utf-8'))
    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
        raise PendingRestoreError('Pending restore job is unreadable') from exc
    if not isinstance(value, dict) or value.get('version') != 1:
        raise PendingRestoreError('Pending restore job has an unsupported format')
    backup_id = value.get('backup_id')
    digest = value.get('sha256')
    if not isinstance(backup_id, str) or not _BACKUP_ID.fullmatch(backup_id):
        raise PendingRestoreError('Pending restore references an invalid backup')
    if not isinstance(digest, str) or not re.fullmatch(r'[a-f0-9]{64}', digest):
        raise PendingRestoreError('Pending restore has an invalid integrity reference')
    return value


def _archive_for(service: BackupService, backup_id: str) -> Path:
    if not _BACKUP_ID.fullmatch(backup_id):
        raise PendingRestoreError('Backup not found')
    root = service.backup_dir.resolve()
    candidate = service.backup_dir / backup_id
    if candidate.is_symlink():
        raise PendingRestoreError('Backup not found')
    path = candidate.resolve()
    if root not in path.parents or path.is_symlink() or not path.is_file():
        raise PendingRestoreError('Backup not found')
    return path


def queue_verified_restore(data_dir: Path, backup_id: str, *, service: BackupService | None = None) -> dict[str, Any]:
    """Queue one encrypted, verified backup for the next local launcher startup."""
    root = Path(data_dir).resolve()
    root.mkdir(parents=True, exist_ok=True)
    backups = service or BackupService(root)
    archive = _archive_for(backups, backup_id)
    try:
        metadata = backups.inspect(archive)
    except (BackupError, OSError) as exc:
        raise PendingRestoreError('Backup integrity verification failed') from exc
    if metadata.get('encrypted') is not True:
        raise PendingRestoreError('Only encrypted backups may be restored from a running local session')
    payload = {
        'version': 1,
        'backup_id': archive.name,
        'sha256': backups._sha(archive),
        'queued_at': int(time.time()),
    }
    lock = root / _LOCK
    try:
        fd = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    except FileExistsError as exc:
        raise PendingRestoreError('Another restore request is being prepared') from exc
    try:
        os.close(fd)
        if (root / _PENDING).exists() or (root / _APPLYING).exists():
            raise PendingRestoreError('A restore is already pending or in progress')
        _atomic_json(root / _PENDING, payload)
    finally:
        lock.unlink(missing_ok=True)
    return {'status': 'restart_required', 'backup_id': archive.name, 'queued_at': payload['queued_at']}


def pending_restore_status(data_dir: Path) -> dict[str, Any] | None:
    root = Path(data_dir).resolve()
    applying = root / _APPLYING
    pending = root / _PENDING
    result = root / _RESULT
    if applying.exists():
        job = _read_job(applying)
        return {'status': 'interrupted', 'backup_id': job['backup_id']}
    if pending.exists():
        job = _read_job(pending)
        return {'status': 'restart_required', 'backup_id': job['backup_id'], 'queued_at': job.get('queued_at')}
    if result.exists():
        value = _read_job(result)
        status = value.get('status')
        if status in {'applied', 'failed'}:
            return {key: value.get(key) for key in ('status', 'backup_id', 'completed_at', 'restored', 'message') if key in value}
    return None


def apply_pending_restore(data_dir: Path, *, service: BackupService | None = None) -> dict[str, Any] | None:
    """Apply a queued restore before the local app imports and opens its stores."""
    root = Path(data_dir).resolve()
    applying = root / _APPLYING
    pending = root / _PENDING
    if applying.exists():
        raise PendingRestoreError('A prior restore was interrupted. Preserve the data directory and use offline recovery before starting Vishnu.')
    if not pending.exists():
        return None
    backups = service or BackupService(root)
    job = _read_job(pending)
    archive = _archive_for(backups, job['backup_id'])
    try:
        unchanged = secrets.compare_digest(backups._sha(archive), job['sha256'])
        metadata = backups.inspect(archive) if unchanged else None
        if not unchanged or metadata is None or metadata.get('encrypted') is not True:
            _finish_job(root, pending, job, 'failed', 'Backup integrity verification failed')
            return {'status': 'failed', 'backup_id': job['backup_id'], 'message': 'Backup integrity verification failed'}
    except (BackupError, OSError) as exc:
        _finish_job(root, pending, job, 'failed', 'Backup integrity verification failed')
        return {'status': 'failed', 'backup_id': job['backup_id'], 'message': 'Backup integrity verification failed'}
    os.replace(pending, applying)
    try:
        restored = backups.restore(archive)
    except BackupError as exc:
        message = str(exc)
        if 'rollback was incomplete' in message:
            raise PendingRestoreError('Restore rollback was incomplete. Preserve the data directory and use offline recovery before starting Vishnu.') from exc
        _finish_job(root, applying, job, 'failed', 'Restore failed; existing data was rolled back')
        return {'status': 'failed', 'backup_id': job['backup_id'], 'message': 'Restore failed; existing data was rolled back'}
    except Exception as exc:
        raise PendingRestoreError('Restore ended unexpectedly. Preserve the data directory and use offline recovery before starting Vishnu.') from exc
    _finish_job(root, applying, job, 'applied', None, restored=restored.get('restored', 0))
    return {'status': 'applied', 'backup_id': job['backup_id'], 'restored': restored.get('restored', 0)}


def _finish_job(root: Path, active: Path, job: dict[str, Any], status: str, message: str | None, *, restored: int = 0) -> None:
    result = {
        'version': 1,
        'status': status,
        'backup_id': job['backup_id'],
        'sha256': job['sha256'],
        'completed_at': int(time.time()),
        'restored': int(restored),
    }
    if message:
        result['message'] = message
    _atomic_json(root / _RESULT, result)
    active.unlink(missing_ok=True)
