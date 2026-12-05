from __future__ import annotations

from types import SimpleNamespace

import pytest

pytest.importorskip('PyQt6')
from PyQt6.QtWidgets import QApplication

from security.overview import SecurityOverviewProjection
from security.pwa_sessions import PwaSessionStore
from ui.main_window import MainWindow
from ui.security_overview_panel import SecurityOverviewPanel


@pytest.fixture(scope='module')
def app():
    return QApplication.instance() or QApplication([])


class OwnerAccess:
    def password_configured(self):
        return True

    def passkeys(self):
        return [{'credential_id': 'private-credential-id', 'name': 'Laptop passkey'}]

    def recovery_codes_remaining(self):
        return 3


class DeviceRegistry:
    def list(self):
        return [
            {'id': 'private-device-id', 'revoked': False, 'metadata': {'token': 'private-token'}},
            {'id': 'private-revoked-id', 'revoked': True, 'permissions': ['owner:all']},
        ]


class Memory:
    def audit_entries(self, *, category, limit):
        return []


def runtime(tmp_path):
    backup_dir = tmp_path / 'backups'
    backup_dir.mkdir(exist_ok=True)
    (backup_dir / 'encrypted.paibackup').write_bytes(b'dummy')
    tools = SimpleNamespace(emergency_stop=True)
    sessions = PwaSessionStore(tmp_path / 'pwa-sessions.sqlite3', ttl_seconds=600)
    sessions.issue('browser-device')
    sessions.issue('second-device')
    return {
        'owner_access': OwnerAccess(), 'device_registry': DeviceRegistry(),
        'memory': Memory(), 'backups': SimpleNamespace(backup_dir=backup_dir),
        'vault': object(), 'tools': tools, 'desktop_pwa_sessions': sessions,
    }


def test_security_projection_summarizes_without_exposing_identifiers_or_claiming_restore(app, tmp_path):
    summary = SecurityOverviewProjection(runtime(tmp_path)).project()
    assert summary['sign_in'] == {'password_configured': True, 'passkey_count': 1}
    assert summary['trusted_devices'] == {'trusted_count': 1, 'revoked_count': 1}
    assert summary['sessions'] == {'active_count': 2, 'browser_count': 2, 'native_count': 0}
    assert summary['recovery'] == {
        'recovery_codes_remaining': 3,
        'encrypted_backup_files_present': 1,
        'backup_restore_verified': False,
    }
    assert summary['credential_vault']['available'] is True
    assert summary['emergency_stop_active'] is True
    serialized = str(summary)
    for private in ('private-credential-id', 'private-device-id', 'private-token', 'private-revoked-id'):
        assert private not in serialized
    assert 'browser-device' not in serialized and 'second-device' not in serialized


def test_security_overview_buttons_route_to_existing_owner_and_history_flows(app, tmp_path):
    calls = []
    panel = SecurityOverviewPanel(
        runtime(tmp_path),
        open_owner_controls=lambda: calls.append('owner_controls'),
        open_recovery=lambda: calls.append('recovery'),
        open_history=lambda: calls.append('history'),
    )
    assert 'Password configured' in panel.sign_in_value.text()
    assert '2 total · 2 browser · 0 native' in panel.sign_in_value.text()
    assert '1 trusted' in panel.devices_value.text()
    assert 'restore not verified' in panel.recovery_value.text()
    assert 'Emergency stop: ACTIVE' in panel.system_value.text()
    panel.owner_controls_button.click()
    panel.recovery_button.click()
    panel.history_button.click()
    assert calls == ['owner_controls', 'recovery', 'history']


def test_security_overview_is_reachable_from_settings_and_main_navigation(app, tmp_path):
    calls = []
    fake = SimpleNamespace(
        runtime=runtime(tmp_path),
        open_control=lambda: calls.append('owner_controls'),
        open_settings=lambda: calls.append('recovery'),
        _show_page=lambda name: calls.append(name),
    )
    assert 'Security' in MainWindow.NAV
    panel = MainWindow._build_page(fake, 'Security')
    assert isinstance(panel, SecurityOverviewPanel)
    panel.history_button.click()
    assert calls == ['Security history']
