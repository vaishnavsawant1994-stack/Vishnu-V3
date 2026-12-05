import os
import pytest
from types import SimpleNamespace

os.environ.setdefault('QT_QPA_PLATFORM', 'offscreen')

from PyQt6.QtWidgets import QApplication, QMessageBox

from data_plane.runtime import get_data_plane
from ui.storage_settings_dialog import StorageSettingsDialog


class Registry:
    def is_active(self, _device_id):
        return True


def test_desktop_provider_detail_shows_safe_live_projection(tmp_path):
    app = QApplication.instance() or QApplication([])
    runtime = {
        'settings': SimpleNamespace(data_dir=tmp_path),
        'device_registry': Registry(),
    }
    data_plane = get_data_plane(runtime)
    data_plane.update_settings(cloud_enabled=True, cloud_mode='own_cloud')
    data_plane.configure_provider(
        's3',
        enabled=True,
        credential_ref='vault:storage/private-s3-key',
        config={
            'bucket': 'owner-backups',
            'region': 'eu-central-1',
        },
        verified=True,
    )

    dialog = StorageSettingsDialog(runtime)
    index = dialog.provider.findData('s3')
    assert index >= 0
    dialog.provider.setCurrentIndex(index)
    detail = dialog.provider_detail.toPlainText()

    assert 'owner-backups' in detail
    assert 'eu-central-1' in detail
    assert 'Provider: Amazon S3 / S3-compatible' in detail
    assert 'Status: Available' in detail
    assert 'Capabilities: files, encrypted backup' in detail
    assert 'Destination: Bucket: owner-backups, Region: eu-central-1' in detail
    assert 'vault:storage/private-s3-key' not in detail
    assert 'api_secret' not in detail
    dialog.close()
    app.processEvents()


def test_desktop_storage_policy_controls_inherit_save_and_preserve_existing_data(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    runtime = {
        'settings': SimpleNamespace(data_dir=tmp_path),
        'device_registry': Registry(),
    }
    data_plane = get_data_plane(runtime)
    existing = data_plane.register_item(
        'project:desktop-existing', entity_type='project', primary_device_id='device-1',
    )
    data_plane.update_settings(entity_type_policies={'project': 'device_only'})
    dialog = StorageSettingsDialog(runtime)
    dialog._reauthenticated = lambda: True
    messages = []
    monkeypatch.setattr(QMessageBox, 'information', lambda *args: messages.append(args[1]))

    assert dialog.entity_policy_combos['project'].currentData() == 'device_only'
    assert dialog.entity_policy_combos['memory'].currentData() == 'inherit'
    dialog.default_policy.setCurrentIndex(dialog.default_policy.findData('device_only'))
    assert dialog.entity_policy_combos['project'].currentData() == 'device_only', 'saved type override should remain independent'
    assert dialog.entity_policy_combos['memory'].currentData() == 'inherit', 'unconfigured types should retain an explicit inherit state'
    dialog.entity_policy_combos['memory'].setCurrentIndex(
        dialog.entity_policy_combos['memory'].findData('on_demand')
    )
    dialog.save_policy()

    saved = data_plane.settings()
    assert saved['default_policy'] == 'device_only'
    assert saved['entity_type_policies'] == {
        'memory': 'on_demand', 'project': 'device_only',
    }
    assert data_plane.item('project:desktop-existing')['storage_policy'] == existing['storage_policy'] == 'progress_only'
    assert data_plane.register_item(
        'project:desktop-new', entity_type='project', primary_device_id='device-1',
    )['storage_policy'] == 'device_only'
    assert data_plane.register_item(
        'file:desktop-new', entity_type='file', primary_device_id='device-1',
    )['storage_policy'] == 'device_only'
    dialog.default_policy.setCurrentIndex(dialog.default_policy.findData('sync_everywhere'))
    assert dialog.entity_policy_combos['project'].currentData() == 'device_only', 'an override equal to the previous global rule must persist independently'
    assert dialog.entity_policy_combos['memory'].currentData() == 'on_demand'
    dialog.save_policy()
    assert data_plane.settings()['entity_type_policies'] == {
        'memory': 'on_demand', 'project': 'device_only',
    }
    assert data_plane.register_item(
        'file:desktop-new-after-global-change', entity_type='file', primary_device_id='device-1',
    )['storage_policy'] == 'sync_everywhere'
    assert messages == ['Data policy saved', 'Data policy saved']
    dialog.close()
    app.processEvents()


def test_desktop_storage_policy_save_keeps_owner_reauthentication_gate(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    runtime = {
        'settings': SimpleNamespace(data_dir=tmp_path),
        'device_registry': Registry(),
    }
    class OwnerAccess:
        def password_configured(self):
            return True

        def verify_password(self, _password):
            return False

    runtime['owner_access'] = OwnerAccess()
    data_plane = get_data_plane(runtime)
    before = data_plane.settings()
    dialog = StorageSettingsDialog(runtime)
    dialog.owner_password.setText('incorrect test password')
    warnings = []
    monkeypatch.setattr(QMessageBox, 'warning', lambda *args: warnings.append(args[1]))
    dialog.default_policy.setCurrentIndex(dialog.default_policy.findData('device_only'))
    dialog.entity_policy_combos['project'].setCurrentIndex(
        dialog.entity_policy_combos['project'].findData('on_demand')
    )
    dialog.save_policy()

    assert data_plane.settings()['default_policy'] == before['default_policy']
    assert data_plane.settings()['entity_type_policies'] == before['entity_type_policies']
    assert warnings == ['Reauthentication required']
    dialog.close()
    app.processEvents()


@pytest.mark.parametrize(('configured', 'enabled', 'available', 'expected'), [
    (False, False, False, 'Not connected'),
    (True, False, False, 'Connected · disabled'),
    (True, True, False, 'Enabled · unavailable'),
    (True, True, True, 'Available'),
])
def test_provider_detail_translates_safe_state_into_clear_owner_status(configured, enabled, available, expected):
    text = StorageSettingsDialog._provider_detail_text({
        'provider_id': 's3', 'label': 'S3', 'configured': configured,
        'enabled': enabled, 'available': available, 'capabilities': [],
        'destination': {}, 'credential_reference': 'must-never-display',
    })
    assert f'Status: {expected}' in text
    assert 'must-never-display' not in text


def test_desktop_provider_access_controls_preserve_configuration_and_require_retest(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    runtime = {
        'settings': SimpleNamespace(data_dir=tmp_path),
        'device_registry': Registry(),
    }
    data_plane = get_data_plane(runtime)
    data_plane.update_settings(cloud_enabled=True, cloud_mode='own_cloud')
    data_plane.configure_provider(
        's3', enabled=True, credential_ref='vault:storage/private-s3-key',
        config={'bucket': 'owner-backups', 'region': 'eu-central-1'}, verified=True,
    )
    class Vault:
        def __init__(self):
            self.deleted = []

        def delete(self, reference):
            self.deleted.append(reference)

    vault = runtime['vault'] = Vault()

    class ProviderStore:
        calls = []

        def verify_provider(self, provider_id):
            self.calls.append(provider_id)

    store = runtime['data_plane_provider_store'] = ProviderStore()
    messages = []
    monkeypatch.setattr(QMessageBox, 'information', lambda *_args: messages.append('info'))
    monkeypatch.setattr(QMessageBox, 'warning', lambda *_args: messages.append('warning'))
    dialog = StorageSettingsDialog(runtime)
    dialog._reauthenticated = lambda: True
    dialog.provider.setCurrentIndex(dialog.provider.findData('s3'))

    dialog.set_provider(False)
    disabled = data_plane.provider_status('s3')
    assert disabled['enabled'] is False
    assert disabled['available'] is False
    assert disabled['credential_ref'] == 'vault:storage/private-s3-key'
    assert disabled['config'] == {'bucket': 'owner-backups', 'region': 'eu-central-1'}

    dialog.set_provider(True)
    reenabled = data_plane.provider_status('s3')
    assert reenabled['enabled'] is True
    assert reenabled['available'] is False
    assert reenabled['credential_ref'] == 'vault:storage/private-s3-key'
    assert reenabled['config'] == {'bucket': 'owner-backups', 'region': 'eu-central-1'}
    assert dialog.verify_provider_button.isEnabled()

    dialog.verify_provider()
    verified = data_plane.provider_status('s3')
    assert verified['available'] is True
    assert store.calls == ['s3']
    assert messages.count('info') == 3
    assert 'vault:storage/private-s3-key' not in dialog.provider_detail.toPlainText()

    data_plane.register_item(
        'file-1', entity_type='file', primary_device_id='device-1',
        policy='on_demand', copy_allowed=True,
    )
    data_plane.mark_location(
        'file-1', location_type='provider', location_id='s3:object-1',
        provider_id='s3', has_bytes=True, available=True,
    )
    monkeypatch.setattr(
        QMessageBox, 'question',
        lambda *_args: QMessageBox.StandardButton.Yes,
    )
    assert dialog.remove_provider_button.isEnabled()
    dialog.remove_provider()
    assert data_plane.provider_status('s3')['configured'] is False
    assert any(location['location_id'] == 's3:object-1' for location in data_plane.item('file-1')['locations'])
    assert vault.deleted == [], 'detaching the provider must not delete a possibly shared vault credential'
    dialog.close()
    app.processEvents()
