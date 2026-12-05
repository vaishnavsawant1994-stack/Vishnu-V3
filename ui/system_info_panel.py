from __future__ import annotations

import json

from PyQt6.QtWidgets import QHBoxLayout, QLabel, QPushButton, QTextBrowser, QVBoxLayout, QWidget

from server.about_api import release_identity_payload


class SystemInfoPanel(QWidget):
    """Truthful About or Updates page over the shared installed-build identity."""

    def __init__(self, runtime: dict, mode: str, *, open_settings=None, open_control=None, parent=None):
        super().__init__(parent)
        self.runtime = runtime
        self.mode = mode
        self.open_settings = open_settings
        self.open_control = open_control
        layout = QVBoxLayout(self)
        layout.setContentsMargins(18, 18, 18, 18)
        title_text = 'Updates & Release' if mode == 'updates' else 'About Vishnu'
        title = QLabel(title_text)
        title.setStyleSheet('font-size:28px;font-weight:650')
        layout.addWidget(title)
        description = QLabel(
            'Installed build identity and release status. Signed application updates are not connected.'
            if mode == 'updates' else
            'Product identity, version, license, privacy, security, and third-party notice guidance.'
        )
        description.setObjectName('muted')
        description.setWordWrap(True)
        layout.addWidget(description)
        self.view = QTextBrowser()
        self.view.setAccessibleName(title_text)
        layout.addWidget(self.view, 1)
        actions = QHBoxLayout()
        refresh = QPushButton('Refresh status')
        refresh.clicked.connect(self.refresh)
        actions.addWidget(refresh)
        settings = QPushButton('Open Settings')
        settings.clicked.connect(lambda: self.open_settings() if self.open_settings else None)
        actions.addWidget(settings)
        security = QPushButton('Open Owner Control Center')
        security.clicked.connect(lambda: self.open_control() if self.open_control else None)
        actions.addWidget(security)
        actions.addStretch(1)
        layout.addLayout(actions)
        self.refresh()

    def refresh(self):
        identity = release_identity_payload()
        release = self.runtime.get('release_control')
        release_summary = None
        if release is not None and hasattr(release, 'summary'):
            try:
                release_summary = release.summary()
            except Exception as exc:
                release_summary = {'available': False, 'error_type': type(exc).__name__}
        if self.mode == 'updates':
            details = {
                'installed_version': identity['version'],
                'version_source': identity['version_source'],
                'build_sha': identity['build_sha'] or 'Not embedded in this build',
                'release_channel': identity['release_channel'],
                'installed_app_updater': 'Managed by platform / installation owner',
                'signed_in_app_updater': 'Not connected',
                'release_authority': release_summary or 'Unavailable on this host',
                'update_status': identity['updates']['status'],
                'update_message': identity['updates']['message'],
                'install_action': 'Not available; no qualified signed updater is connected',
            }
            self.view.setPlainText(json.dumps(details, ensure_ascii=False, indent=2, default=str))
            return
        details = {
            'product': identity['product'],
            'version': identity['version'],
            'version_source': identity['version_source'],
            'build_sha': identity['build_sha'] or 'Not embedded in this build',
            'release_channel': identity['release_channel'],
            'license': identity['license'],
            'third_party_notices': 'Dependency and license evidence is maintained with package/SBOM records; this page does not reinterpret third-party licenses.',
            'privacy_security': 'Use Settings and the Owner Control Center for privacy, security, permissions, and device controls.',
        }
        self.view.setPlainText(json.dumps(details, ensure_ascii=False, indent=2, default=str))
