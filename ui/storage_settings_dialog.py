from __future__ import annotations

import json

from PyQt6.QtWidgets import (
    QCheckBox,
    QComboBox,
    QDialog,
    QFormLayout,
    QGridLayout,
    QGroupBox,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QMessageBox,
    QPlainTextEdit,
    QPushButton,
    QVBoxLayout,
)

from data_plane.policy import CloudMode, StoragePolicy
from data_plane.provider_bridge import connect_runtime_provider, runtime_provider_reference
from data_plane.runtime import get_data_plane
from server.data_plane_owner_api import safe_provider_projection
from ui.design_tokens import fit_window_to_screen, stylesheet_for_preferences


class StorageSettingsDialog(QDialog):
    """Owner-facing local-first storage policy and provider controls."""

    def __init__(self, runtime, parent=None):
        super().__init__(parent)
        self.runtime = runtime
        self.data_plane = get_data_plane(runtime)
        if self.data_plane is None:
            raise RuntimeError('Data & Cloud Storage requires the canonical Vishnu settings/data directory')
        self.setWindowTitle('Data & Cloud Storage')
        self.entity_policy_types = (
            ('file', 'Files'),
            ('knowledge_document', 'Knowledge'),
            ('memory', 'Memory'),
            ('product', 'Products'),
            ('project', 'Projects'),
            ('project_task', 'Project tasks'),
            ('project_milestone', 'Project milestones'),
            ('project_file', 'Project files'),
            ('sensorium_episode', 'Sensorium episodes'),
        )
        self.entity_policy_combos = {}
        self._entity_policy_overrides = set()
        self._loading_policy = False
        fit_window_to_screen(self, preferred=(760, 860))
        self.setStyleSheet(stylesheet_for_preferences(runtime.get('preferences')))

        layout = QVBoxLayout(self)
        layout.setContentsMargins(22, 20, 22, 20)
        layout.setSpacing(10)
        layout.addWidget(QLabel('<h2>Data & Cloud Storage</h2>'))
        layout.addWidget(QLabel(
            'Local-first is the permanent baseline. Online storage is optional. '
            'Device-only data never becomes a permanent copy elsewhere unless you explicitly change its policy.'
        ))
        ai_note = QLabel(
            '<b>Storage and AI are separate.</b> Turning online storage off does not disable Claude, OpenAI, Gemini or local models. '
            'AI-provider controls remain under AI Providers; only context you authorize may be sent for inference.'
        )
        ai_note.setWordWrap(True)
        layout.addWidget(ai_note)

        self.cloud = QCheckBox('Enable online / cloud storage')
        self.cloud.setToolTip('Master switch. When OFF, new cloud provider use is denied below the UI. Existing remote bytes are not silently deleted.')
        layout.addWidget(self.cloud)

        form = QFormLayout()
        self.cloud_mode = QComboBox()
        self.cloud_mode.addItem('Local only', CloudMode.LOCAL_ONLY.value)
        self.cloud_mode.addItem('My own cloud', CloudMode.OWN_CLOUD.value)
        self.cloud_mode.addItem('Vishnu Cloud', CloudMode.VISHNU_CLOUD.value)
        self.cloud_mode.addItem('Hybrid', CloudMode.HYBRID.value)
        form.addRow('Storage mode', self.cloud_mode)

        self.default_policy = QComboBox()
        self.default_policy.addItem('Keep only here', StoragePolicy.DEVICE_ONLY.value)
        self.default_policy.addItem('Sync everywhere', StoragePolicy.SYNC_EVERYWHERE.value)
        self.default_policy.addItem('Sync progress only', StoragePolicy.PROGRESS_ONLY.value)
        self.default_policy.addItem('On demand', StoragePolicy.ON_DEMAND.value)
        self.default_policy.setToolTip('On demand syncs location/reference metadata; bytes materialize only through a separately authorized transfer.')
        form.addRow('Default data rule', self.default_policy)
        layout.addLayout(form)

        entity_policy_box = QGroupBox('Defaults for new data by type')
        entity_policy_grid = QGridLayout(entity_policy_box)
        policy_options = (
            ('Use general default', 'inherit'),
            ('Keep only here', StoragePolicy.DEVICE_ONLY.value),
            ('Sync everywhere', StoragePolicy.SYNC_EVERYWHERE.value),
            ('Sync progress only', StoragePolicy.PROGRESS_ONLY.value),
            ('On demand', StoragePolicy.ON_DEMAND.value),
        )
        for index, (entity_type, label) in enumerate(self.entity_policy_types):
            row, column = divmod(index, 3)
            label_widget = QLabel(label)
            combo = QComboBox()
            for option_label, value in policy_options:
                combo.addItem(option_label, value)
            combo.setAccessibleName(f'{label} storage policy')
            combo.currentIndexChanged.connect(
                lambda _index, key=entity_type: self._on_entity_policy_changed(key)
            )
            self.entity_policy_combos[entity_type] = combo
            entity_policy_grid.addWidget(label_widget, row, column * 2)
            entity_policy_grid.addWidget(combo, row, column * 2 + 1)
        layout.addWidget(entity_policy_box)
        policy_note = QLabel(
            'Type-specific rules apply only to newly registered records and override the general default. '
            'Explicit item privacy policies still take precedence. Existing records are not moved or changed.'
        )
        policy_note.setWordWrap(True)
        layout.addWidget(policy_note)

        self.remote_access = QCheckBox('Allow secure remote view/use from my trusted devices')
        self.remote_access.setToolTip('Viewing does not grant permanent copy/move authority.')
        layout.addWidget(self.remote_access)
        self.backup = QCheckBox('Allow optional encrypted online backup')
        layout.addWidget(self.backup)

        cloud_warning = QLabel(
            'Cloud OFF prevents future Vishnu cloud-storage operations. It does not claim that copies already stored at a provider were deleted. '
            'Removing an existing remote copy must be a separately verified action before an item can be declared device-only.'
        )
        cloud_warning.setWordWrap(True)
        layout.addWidget(cloud_warning)

        save_row = QHBoxLayout()
        self.owner_password = QLineEdit()
        self.owner_password.setEchoMode(QLineEdit.EchoMode.Password)
        self.owner_password.setPlaceholderText('Owner password for storage policy changes')
        save = QPushButton('Save data policy')
        save.clicked.connect(self.save_policy)
        save_row.addWidget(self.owner_password, 1)
        save_row.addWidget(save)
        layout.addLayout(save_row)

        layout.addWidget(QLabel('<h3>Online storage providers</h3>'))
        layout.addWidget(QLabel(
            'Providers can be combined. Existing governed Vishnu connections are reused when possible. '
            'A provider is available only after a real connector/native bridge/managed service or vault-backed adapter verifies.'
        ))
        provider_row = QHBoxLayout()
        self.provider = QComboBox()
        self.provider.currentIndexChanged.connect(self._show_provider_detail)
        self.provider_ref = QLineEdit()
        self.provider_ref.setPlaceholderText('Connector or vault reference (never a raw API key)')
        provider_row.addWidget(self.provider, 1)
        provider_row.addWidget(self.provider_ref, 2)
        layout.addLayout(provider_row)

        buttons = QHBoxLayout()
        enable = QPushButton('Enable provider')
        enable.clicked.connect(lambda: self.set_provider(True))
        disable = QPushButton('Disable provider')
        disable.clicked.connect(lambda: self.set_provider(False))
        self.verify_provider_button = QPushButton('Test provider connection')
        self.verify_provider_button.clicked.connect(self.verify_provider)
        self.remove_provider_button = QPushButton('Remove from Data Plane')
        self.remove_provider_button.clicked.connect(self.remove_provider)
        refresh = QPushButton('Refresh')
        refresh.clicked.connect(self.refresh)
        buttons.addWidget(enable)
        buttons.addWidget(disable)
        buttons.addWidget(self.verify_provider_button)
        buttons.addWidget(self.remove_provider_button)
        buttons.addWidget(refresh)
        layout.addLayout(buttons)

        layout.addWidget(QLabel('<h4>Selected provider details</h4>'))
        self.provider_detail = QPlainTextEdit()
        self.provider_detail.setReadOnly(True)
        self.provider_detail.setPlaceholderText('Select a connected storage provider to review its safe status.')
        self.provider_detail.setMaximumHeight(220)
        self.provider_detail.setAccessibleName('Selected storage provider status and destination')
        layout.addWidget(self.provider_detail)

        self.status = QPlainTextEdit()
        self.status.setReadOnly(True)
        layout.addWidget(self.status, 1)
        self.refresh()

    def _reauthenticated(self) -> bool:
        owner = self.runtime.get('owner_access')
        password = self.owner_password.text()
        self.owner_password.clear()
        if not owner or not owner.password_configured():
            QMessageBox.warning(self, 'Reauthentication required', 'Configure the owner password before changing storage authority.')
            return False
        if not owner.verify_password(password):
            QMessageBox.warning(self, 'Reauthentication required', 'Owner reauthentication failed. Nothing was changed.')
            return False
        return True

    def _select_data(self, combo: QComboBox, value: str):
        index = combo.findData(value)
        if index >= 0:
            combo.setCurrentIndex(index)

    def _on_entity_policy_changed(self, entity_type: str):
        if self._loading_policy:
            return
        combo = self.entity_policy_combos[entity_type]
        if combo.currentData() == 'inherit':
            self._entity_policy_overrides.discard(entity_type)
        else:
            self._entity_policy_overrides.add(entity_type)

    def refresh(self):
        current_provider = self.provider.currentData() if self.provider.count() else None
        config = self.data_plane.settings()
        self._loading_policy = True
        self._entity_policy_overrides = set(config.get('entity_type_policies') or {})
        self.cloud.setChecked(bool(config['cloud_enabled']))
        self.remote_access.setChecked(bool(config['remote_access_enabled']))
        self.backup.setChecked(bool(config['encrypted_backup_enabled']))
        self._select_data(self.cloud_mode, str(config['cloud_mode']))
        self._select_data(self.default_policy, str(config['default_policy']))
        entity_policies = config.get('entity_type_policies') or {}
        for entity_type, combo in self.entity_policy_combos.items():
            self._select_data(combo, str(entity_policies.get(entity_type) or 'inherit'))
        self._loading_policy = False

        self.provider.blockSignals(True)
        self.provider.clear()
        inventory = self.data_plane.provider_inventory()
        for item in inventory:
            if item['provider_id'] == 'local':
                continue
            state = 'available' if item['available'] else ('enabled' if item['enabled'] else 'off')
            existing = runtime_provider_reference(item['provider_id'], self.runtime)
            suffix = ' · existing Vishnu connection' if existing else ''
            self.provider.addItem(f"{item['label']} — {state}{suffix}", item['provider_id'])
        if current_provider:
            self._select_data(self.provider, str(current_provider))
        self.provider.blockSignals(False)
        self._show_provider_detail()
        selected = self.data_plane.provider_status(str(self.provider.currentData() or '')) if self.provider.currentData() else {}
        self.verify_provider_button.setEnabled(bool(selected.get('configured') and selected.get('enabled')))
        self.remove_provider_button.setEnabled(bool(selected.get('configured')))

        safe_inventory = [
            {
                'provider_id': item['provider_id'],
                'label': item['label'],
                'category': item['category'],
                'configured': item['configured'],
                'enabled': item['enabled'],
                'available': item['available'],
                'has_existing_vishnu_connection': bool(runtime_provider_reference(item['provider_id'], self.runtime)),
                'verified_at': item['verified_at'],
                'notes': item['notes'],
            }
            for item in inventory
        ]
        diagnostics = self.data_plane.diagnostics()
        self.status.setPlainText(json.dumps({
            'policy': config,
            'online_devices': self.data_plane.online_devices(),
            'remote_durable_locations': diagnostics.get('remote_durable_locations', 0),
            'providers': safe_inventory,
        }, indent=2, default=str))

    def _show_provider_detail(self, *_args):
        provider_id = str(self.provider.currentData() or '')
        if not provider_id:
            self.provider_detail.setPlainText('No remote storage providers are available in this installation.')
            return
        try:
            projection = safe_provider_projection(self.data_plane.provider_status(provider_id))
            self.provider_detail.setPlainText(self._provider_detail_text(projection))
        except Exception:
            self.provider_detail.setPlainText(
                'Provider status could not be loaded. Refresh to try again.'
            )

    @staticmethod
    def _provider_detail_text(projection: dict) -> str:
        if not projection.get('configured'):
            state = 'Not connected'
        elif not projection.get('enabled'):
            state = 'Connected · disabled'
        elif not projection.get('available'):
            state = 'Enabled · unavailable'
        else:
            state = 'Available'
        capabilities = ', '.join(str(item).replace('_', ' ') for item in projection.get('capabilities', [])) or 'None reported'
        destination = projection.get('destination') if isinstance(projection.get('destination'), dict) else {}
        destination_text = ', '.join(
            f"{str(key).replace('_', ' ').title()}: {value}"
            for key, value in destination.items()
            if value not in (None, '')
        ) or 'Not reported'
        lines = [
            f"Provider: {projection.get('label') or projection.get('provider_id') or 'Unknown'}",
            f'Status: {state}',
            f"Consent: {str(projection.get('consent_state') or 'unknown').replace('_', ' ').title()}",
            f'Capabilities: {capabilities}',
            f'Destination: {destination_text}',
            f"Last verified: {projection.get('verified_at') or 'Not verified'}",
        ]
        if projection.get('configured'):
            lines.append('Remove from Data Plane: detaches this storage provider; it preserves vault credentials and remote objects.')
        if projection.get('last_sync_at'):
            lines.append(f"Last sync: {projection['last_sync_at']}")
        if projection.get('last_error'):
            lines.append(f"Reported issue: {projection['last_error']}")
        if projection.get('notes'):
            lines.append(f"Provider note: {projection['notes']}")
        if projection.get('encryption_statement'):
            lines.append(str(projection['encryption_statement']))
        return '\n'.join(lines)

    def save_policy(self):
        if not self._reauthenticated():
            return
        enabled = self.cloud.isChecked()
        selected_mode = str(self.cloud_mode.currentData())
        if enabled and selected_mode == CloudMode.LOCAL_ONLY.value:
            selected_mode = CloudMode.HYBRID.value
        try:
            self.data_plane.update_settings(
                cloud_enabled=enabled,
                cloud_mode=selected_mode,
                remote_access_enabled=self.remote_access.isChecked(),
                default_policy=str(self.default_policy.currentData()),
                entity_type_policies={
                    entity_type: str(self.entity_policy_combos[entity_type].currentData())
                    for entity_type in sorted(self._entity_policy_overrides)
                },
                encrypted_backup_enabled=self.backup.isChecked(),
            )
            self.refresh()
            QMessageBox.information(self, 'Data policy saved', 'Local-first storage policy updated. Cloud OFF is enforced by the data plane, not only by this screen.')
        except Exception as exc:
            QMessageBox.warning(self, 'Data policy not changed', str(exc))

    def set_provider(self, enabled: bool):
        provider_id = str(self.provider.currentData() or '')
        if not provider_id:
            return
        if not self._reauthenticated():
            return
        try:
            persisted = self.data_plane.settings()
            if enabled and not persisted['cloud_enabled']:
                raise PermissionError('Turn on online/cloud storage and save the data policy before enabling a provider.')
            status = self.data_plane.provider_status(provider_id)
            if not enabled and not status.get('configured'):
                QMessageBox.information(self, 'Provider not connected', 'This provider has no saved Data Plane connection to disable.')
                return
            existing_ref = runtime_provider_reference(provider_id, self.runtime)
            if enabled and existing_ref:
                connect_runtime_provider(self.data_plane, self.runtime, provider_id)
                self.provider_ref.clear()
                self.refresh()
                QMessageBox.information(self, 'Provider connected', 'Vishnu reused the existing governed connection. No second provider token was stored.')
                return
            ref = self.provider_ref.text().strip() or status.get('credential_ref')
            if enabled and status['credential_kind'] not in {'managed', 'native_bridge'} and not ref:
                raise ValueError('Connect/configure this provider first or select a vault/connector reference. Raw API keys are never stored here.')
            self.data_plane.configure_provider(
                provider_id,
                enabled=enabled,
                credential_ref=ref,
                config=status.get('config') or {},
                verified=False,
            )
            memory = self.runtime.get('memory')
            if memory is not None and callable(getattr(memory, 'audit', None)):
                memory.audit('data-plane', 'storage.provider_access_changed', {
                    'provider_id': provider_id, 'enabled': bool(enabled),
                })
            self.provider_ref.clear()
            self.refresh()
            if enabled:
                QMessageBox.information(self, 'Provider configured', 'The provider remains unavailable until its real adapter/connector verifies successfully. Vishnu fails closed until then.')
            else:
                QMessageBox.information(self, 'Provider disabled', 'Future online-storage use through this provider is disabled.')
        except Exception as exc:
            QMessageBox.warning(self, 'Provider not changed', str(exc))

    def verify_provider(self):
        provider_id = str(self.provider.currentData() or '')
        if not provider_id:
            return
        if not self._reauthenticated():
            return
        try:
            status = self.data_plane.provider_status(provider_id)
            if not status.get('configured') or not status.get('enabled'):
                raise PermissionError('Enable a configured provider before testing its connection.')
            store = self.runtime.get('data_plane_provider_store')
            if store is None or not callable(getattr(store, 'verify_provider', None)):
                raise RuntimeError('Storage provider verification is unavailable on this runtime.')
            store.verify_provider(provider_id)
            self.data_plane.configure_provider(
                provider_id,
                enabled=True,
                credential_ref=status.get('credential_ref'),
                config=status.get('config') or {},
                verified=True,
            )
            memory = self.runtime.get('memory')
            if memory is not None and callable(getattr(memory, 'audit', None)):
                memory.audit('data-plane', 'storage.provider_verified', {
                    'provider_id': provider_id,
                })
            self.refresh()
            QMessageBox.information(self, 'Connection verified', 'The provider passed a read-only connection test. No stored files were changed.')
        except Exception as exc:
            memory = self.runtime.get('memory')
            if memory is not None and callable(getattr(memory, 'audit', None)):
                memory.audit('data-plane', 'storage.provider_verification_failed', {
                    'provider_id': provider_id, 'error_type': type(exc).__name__,
                })
            QMessageBox.warning(self, 'Connection not verified', str(exc))

    def remove_provider(self):
        provider_id = str(self.provider.currentData() or '')
        if not provider_id:
            return
        status = self.data_plane.provider_status(provider_id)
        if not status.get('configured'):
            QMessageBox.information(self, 'Provider not connected', 'This provider has no Data Plane connection to remove.')
            return
        if not self._reauthenticated():
            return
        answer = QMessageBox.question(
            self,
            'Remove storage provider',
            'Remove this provider from Data Plane storage? This preserves vault credentials, any separate Apps & Tools connection, and remote objects.',
            QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No,
            QMessageBox.StandardButton.No,
        )
        if answer != QMessageBox.StandardButton.Yes:
            return
        try:
            self.data_plane.remove_provider_configuration(provider_id)
            memory = self.runtime.get('memory')
            if memory is not None and callable(getattr(memory, 'audit', None)):
                memory.audit('data-plane', 'storage.provider_configuration_removed', {
                    'provider_id': provider_id,
                })
            self.refresh()
            QMessageBox.information(self, 'Provider removed', 'The Data Plane connection was removed. Vault credentials, other app connections, and remote objects were preserved.')
        except Exception as exc:
            QMessageBox.warning(self, 'Provider not removed', str(exc))
