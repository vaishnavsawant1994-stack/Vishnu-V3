from __future__ import annotations

from pathlib import Path

from activities.security_history import SecurityHistoryProjection


class SecurityOverviewProjection:
    """Bounded status summary over canonical owner security authorities."""

    RECENT_EVENTS = 5
    MAX_BACKUPS = 1000

    def __init__(self, runtime: dict):
        self.runtime = runtime

    def project(self) -> dict:
        runtime = self.runtime
        owner = runtime.get('owner_access')
        registry = runtime.get('device_registry')
        tools = runtime.get('tools')
        memory = runtime.get('memory')
        backups = runtime.get('backups')
        sessions_store = runtime.get('desktop_pwa_sessions') or runtime.get('pwa_sessions')
        if sessions_store is None:
            data_dir = getattr(runtime.get('settings'), 'data_dir', None)
            if data_dir is not None:
                # The desktop can summarize browser/native sessions from the
                # shared store without creating a web session or handling tokens.
                from security.pwa_sessions import PwaSessionStore
                sessions_store = PwaSessionStore(Path(data_dir) / 'pwa-sessions.sqlite3')

        password_configured = bool(owner and owner.password_configured())
        passkey_count = len(owner.passkeys()) if owner and hasattr(owner, 'passkeys') else 0
        recovery_codes_remaining = owner.recovery_codes_remaining() if owner and hasattr(owner, 'recovery_codes_remaining') else None

        devices = registry.list() if registry and hasattr(registry, 'list') else []
        trusted_devices = sum(not bool(row.get('revoked')) for row in devices)
        revoked_devices = sum(bool(row.get('revoked')) for row in devices)

        backup_files = []
        backup_dir = getattr(backups, 'backup_dir', None)
        if backup_dir is not None:
            try:
                backup_files = [
                    path for path in Path(backup_dir).glob('*.paibackup')
                    if path.is_file() and not path.is_symlink()
                ][:self.MAX_BACKUPS]
            except OSError:
                backup_files = []

        recent = []
        if memory is not None and hasattr(memory, 'audit_entries'):
            try:
                recent = SecurityHistoryProjection(memory).list(limit=200)[:self.RECENT_EVENTS]
            except Exception:
                recent = []

        sessions = sessions_store.active_sessions(limit=500) if sessions_store and hasattr(sessions_store, 'active_sessions') else None
        session_summary = None if sessions is None else {
            'active_count': len(sessions),
            'browser_count': sum(row.kind == 'browser' for row in sessions),
            'native_count': sum(row.kind == 'native' for row in sessions),
        }

        return {
            'sign_in': {
                'password_configured': password_configured,
                'passkey_count': passkey_count,
            },
            'trusted_devices': {
                'trusted_count': trusted_devices,
                'revoked_count': revoked_devices,
            },
            'sessions': session_summary,
            'recovery': {
                'recovery_codes_remaining': recovery_codes_remaining,
                'encrypted_backup_files_present': len(backup_files),
                # File presence alone is not a restore verification.
                'backup_restore_verified': False,
            },
            'credential_vault': {
                'available': runtime.get('vault') is not None,
            },
            'emergency_stop_active': bool(getattr(tools, 'emergency_stop', False)),
            'recent_events': recent,
        }
