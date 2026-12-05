from __future__ import annotations

from PyQt6.QtWidgets import (
    QFrame, QGridLayout, QHBoxLayout, QLabel, QListWidget, QListWidgetItem,
    QPushButton, QVBoxLayout, QWidget,
)

from security.overview import SecurityOverviewProjection


class SecurityOverviewPanel(QWidget):
    """Read-only security posture summary with links to existing authorities."""

    def __init__(self, runtime: dict, *, open_owner_controls=None, open_recovery=None,
                 open_history=None, parent=None):
        super().__init__(parent)
        self.runtime = runtime
        self.open_owner_controls = open_owner_controls
        self.open_recovery = open_recovery
        self.open_history = open_history
        self.snapshot = None

        root = QVBoxLayout(self)
        root.setContentsMargins(18, 18, 18, 18)
        root.setSpacing(10)
        title_row = QHBoxLayout()
        heading = QLabel('Security Overview')
        heading.setStyleSheet('font-size:28px;font-weight:650')
        title_row.addWidget(heading)
        title_row.addStretch(1)
        self.refresh_button = QPushButton('Refresh')
        self.refresh_button.clicked.connect(self.refresh)
        title_row.addWidget(self.refresh_button)
        root.addLayout(title_row)
        intro = QLabel(
            'Review sign-in methods and active session counts, trusted devices, recovery, vault, and emergency-stop status. '
            'This overview is read-only; security changes remain in their existing owner-verified flows.'
        )
        intro.setObjectName('muted')
        intro.setWordWrap(True)
        root.addWidget(intro)

        grid = QGridLayout()
        grid.setSpacing(12)
        self.sign_in_value = self._card(grid, 0, 0, 'Sign-in methods & sessions')
        self.devices_value = self._card(grid, 0, 1, 'Trusted devices')
        self.recovery_value = self._card(grid, 1, 0, 'Recovery artifacts')
        self.system_value = self._card(grid, 1, 1, 'Vault & emergency stop')
        root.addLayout(grid)

        events_heading = QLabel('Recent security events')
        events_heading.setStyleSheet('font-size:18px;font-weight:650')
        root.addWidget(events_heading)
        self.events_list = QListWidget()
        self.events_list.setAccessibleName('Recent security events')
        self.events_list.setMaximumHeight(240)
        root.addWidget(self.events_list, 1)
        self.status = QLabel()
        self.status.setObjectName('muted')
        self.status.setWordWrap(True)
        self.status.setAccessibleName('Security overview status')
        root.addWidget(self.status)

        actions = QHBoxLayout()
        self.owner_controls_button = QPushButton('Open Devices & Owner Controls')
        self.owner_controls_button.clicked.connect(self._open_owner_controls)
        actions.addWidget(self.owner_controls_button)
        self.recovery_button = QPushButton('Open Recovery Settings')
        self.recovery_button.clicked.connect(self._open_recovery)
        actions.addWidget(self.recovery_button)
        self.history_button = QPushButton('Open Security History')
        self.history_button.clicked.connect(self._open_history)
        actions.addWidget(self.history_button)
        root.addLayout(actions)
        self.refresh()

    @staticmethod
    def _card(grid, row, column, title):
        frame = QFrame()
        frame.setObjectName('card')
        layout = QVBoxLayout(frame)
        label = QLabel(title)
        label.setStyleSheet('font-size:15px;font-weight:650')
        layout.addWidget(label)
        value = QLabel('Loading…')
        value.setWordWrap(True)
        value.setAccessibleName(title)
        layout.addWidget(value)
        grid.addWidget(frame, row, column)
        return value

    def refresh(self):
        self.refresh_button.setEnabled(False)
        try:
            self.snapshot = SecurityOverviewProjection(self.runtime).project()
            sign_in = self.snapshot['sign_in']
            password = 'Password configured' if sign_in['password_configured'] else 'No owner password configured'
            sessions = self.snapshot.get('sessions')
            if sessions is None:
                session_text = 'Active sessions: unavailable'
            else:
                session_text = (
                    f"Active sessions: {sessions['active_count']} total · "
                    f"{sessions['browser_count']} browser · {sessions['native_count']} native"
                )
            self.sign_in_value.setText(f"{password}\n{sign_in['passkey_count']} registered passkeys\n{session_text}")
            devices = self.snapshot['trusted_devices']
            self.devices_value.setText(f"{devices['trusted_count']} trusted · {devices['revoked_count']} revoked")
            recovery = self.snapshot['recovery']
            codes = recovery['recovery_codes_remaining']
            code_text = 'Unavailable' if codes is None else f'{codes} unused recovery codes'
            self.recovery_value.setText(
                f"{code_text}\n{recovery['encrypted_backup_files_present']} encrypted backup file(s) present · restore not verified"
            )
            vault = 'Available' if self.snapshot['credential_vault']['available'] else 'Unavailable'
            stop = 'ACTIVE — tool actions are blocked' if self.snapshot['emergency_stop_active'] else 'Inactive'
            self.system_value.setText(f'Credential vault: {vault}\nEmergency stop: {stop}')
            self.events_list.clear()
            for event in self.snapshot['recent_events']:
                label = str(event.get('label') or event.get('kind') or 'Security event')
                action = str(event.get('action') or 'event')
                created = str(event.get('created_at') or 'Time unavailable')
                entry = QListWidgetItem(f'{created} · {label} · {action}')
                entry.setToolTip('Safe summary from the canonical security-history projection')
                self.events_list.addItem(entry)
            if self.events_list.count() == 0:
                self.events_list.addItem('No security events have been recorded yet.')
            self.status.setText('Read-only summary. Backup file presence does not prove that a restore is usable.')
        except Exception as exc:
            self.snapshot = None
            for label in (self.sign_in_value, self.devices_value, self.recovery_value, self.system_value):
                label.setText('Status unavailable')
            self.events_list.clear()
            self.events_list.addItem('Security status could not be loaded.')
            self.status.setText(f'Refresh to try again. ({type(exc).__name__})')
        finally:
            self.refresh_button.setEnabled(True)

    def _open_owner_controls(self):
        if self.open_owner_controls:
            self.open_owner_controls()

    def _open_recovery(self):
        if self.open_recovery:
            self.open_recovery()

    def _open_history(self):
        if self.open_history:
            self.open_history()
